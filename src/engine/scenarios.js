// What-if scenarios. Each scenario edits the weather stream and/or injects events.
// Scenarios stack: select several and they are applied in order.
// `intensity` (0 to 2, default 1) scales every perturbation.

import { refreshDerived } from './weather.js';

export const SCENARIOS = {
  baseline: {
    id: 'baseline',
    name: 'Baseline',
    icon: 'sun',
    description: 'Climate-normal weather, current management.',
    weather: {},
    events: {},
  },
  drought: {
    id: 'drought',
    name: 'Summer drought',
    icon: 'drought',
    description: 'June to August rainfall cut to 35% and 1.5 C warmer, similar in shape to the 2012 Midwest drought.',
    weather: {
      precip: [{ from: '06-01', to: '08-31', factor: 0.35 }],
      temp: [{ from: '06-01', to: '08-31', tmax: 1.5, tmin: 1.0 }],
    },
    events: {},
  },
  heatwave: {
    id: 'heatwave',
    name: 'July heatwave',
    icon: 'heat',
    description: 'Twelve days near flowering with afternoons about 7 C above normal.',
    weather: { temp: [{ from: '07-10', to: '07-21', tmax: 7, tmin: 3 }] },
    events: {},
  },
  fungal: {
    id: 'fungal',
    name: 'Fungal outbreak',
    icon: 'fungus',
    description: 'Heavy inoculum arrives once each crop is about a third of the way to maturity, and July is wet: each crop\'s main foliar pathogen spreads.',
    weather: { precip: [{ from: '07-01', to: '07-31', factor: 1.5 }] },
    events: { inoculum: 0.03, diseaseStartStage: 0.3 },
  },
  wet: {
    id: 'wet',
    name: 'Wet spring',
    icon: 'rain',
    description: 'May and June rainfall doubled: waterlogging, nitrate leaching, delayed growth.',
    weather: { precip: [{ from: '05-01', to: '06-30', factor: 2.0 }] },
    events: {},
  },
  frost: {
    id: 'frost',
    name: 'Late frost',
    icon: 'frost',
    description: 'A radiative frost on May 24 and 25 (-4 C and -2 C) after emergence or budbreak.',
    weather: { setTmin: [{ date: '05-24', value: -4 }, { date: '05-25', value: -2 }] },
    events: {},
  },
  hail: {
    id: 'hail',
    name: 'Hailstorm',
    icon: 'hail',
    description: 'Hail on July 25 strips about half of the canopy.',
    weather: { addRain: [{ date: '07-25', mm: 35 }] },
    events: { hail: [{ date: '07-25', canopyLoss: 0.5 }] },
  },
  climate2050: {
    id: 'climate2050',
    name: 'Climate 2050',
    icon: 'globe',
    description: '+2.2 C year-round, summer rain 10% lower, CO2 at 550 ppm (mid-century, mid-range emissions).',
    weather: {
      temp: [{ from: '01-01', to: '12-31', tmax: 2.2, tmin: 2.2 }],
      precip: [{ from: '06-01', to: '08-31', factor: 0.9 }],
    },
    events: { co2: 550 },
  },
};

function inWindow(date, from, to) {
  const md = date.slice(5);
  return from <= to ? md >= from && md <= to : md >= from || md <= to;
}

/**
 * Apply a stack of scenarios to a weather series (returns a new array).
 * Events from all scenarios are merged; the strongest inoculum and highest CO2 win.
 */
export function applyScenarios(weather, ids, { lat, elev = 0, intensity = 1, custom = null } = {}) {
  const w = weather.map((d) => ({ ...d }));
  const events = { hail: [], inoculum: undefined, diseaseStart: undefined, diseaseStartStage: undefined, co2: undefined };
  const list = ids.map((id) => SCENARIOS[id]).filter(Boolean);
  if (custom) list.push(custom);
  const k = intensity;
  let tempEdited = false;
  for (const sc of list) {
    const W = sc.weather || {};
    for (const p of W.precip || []) {
      const f = 1 + (p.factor - 1) * k;
      for (const d of w) if (inWindow(d.date, p.from, p.to)) d.prcp *= Math.max(0, f);
    }
    for (const t of W.temp || []) {
      for (const d of w)
        if (inWindow(d.date, t.from, t.to)) {
          d.tmax += (t.tmax || 0) * k;
          d.tmin += (t.tmin || 0) * k;
          tempEdited = true;
        }
    }
    for (const s of W.setTmin || []) {
      for (const d of w)
        if (d.date.slice(5) === s.date) {
          d.tmin = Math.min(d.tmin, s.value * Math.min(1, k) + d.tmin * (1 - Math.min(1, k)));
          d.tmax = Math.max(d.tmin + 4, Math.min(d.tmax, 12));
          tempEdited = true;
        }
    }
    for (const a of W.addRain || []) {
      for (const d of w) if (d.date.slice(5) === a.date) d.prcp += a.mm * k;
    }
    const E = sc.events || {};
    if (E.hail) events.hail.push(...E.hail.map((h) => ({ ...h, canopyLoss: Math.min(0.95, h.canopyLoss * k) })));
    if (E.inoculum != null) events.inoculum = Math.max(events.inoculum ?? 0, E.inoculum * k);
    if (E.diseaseStart) events.diseaseStart = E.diseaseStart;
    if (E.diseaseStartStage != null) events.diseaseStartStage = E.diseaseStartStage;
    if (E.co2 != null) events.co2 = Math.max(events.co2 ?? 0, 420 + (E.co2 - 420) * k);
  }
  if (tempEdited) refreshDerived(w, lat, elev, true);
  for (const key of Object.keys(events)) if (events[key] === undefined) delete events[key];
  return { weather: w, events };
}
