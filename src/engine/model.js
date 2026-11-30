// The digi.farm process model: one field (or one map cell), one season, daily step.
//
//   biomass   SIMPLE crop model (Zhao et al. 2019): RUE x intercepted radiation x
//             f(Temp) x min(f(Heat), f(Water)) x f(CO2), canopy from thermal time.
//   water     ARID-style root-zone balance (Woli et al. 2012) with SCS curve-number
//             runoff and drainage above field capacity, as used inside SIMPLE.
//   nitrogen  critical N dilution curve (Lemaire / Justes family) and the Nitrogen
//             Nutrition Index (NNI); soil mineral N pool with temperature-driven
//             mineralization, crop uptake and leaching with drainage.   [digi.farm extension]
//   disease   polycyclic foliar epidemic with a latent period, weather-driven infection
//             efficiency (beta temperature response x leaf wetness proxy), and protectant
//             fungicide efficacy. Diseased area stops intercepting light (healthy-area
//             concept, Waggoner & Berger 1987).                        [digi.farm extension]
//   events    frost, hail and waterlogging remove or idle canopy.        [digi.farm extension]
//
// Written as an explicit Euler step of an ODE system so that learned corrections
// (neural nets, symbolic regression) can be added term by term. See docs/MODEL.md.

import { addDays, mdToISO, daysBetween } from './dates.js';

export const PHASE = { FALLOW: 0, GROWING: 1, MATURE: 2, HARVESTED: 3 };

export const DEFAULT_SOIL = {
  awc: 0.15, // plant-available water, volumetric fraction (field capacity minus wilting point)
  cn: 72, // SCS runoff curve number
  ddc: 0.55, // deep drainage coefficient (fraction of excess above field capacity per day)
  initialFrac: 0.85, // starting fraction of capacity on day one
  nInit: 35, // kg N/ha mineral N in the root zone at the start
  nMin20: 0.6, // kg N/ha/day mineralization at 20 C and good moisture
  waterlogTol: 0.1, // fraction above capacity tolerated before waterlogging stress
};

const ALPHA_UPTAKE = 0.096; // SIMPLE / ARID water-uptake constant (d-1)
const KC_MIN = 0.3; // bare / initial crop coefficient (FAO-56 Kc_ini range)
const KC_MID = 1.15; // default mid-season Kc (FAO-56 Table 12, field crops)

export function temperatureResponse(t, tbase, topt) {
  if (t < tbase) return 0;
  if (t >= topt) return 1;
  return (t - tbase) / (topt - tbase);
}

export function heatResponse(tmax, theat, text) {
  if (tmax <= theat) return 1;
  if (tmax > text) return 0;
  return 1 - (tmax - theat) / (text - theat);
}

export function co2Response(co2, sco2) {
  if (co2 <= 350) return 1;
  const c = Math.min(co2, 700);
  return 1 + (sco2 * (c - 350)) / 100;
}

// Beta temperature function (Yin et al. 1995), 0 outside (tmin, tmax), 1 at topt.
export function betaResponse(t, tmin, topt, tmax) {
  if (t <= tmin || t >= tmax) return 0;
  const a = (topt - tmin) / (tmax - topt);
  return ((tmax - t) / (tmax - topt)) * Math.pow((t - tmin) / (topt - tmin), a);
}

// SCS curve number runoff, mm.
export function scsRunoff(p, cn) {
  if (p <= 0) return 0;
  const s = 25400 / cn - 254;
  const ia = 0.2 * s;
  if (p <= ia) return 0;
  return ((p - ia) * (p - ia)) / (p - ia + s);
}

// Critical N concentration (%) at shoot biomass W (t/ha).
export function criticalN(ncrit, wTonHa) {
  if (!ncrit) return 0;
  return ncrit.a * Math.pow(Math.max(1, wTonHa), -ncrit.b);
}

/** Resolve a management plan into day-indexed actions. */
export function resolveManagement(mgmt, crop, start, days) {
  const year = Number(start.slice(0, 4));
  const idx = (md) => daysBetween(start, mdToISO(md, year));
  const plantDay = Math.max(0, idx(mgmt.plantingDate || crop.plantMD));
  const n = new Float64Array(days);
  const irr = new Float64Array(days);
  const fung = new Uint8Array(days);
  const nRate = mgmt.nRate ?? crop.defaultN;
  if (nRate > 0 && plantDay < days) n[plantDay] += nRate;
  for (const e of mgmt.nEvents || []) {
    const d = idx(e.date);
    if (d >= 0 && d < days) n[d] += e.kg;
  }
  for (const e of mgmt.irrigationEvents || []) {
    const d = idx(e.date);
    if (d >= 0 && d < days) irr[d] += e.mm;
  }
  for (const e of mgmt.fungicideEvents || []) {
    const d = idx(e.date);
    if (d >= 0 && d < days) fung[d] = 1;
  }
  return { plantDay, n, irr, fung };
}

/**
 * Simulate one season.
 *
 * @param {object} o
 * @param {Array}  o.weather    daily weather [{date, tmax, tmin, prcp, srad, et0}]
 * @param {object} o.crop       crop parameters (see crops.js)
 * @param {object} o.soil       soil parameters (see DEFAULT_SOIL)
 * @param {object} o.mgmt       management: plantingDate, nRate, nEvents, irrigationEvents,
 *                              fungicideEvents, autoIrrigation{allowanceMm, triggerFrac, amountMm},
 *                              autoFungicide{sprays, riskThreshold}
 * @param {object} o.events     scenario events: hail[{date, canopyLoss}], inoculum, co2
 * @param {Array}  o.assim      observations [{date, variable, value}] for nudging
 * @param {boolean} o.record    keep daily trajectories
 * @param {object} o.hooks      optional ML hooks: {rueMultiplier(state, day) -> number}
 */
export function simulate({ weather, crop, soil = {}, mgmt = {}, events = {}, assim = [], record = true, hooks = null }) {
  const sp = { ...DEFAULT_SOIL, ...soil };
  const days = weather.length;
  const start = weather[0].date;
  const year = Number(start.slice(0, 4));
  const M = resolveManagement(mgmt, crop, start, days);
  const rzd = sp.rootDepth || crop.rootDepth;
  const cap = sp.awc * rzd; // mm of plant-available water at field capacity
  const co2 = events.co2 ?? 420;
  const fCO2 = co2Response(co2, crop.SCO2);
  const dz = crop.disease;
  const inoc = events.inoculum ?? 2e-4;
  const diseaseStart = events.diseaseStart ? daysBetween(start, mdToISO(events.diseaseStart, year)) : 0;
  const hail = new Map((events.hail || []).map((h) => [daysBetween(start, mdToISO(h.date, year)), h.canopyLoss]));
  const assimByDay = new Map();
  for (const ob of assim) {
    const d = daysBetween(start, ob.date);
    if (d >= 0 && d < days) {
      if (!assimByDay.has(d)) assimByDay.set(d, []);
      assimByDay.get(d).push(ob);
    }
  }

  const autoIrr = mgmt.autoIrrigation || null;
  let irrLeft = autoIrr ? autoIrr.allowanceMm : 0;
  const autoF = mgmt.autoFungicide || null;
  let spraysLeft = autoF ? autoF.sprays : 0;
  let riskAcc = 0;

  // ---- state -------------------------------------------------------------
  const s = {
    phase: PHASE.FALLOW,
    tt: 0,
    biomass: 0, // kg/ha above-ground dry matter
    i50b: crop.I50B,
    fsolar: 0,
    W: sp.initialFrac * cap, // mm plant-available water
    nsoil: sp.nInit, // kg/ha
    nplant: 0, // kg/ha in crop
    nni: 1,
    sev: 0, // diseased fraction of canopy
    latent: new Float64Array(Math.max(1, dz.latent)),
    protect: 0,
    sinceSpray: 999,
    canopyLoss: 0,
    assimGain: 1,
    matureDay: -1,
    peakFsolar: 0,
    sevYF: 0,
    nYF: 0,
  };

  const T = {
    irr: 0, prcp: 0, runoff: 0, drain: 0, transp: 0, leach: 0, nUptake: 0, nFert: 0,
    sprays: 0, frostEvents: 0, heatDays: 0, stressDays: 0, waterlogDays: 0,
  };

  const R = record ? newRecord(days) : null;

  for (let i = 0; i < days; i++) {
    const w = weather[i];
    const tmean = (w.tmax + w.tmin) / 2;

    // ---- management triggers -----------------------------------------------
    if (i === M.plantDay && s.phase === PHASE.FALLOW) {
      s.phase = PHASE.GROWING;
      s.tt = crop.initTT || 0;
      s.biomass = crop.iniBio || 0;
      s.nplant = s.biomass > 0 && crop.ncrit ? (criticalN(crop.ncrit, s.biomass / 1000) / 100) * s.biomass : 0;
    }
    let irrToday = M.irr[i];
    if (autoIrr && s.phase === PHASE.GROWING && irrLeft > 0 && s.W < (1 - autoIrr.triggerFrac) * cap) {
      const amt = Math.min(autoIrr.amountMm, irrLeft);
      irrToday += amt;
      irrLeft -= amt;
    }
    const nToday = M.n[i];
    let sprayToday = M.fung[i] === 1;

    // ---- water balance ---------------------------------------------------------
    const runoff = scsRunoff(w.prcp, sp.cn);
    const infil = w.prcp - runoff + irrToday; // drip / pivot assumed to infiltrate
    s.W += infil;
    let drain = 0;
    if (s.W > cap) {
      drain = sp.ddc * (s.W - cap);
      s.W -= drain;
    }
    const growing = s.phase === PHASE.GROWING;
    // SIMPLE: transpiration limited by uptake capacity of the root zone.
    const uptakeCap = ALPHA_UPTAKE * Math.min(s.W, cap);
    let transp = 0;
    let arid = 0;
    if (growing) {
      // Demand scales with canopy cover through an FAO-56 style crop coefficient
      // (digi.farm modification; original SIMPLE uses ET0 directly).
      const cover = Math.min(1, s.fsolar / crop.fsolmax);
      const etc = w.et0 * (KC_MIN + ((crop.kcMid ?? KC_MID) - KC_MIN) * cover);
      transp = Math.min(uptakeCap, etc);
      arid = etc > 0 ? 1 - transp / etc : 0;
    } else {
      // fallow / mature: bare-soil evaporation, 35% of the same uptake limit (assumption)
      transp = 0.35 * Math.min(uptakeCap, w.et0);
    }
    s.W = Math.max(0, s.W - transp);
    const fWater = Math.max(0, Math.min(1, 1 - crop.Swater * arid));
    const excess = (s.W - cap) / cap;
    const waterlogged = excess > sp.waterlogTol;
    const fLog = waterlogged ? 0.6 : 1;

    // ---- nitrogen: fertilizer, mineralization, leaching -----------------------
    s.nsoil += nToday;
    const fTsoil = Math.pow(2, (Math.max(0, tmean) - 20) / 10);
    const fMoist = Math.max(0.2, Math.min(1, s.W / cap));
    s.nsoil += sp.nMin20 * fTsoil * fMoist * (tmean > 0 ? 1 : 0.1);
    let leach = 0;
    if (drain > 0) {
      const mobile = 0.6; // nitrate share of mineral N
      leach = Math.min(s.nsoil, (s.nsoil * mobile * drain) / (s.W + drain + 1));
      s.nsoil -= leach;
    }

    // ---- crop growth -------------------------------------------------------------
    let dB = 0;
    let fT = 0;
    let fH = 1;
    let fN = 1;
    let fsolEff = 0;
    if (growing) {
      fT = temperatureResponse(tmean, crop.Tbase, crop.Topt);
      fH = heatResponse(w.tmax, crop.Theat, crop.Text);
      s.tt += Math.max(0, tmean - crop.Tbase);
      s.i50b = Math.max(0, s.i50b + crop.I50maxH * (1 - fH) + crop.I50maxW * (1 - fWater));
      const grow = crop.fsolmax / (1 + Math.exp(-0.01 * (s.tt - crop.I50A)));
      const sen = crop.fsolmax / (1 + Math.exp(0.01 * (s.tt - (crop.Tsum - s.i50b))));
      s.fsolar = Math.min(grow, sen);
      if (s.fsolar > s.peakFsolar) s.peakFsolar = s.fsolar;

      // frost: canopy loss scales with how far below the kill threshold
      if (w.tmin <= crop.frostKill && s.tt > 30) {
        const loss = Math.min(0.9, 0.3 + 0.15 * (crop.frostKill - w.tmin));
        s.canopyLoss = 1 - (1 - s.canopyLoss) * (1 - loss);
        T.frostEvents++;
      }
      if (hail.has(i)) s.canopyLoss = 1 - (1 - s.canopyLoss) * (1 - hail.get(i));

      // disease
      // leaf-wetness proxy (no humidity in the forcing): rain or overhead water = wet;
      // a small diurnal range signals humid nights with dew; otherwise occasional dew.
      const wet = w.prcp >= 0.5 || irrToday >= 1 ? 1 : w.tmax - w.tmin <= 9 ? 0.6 : 0.2;
      const eff = wet * betaResponse(tmean, dz.Tmin, dz.Topt, dz.Tmax);
      riskAcc += eff;
      if (autoF && spraysLeft > 0 && s.sinceSpray > dz.residual && riskAcc >= (autoF.riskThreshold ?? 3)) {
        sprayToday = true;
      }
      if (sprayToday) {
        s.sinceSpray = 0;
        T.sprays++;
        if (autoF && !M.fung[i]) spraysLeft--;
        riskAcc = 0;
      }
      s.protect = s.sinceSpray <= dz.residual ? dz.fungEff : dz.fungEff * Math.exp(-(s.sinceSpray - dz.residual) / 4);
      const present = i >= diseaseStart && s.tt >= (events.diseaseStartStage ?? 0) * crop.Tsum ? 1 : 0;
      const newInf = present * dz.rate * eff * (s.sev + inoc) * Math.max(0, 1 - s.sev) * (1 - s.protect) * (s.fsolar > 0.02 ? 1 : 0);
      const L = s.latent.length;
      const emerging = s.latent[i % L];
      s.latent[i % L] = newInf;
      s.sev = Math.min(0.98, s.sev + emerging);
      const stg = s.tt / crop.Tsum;
      if (stg >= 0.45 && stg <= 1) {
        s.sevYF += s.sev;
        s.nYF++;
      }

      // data assimilation (nudging), see assimilation section of docs/MODEL.md
      const obs = assimByDay.get(i);
      if (obs) applyObservations(s, obs, cap);

      fsolEff = s.fsolar * (1 - s.sev) * (1 - s.canopyLoss) * s.assimGain;
      if (crop.ncrit && !crop.legume) fN = Math.max(0.1, Math.min(1, 1.25 * s.nni - 0.125));
      let rueMult = 1;
      if (hooks && hooks.rueMultiplier) rueMult = hooks.rueMultiplier(s, w, i);
      dB = 10 * crop.RUE * rueMult * fsolEff * w.srad * fCO2 * fT * Math.min(fH, fWater) * fN * fLog;
      s.biomass += dB;

      // N uptake toward the critical curve
      if (crop.ncrit) {
        const wt = s.biomass / 1000;
        const nc = criticalN(crop.ncrit, wt) / 100;
        const demand = Math.max(0, nc * s.biomass - s.nplant);
        let uptake = Math.min(demand, crop.nUptakeMax, 0.15 * s.nsoil);
        if (crop.legume) uptake = demand; // fixation fills the gap
        else s.nsoil -= uptake;
        s.nplant += uptake;
        T.nUptake += uptake;
        s.nni = nc > 0 ? Math.min(1.5, s.nplant / (nc * s.biomass)) : 1;
      }

      // canopy recovery after frost/hail (regrowth), slower late in season
      s.canopyLoss *= s.tt < crop.Tsum * 0.6 ? 0.96 : 0.99;
      s.sinceSpray++;

      if (fH < 1) T.heatDays++;
      if (fWater < 0.8) T.stressDays++;
      if (waterlogged) T.waterlogDays++;

      const done = s.tt >= crop.Tsum || (s.peakFsolar > 0.2 && s.fsolar < 0.005);
      if (done) {
        s.phase = PHASE.MATURE;
        s.matureDay = i;
      }
    } else if (s.phase === PHASE.MATURE && i - s.matureDay >= 7) {
      s.phase = PHASE.HARVESTED;
    }

    T.irr += irrToday;
    T.prcp += w.prcp;
    T.runoff += runoff;
    T.drain += drain;
    T.transp += growing ? transp : 0;
    T.leach += leach;
    T.nFert += nToday;

    if (R) {
      R.phase[i] = s.phase;
      R.tt[i] = s.tt;
      R.stage[i] = s.phase === PHASE.FALLOW ? 0 : Math.min(1.2, s.tt / crop.Tsum);
      R.fsolar[i] = fsolEff;
      R.biomass[i] = s.biomass;
      R.yieldDM[i] = s.biomass * crop.HI;
      R.wfrac[i] = s.W / cap;
      R.nsoil[i] = s.nsoil;
      R.nni[i] = crop.ncrit && !crop.legume ? s.nni : 1;
      R.sev[i] = s.sev;
      R.fwater[i] = growing ? fWater : 1;
      R.fheat[i] = growing ? fH : 1;
      R.ftemp[i] = fT;
      R.fn[i] = fN;
      R.irr[i] = irrToday;
      R.spray[i] = sprayToday ? 1 : 0;
      R.dB[i] = dB;
      R.canopyLoss[i] = s.canopyLoss;
    }
  }

  // direct damage to the harvested organ (cluster rot, tuber blight, fruit lesions)
  const sevYF = s.nYF ? s.sevYF / s.nYF : 0;
  const organLoss = (dz.organLoss || 0) * sevYF;
  const yieldDM = s.biomass * crop.HI * (1 - organLoss);
  if (R) for (let i = 0; i < days; i++) R.yieldDM[i] *= 1 - organLoss;
  return {
    yieldDM,
    biomass: s.biomass,
    matureDay: s.matureDay,
    matureDate: s.matureDay >= 0 ? addDays(start, s.matureDay) : null,
    plantDay: M.plantDay,
    peakSev: s.sev,
    meanSevYieldFormation: sevYF,
    organLoss,
    totals: T,
    final: { W: s.W, cap, nsoil: s.nsoil, nni: s.nni, tt: s.tt },
    daily: R,
  };
}

function applyObservations(s, obs, cap) {
  for (const o of obs) {
    const g = o.gain ?? 0.5;
    if (o.variable === 'ndvi') {
      // fAPAR ~ 1.24 NDVI - 0.168 (Myneni & Williams 1994); nudge a canopy multiplier
      const fObs = Math.max(0, Math.min(0.97, 1.24 * o.value - 0.168));
      const fMod = s.fsolar * (1 - s.sev) * (1 - s.canopyLoss);
      if (fMod > 0.02) {
        const ratio = Math.max(0.4, Math.min(1.6, fObs / fMod));
        s.assimGain = s.assimGain + g * (ratio - s.assimGain);
      }
    } else if (o.variable === 'soil_water_frac') {
      s.W = s.W + g * (o.value * cap - s.W);
    } else if (o.variable === 'disease_severity') {
      s.sev = Math.max(0, Math.min(0.98, s.sev + g * (o.value - s.sev)));
    } else if (o.variable === 'soil_nitrate') {
      s.nsoil = Math.max(0, s.nsoil + g * (o.value - s.nsoil));
    }
  }
}

function newRecord(n) {
  const f = () => new Float32Array(n);
  return {
    phase: new Uint8Array(n), tt: f(), stage: f(), fsolar: f(), biomass: f(), yieldDM: f(), wfrac: f(),
    nsoil: f(), nni: f(), sev: f(), fwater: f(), fheat: f(), ftemp: f(), fn: f(), irr: f(), spray: new Uint8Array(n),
    dB: f(), canopyLoss: f(),
  };
}
