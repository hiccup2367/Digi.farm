// Monte Carlo ensembles over weather. Every block on the farm sees the SAME weather
// realization for a given member (weather is farm-scale), and every alternative plan is
// evaluated on the same members (common random numbers), so differences between plans
// are not swamped by weather noise.

import { generateWeather, observedSeason, seasonSpan, yearsInRecord } from './weather.js';
import { applyScenarios } from './scenarios.js';
import { simulate } from './model.js';
import { blockEconomics } from './economics.js';
import { toMarketUnits } from './crops.js';

export function quantile(sorted, q) {
  if (!sorted.length) return NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export function summarize(values) {
  const s = Float64Array.from(values).sort();
  const mean = s.reduce((a, b) => a + b, 0) / Math.max(1, s.length);
  return { p10: quantile(s, 0.1), p50: quantile(s, 0.5), p90: quantile(s, 0.9), mean, min: s[0], max: s[s.length - 1] };
}

/** Build the weather for each ensemble member (before scenarios). */
export function memberWeather(twin, { members, seasonYear, weatherMode = 'generator', seed = 2027 }) {
  const { start, days } = seasonSpan(seasonYear);
  const lat = twin.farm.lat;
  const elev = twin.farm.elev || 0;
  if (weatherMode === 'observed' && twin.observedDaily && twin.observedDaily.length) {
    const years = yearsInRecord(twin.observedDaily).filter((y) => {
      const s = seasonSpan(y);
      return twin.observedDaily.some((d) => d.date === s.start) && twin.observedDaily.some((d) => d.date === s.end);
    });
    if (years.length) {
      return years.map((y) => {
        const sp = seasonSpan(y);
        return { label: `Observed ${y}`, year: y, weather: observedSeason(twin.observedDaily, sp.start, sp.days, lat, elev) };
      });
    }
  }
  const out = [];
  for (let m = 0; m < members; m++) {
    out.push({
      label: `Weather draw #${m + 1}`,
      year: seasonYear,
      weather: generateWeather({ normals: twin.normals, start, days, seed: seed * 1000 + m + 1 }),
    });
  }
  return out;
}

/** Apply scenarios to each member. */
export function scenarioWeather(twin, members, scenarioIds, intensity = 1, custom = null) {
  return members.map((m) => {
    const r = applyScenarios(m.weather, scenarioIds, { lat: twin.farm.lat, elev: twin.farm.elev || 0, intensity, custom });
    return { ...m, weather: r.weather, events: r.events };
  });
}

const BAND_VARS = ['yieldDM', 'wfrac', 'sev', 'nni', 'fsolar', 'fwater'];

/**
 * Run the full farm ensemble.
 * Returns per-block outcome distributions and daily P10/P50/P90 bands.
 */
export function runFarmEnsemble(twin, scenMembers, { mgmtOverride = null, costs, bands = true } = {}) {
  const out = { blocks: {}, members: scenMembers.length, dates: scenMembers[0].weather.map((d) => d.date) };
  const days = out.dates.length;
  for (const b of twin.blocks) {
    const mgmt = mgmtOverride ? mgmtOverride(b) : b.mgmt;
    const ys = [];
    const prof = [];
    const rev = [];
    const sev = [];
    const stress = [];
    const mature = [];
    const series = bands ? Object.fromEntries(BAND_VARS.map((v) => [v, []])) : null;
    for (const m of scenMembers) {
      const r = simulate({ weather: m.weather, crop: b.crop, soil: b.soil, mgmt, events: m.events, assim: b.assim, record: bands });
      const e = blockEconomics({ crop: b.crop, result: r, acres: b.acres, costs });
      ys.push(toMarketUnits(b.crop, r.yieldDM));
      prof.push(e.profit);
      rev.push(e.revenue);
      sev.push(r.peakSev);
      stress.push(r.totals.stressDays);
      mature.push(r.matureDay);
      if (bands) for (const v of BAND_VARS) series[v].push(r.daily[v]);
    }
    let band = null;
    if (bands) {
      band = {};
      for (const v of BAND_VARS) {
        const p10 = new Float32Array(days);
        const p50 = new Float32Array(days);
        const p90 = new Float32Array(days);
        const col = new Float64Array(series[v].length);
        for (let d = 0; d < days; d++) {
          for (let k = 0; k < col.length; k++) col[k] = series[v][k][d];
          col.sort();
          p10[d] = quantile(col, 0.1);
          p50[d] = quantile(col, 0.5);
          p90[d] = quantile(col, 0.9);
        }
        band[v] = { p10, p50, p90 };
      }
    }
    out.blocks[b.id] = {
      yield: summarize(ys),
      yieldUnit: b.crop.yield.unit,
      profit: summarize(prof),
      revenue: summarize(rev),
      peakSeverity: summarize(sev),
      stressDays: summarize(stress),
      matureDay: summarize(mature.filter((d) => d >= 0)),
      raw: { yield: ys, profit: prof, revenue: rev },
      band,
    };
  }
  out.total = {
    profit: summarize(scenMembers.map((_, k) => twin.blocks.reduce((s, b) => s + out.blocks[b.id].raw.profit[k], 0))),
    revenue: summarize(scenMembers.map((_, k) => twin.blocks.reduce((s, b) => s + out.blocks[b.id].raw.revenue[k], 0))),
  };
  return out;
}

/**
 * Calibrate each block's harvest index so the baseline ensemble median matches the
 * block's own yield history (from every.farm "Yield" headers). Bounded to +/-30% so a
 * single odd year cannot distort the crop model. Returns a log of changes.
 */
export function calibrateToHistory(twin, members, { bound = 0.3 } = {}) {
  const log = [];
  for (const b of twin.blocks) {
    if (!b.yieldHistory) continue;
    const ys = members
      .map((m) => toMarketUnits(b.crop, simulate({ weather: m.weather, crop: b.crop, soil: b.soil, mgmt: b.mgmt, events: m.events, record: false }).yieldDM))
      .sort((x, y) => x - y);
    const sim = quantile(ys, 0.5);
    if (!(sim > 0)) continue;
    const k = Math.max(1 - bound, Math.min(1 + bound, b.yieldHistory.mean / sim));
    const before = b.crop.HI;
    b.crop = { ...b.crop, HI: b.crop.HI * k };
    b.calibration = { simulated: sim, observed: b.yieldHistory.mean, factor: k, hiBefore: before, hiAfter: b.crop.HI, years: b.yieldHistory.n };
    log.push({ block: b.name, ...b.calibration });
  }
  return log;
}
