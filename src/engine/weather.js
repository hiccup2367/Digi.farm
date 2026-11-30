// Stochastic daily weather generator and observed-weather utilities.
//
// Generator: a Richardson (1981) style scheme.
//   * precipitation occurrence: first-order two-state Markov chain
//   * precipitation amount: gamma distribution (shape ALPHA), mean matched to monthly normals
//   * Tmax / Tmin: daily-interpolated normals plus correlated AR(1) anomalies,
//     with wet-day adjustments (cooler days, warmer nights)
//   * radiation and ET0: derived from temperature (FAO-56 eqs. 50 and 52)
//
// When a farm bundle carries Daymet data, monthly normals are re-estimated from it
// (normalsFromDaily) and observed seasons can be replayed directly.

import { Rng } from './rng.js';
import { extraterrestrialRadiation, solarFromTempRange, et0Hargreaves } from './solar.js';
import { addDays, dayOfYear, parseISO, toISO } from './dates.js';

const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const ALPHA = 0.75; // gamma shape for daily rain amounts (typical humid-temperate value)
const PERSIST = 0.25; // p11 - p01, wet-day persistence
const RHO = 0.65; // lag-1 autocorrelation of temperature anomalies
const SD_TMAX = 3.6;
const SD_TMIN = 3.1;
const CORR_MAXMIN = 0.6;

// Approximate 1991-2020 climate normals for Geneva, NY (Cornell AgriTech).
// Rounded values for demonstration: replace with Daymet for the farm's own pixel.
export const GENEVA_NY = {
  name: 'Geneva, NY (approximate normals)',
  lat: 42.88,
  lon: -77.03,
  elev: 218,
  tmax: [-0.6, 0.6, 5.3, 12.6, 19.5, 24.6, 27.3, 26.3, 22.3, 15.3, 8.7, 2.6],
  tmin: [-9.2, -8.6, -4.6, 1.3, 7.1, 12.5, 15.2, 14.5, 10.6, 4.6, -0.4, -5.4],
  prcp: [52, 46, 63, 75, 82, 92, 90, 85, 84, 80, 67, 60], // mm per month
  wetFrac: [0.55, 0.5, 0.45, 0.43, 0.39, 0.37, 0.33, 0.32, 0.33, 0.39, 0.47, 0.52],
};

function monthMid(i) {
  let s = 0;
  for (let k = 0; k < i; k++) s += MONTH_DAYS[k];
  return s + MONTH_DAYS[i] / 2;
}
const MIDS = MONTH_DAYS.map((_, i) => monthMid(i));

// Linear interpolation between month midpoints on a 365-day circle.
export function dailyFromMonthly(values, doy) {
  const x = Math.min(365, Math.max(1, doy)) - 0.5;
  let i1 = MIDS.findIndex((m) => m > x);
  if (i1 === -1) i1 = 12;
  const i0 = (i1 + 11) % 12;
  const m0 = i1 === 0 ? MIDS[11] - 365 : MIDS[i0];
  const m1 = i1 === 12 ? MIDS[0] + 365 : MIDS[i1];
  const v0 = values[i0];
  const v1 = values[i1 % 12];
  const w = (x - m0) / (m1 - m0);
  return v0 + (v1 - v0) * w;
}

function finishDay(day, lat, elev) {
  const ra = extraterrestrialRadiation(lat, day.doy);
  if (day.srad == null) day.srad = solarFromTempRange(day.tmax, day.tmin, ra, elev);
  day.et0 = et0Hargreaves(day.tmax, day.tmin, ra);
  day.ra = ra;
  return day;
}

/**
 * Generate `days` days of weather starting at `start` (ISO date).
 * Returns an array of {date, doy, tmax, tmin, prcp, srad, et0}.
 */
export function generateWeather({ normals = GENEVA_NY, start, days, seed = 1 }) {
  const rng = new Rng(seed);
  const out = [];
  let wet = false;
  let aMax = 0;
  let aMin = 0;
  for (let i = 0; i < days; i++) {
    const date = addDays(start, i);
    const doy = Math.min(365, dayOfYear(date));
    const m = Number(date.slice(5, 7)) - 1;
    const pi = normals.wetFrac[m];
    const p01 = pi * (1 - PERSIST);
    const p11 = p01 + PERSIST;
    wet = rng.uniform() < (wet ? p11 : p01);
    const meanDaily = normals.prcp[m] / MONTH_DAYS[m];
    const meanWet = meanDaily / pi;
    let prcp = 0;
    if (wet) prcp = rng.gamma(ALPHA) * (meanWet / ALPHA);

    const z1 = rng.normal();
    const z2 = rng.normal();
    const e1 = z1;
    const e2 = CORR_MAXMIN * z1 + Math.sqrt(1 - CORR_MAXMIN * CORR_MAXMIN) * z2;
    aMax = RHO * aMax + Math.sqrt(1 - RHO * RHO) * SD_TMAX * e1;
    aMin = RHO * aMin + Math.sqrt(1 - RHO * RHO) * SD_TMIN * e2;

    let tmax = dailyFromMonthly(normals.tmax, doy) + aMax;
    let tmin = dailyFromMonthly(normals.tmin, doy) + aMin;
    // wet days: cooler afternoons, milder nights (keeps the long-run mean close to normals)
    if (wet) {
      tmax -= 1.6;
      tmin += 0.6;
    } else {
      tmax += 0.6 * (pi / (1 - pi));
      tmin -= 0.2 * (pi / (1 - pi));
    }
    if (tmax < tmin + 1) {
      const mid = (tmax + tmin) / 2;
      tmax = mid + 0.5;
      tmin = mid - 0.5;
    }
    out.push(finishDay({ date, doy, tmax, tmin, prcp }, normals.lat, normals.elev || 0));
  }
  return out;
}

/** Recompute derived variables after a scenario has edited temperatures. */
export function refreshDerived(weather, lat, elev = 0, keepObservedSrad = false) {
  for (const d of weather) {
    if (!keepObservedSrad || d.sradObserved == null) d.srad = null;
    else d.srad = d.sradObserved;
    finishDay(d, lat, elev);
  }
  return weather;
}

/**
 * Parse Daymet single-pixel CSV (https://daymet.ornl.gov/single-pixel/).
 * srad is reported as W m-2 averaged over daylight; MJ m-2 d-1 = srad * dayl / 1e6.
 */
export function parseDaymetCSV(text) {
  const lines = text.split(/\r?\n/);
  const hi = lines.findIndex((l) => l.startsWith('year,'));
  if (hi < 0) throw new Error('Not a Daymet CSV: missing "year," header');
  const head = lines[hi].split(',').map((h) => h.trim());
  const col = (prefix) => head.findIndex((h) => h.startsWith(prefix));
  const iy = col('year');
  const id = col('yday');
  const idl = col('dayl');
  const ip = col('prcp');
  const is = col('srad');
  const ix = col('tmax');
  const imn = col('tmin');
  const rows = [];
  for (const l of lines.slice(hi + 1)) {
    if (!l.trim()) continue;
    const c = l.split(',').map(Number);
    const date = toISO(Date.UTC(c[iy], 0, 1) + (c[id] - 1) * 86400000);
    const srad = is >= 0 && idl >= 0 ? (c[is] * c[idl]) / 1e6 : null;
    rows.push({ date, tmax: c[ix], tmin: c[imn], prcp: c[ip], srad });
  }
  return rows;
}

/** Monthly normals (plus wet-day frequency) estimated from a multi-year daily record. */
export function normalsFromDaily(daily, meta = {}) {
  const acc = Array.from({ length: 12 }, () => ({ tx: 0, tn: 0, p: 0, wet: 0, n: 0 }));
  const years = new Set();
  for (const d of daily) {
    const m = Number(d.date.slice(5, 7)) - 1;
    years.add(d.date.slice(0, 4));
    const a = acc[m];
    a.tx += d.tmax;
    a.tn += d.tmin;
    a.p += d.prcp;
    a.wet += d.prcp >= 0.25 ? 1 : 0;
    a.n += 1;
  }
  const ny = Math.max(1, years.size);
  return {
    name: meta.name || 'Normals from daily record',
    lat: meta.lat,
    lon: meta.lon,
    elev: meta.elev || 0,
    tmax: acc.map((a) => a.tx / Math.max(1, a.n)),
    tmin: acc.map((a) => a.tn / Math.max(1, a.n)),
    prcp: acc.map((a) => a.p / ny),
    wetFrac: acc.map((a) => Math.min(0.9, Math.max(0.05, a.wet / Math.max(1, a.n)))),
  };
}

/** Pull one observed season out of a daily record, starting at `start` (dates keep their own year). */
export function observedSeason(daily, start, days, lat, elev = 0) {
  const byDate = new Map(daily.map((d) => [d.date, d]));
  const out = [];
  for (let i = 0; i < days; i++) {
    const date = addDays(start, i);
    let src = byDate.get(date);
    if (!src) {
      // Daymet drops Dec 31 in leap years; reuse the previous day.
      src = out.length ? { ...out[out.length - 1], date } : null;
      if (!src) throw new Error(`Observed weather missing ${date}`);
    }
    const day = {
      date,
      doy: Math.min(365, dayOfYear(date)),
      tmax: src.tmax,
      tmin: src.tmin,
      prcp: src.prcp,
      srad: src.srad ?? null,
      sradObserved: src.srad ?? null,
    };
    out.push(finishDay(day, lat, elev));
  }
  return out;
}

export function yearsInRecord(daily) {
  return [...new Set(daily.map((d) => Number(d.date.slice(0, 4))))].sort();
}

export function seasonSpan(year) {
  // Simulation window used across the engine: Mar 1 to Nov 30 of the season year.
  const start = `${year}-03-01`;
  const end = `${year}-11-30`;
  return { start, end, days: Math.round((parseISO(end) - parseISO(start)) / 86400000) + 1 };
}
