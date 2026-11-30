// "I have $X extra. Where should it go?"
//
// Marginal-value budget allocation over the digital twin:
//   1. For every block and every intervention type, simulate dose levels 0..L on the
//      same weather ensemble (common random numbers).
//   2. Each step from level k-1 to k has a cost and an expected revenue gain.
//   3. Greedy allocation by expected gain per dollar, taking each block's steps in
//      order, allowing a partial last step (treat part of the block).
// Greedy is optimal for this fractional problem when returns diminish with dose; the
// report flags any step where they do not. Interactions between intervention types on
// the same block are not modelled here (each is valued against the current plan).

import { simulate } from './model.js';
import { blockEconomics, DEFAULT_COSTS } from './economics.js';
import { addDays } from './dates.js';

export const INTERVENTIONS = {
  irrigation: {
    id: 'irrigation',
    label: 'Irrigation',
    unitLabel: '1 in of water',
    levels: 3,
    stepCostPerAc: (c) => (25.4 / 25.4) * c.irrigationPerAcIn,
    apply(mgmt, level) {
      if (!level) return mgmt;
      const a = mgmt.autoIrrigation || { allowanceMm: 0, triggerFrac: 0.5, amountMm: 25.4 };
      return { ...mgmt, autoIrrigation: { ...a, allowanceMm: a.allowanceMm + 25.4 * level, amountMm: 25.4 } };
    },
  },
  nitrogen: {
    id: 'nitrogen',
    label: 'Sidedress nitrogen',
    unitLabel: '20 lb N/ac',
    levels: 3,
    stepCostPerAc: (c, k) => 20 * c.nPricePerLb + (k === 1 ? c.nApplicationPerAc : 0),
    eligible: (b) => !b.crop.legume && !!b.crop.ncrit,
    apply(mgmt, level, b, start) {
      if (!level) return mgmt;
      const plant = mgmt.plantingDate || b.crop.plantMD;
      const iso = /^\d{4}-/.test(plant) ? plant : `${start.slice(0, 4)}-${plant}`;
      const date = addDays(iso, 40); // around V6 for corn, stem elongation for wheat
      return { ...mgmt, nEvents: [...(mgmt.nEvents || []), { date, kg: 22.4 * level }] };
    },
  },
  fungicide: {
    id: 'fungicide',
    label: 'Fungicide spray',
    unitLabel: '1 risk-timed spray',
    levels: 2,
    stepCostPerAc: (c) => c.sprayPerAc,
    apply(mgmt, level) {
      if (!level) return mgmt;
      const a = mgmt.autoFungicide || { sprays: 0, riskThreshold: 3 };
      return { ...mgmt, autoFungicide: { ...a, sprays: a.sprays + level } };
    },
  },
};

function meanRevenue(b, members, mgmt, costs) {
  let sum = 0;
  const per = [];
  for (const m of members) {
    const r = simulate({ weather: m.weather, crop: b.crop, soil: b.soil, mgmt, events: m.events, assim: b.assim, record: false });
    const e = blockEconomics({ crop: b.crop, result: r, acres: b.acres, costs });
    sum += e.revenue;
    per.push(e.revenue);
  }
  return { mean: sum / members.length, per };
}

/**
 * @param twin        digital twin
 * @param members     scenario-applied weather members (see ensemble.scenarioWeather)
 * @param budget      dollars
 * @param opts.costs  cost table
 * @param opts.allow  which intervention ids to consider
 */
export function allocateBudget(twin, members, budget, { costs = DEFAULT_COSTS, allow = Object.keys(INTERVENTIONS) } = {}) {
  const start = members[0].weather[0].date;
  const steps = [];
  for (const b of twin.blocks) {
    const base = meanRevenue(b, members, b.mgmt, costs);
    for (const id of allow) {
      const iv = INTERVENTIONS[id];
      if (iv.eligible && !iv.eligible(b)) continue;
      if (id === 'irrigation' && b.irrigable === false) continue;
      let prev = base;
      for (let k = 1; k <= iv.levels; k++) {
        const mg = iv.apply(b.mgmt, k, b, start);
        const cur = meanRevenue(b, members, mg, costs);
        const costPerAc = iv.stepCostPerAc(costs, k);
        const cost = costPerAc * b.acres;
        const gain = cur.mean - prev.mean;
        const losses = cur.per.filter((v, i) => v - prev.per[i] < cost).length;
        steps.push({
          blockId: b.id,
          blockName: b.name,
          intervention: id,
          label: iv.label,
          unitLabel: iv.unitLabel,
          level: k,
          costPerAc,
          cost,
          gain,
          ratio: cost > 0 ? gain / cost : 0,
          probLoss: losses / members.length,
        });
        prev = cur;
      }
    }
  }

  // greedy over available next steps
  const taken = new Map(); // key blockId|intervention -> level reached
  const plan = [];
  let left = budget;
  for (;;) {
    let best = null;
    for (const st of steps) {
      const key = `${st.blockId}|${st.intervention}`;
      if ((taken.get(key) || 0) !== st.level - 1) continue;
      if (st.ratio <= 1) continue; // must at least pay for itself on expectation
      if (!best || st.ratio > best.ratio) best = st;
    }
    if (!best || left <= 0.5) break;
    const spend = Math.min(left, best.cost);
    const frac = spend / best.cost;
    plan.push({ ...best, spend, areaFraction: frac, acresTreated: frac * (best.cost / best.costPerAc), expectedGain: best.gain * frac, expectedNet: best.gain * frac - spend });
    left -= spend;
    if (frac < 0.999) break;
    taken.set(`${best.blockId}|${best.intervention}`, best.level);
  }

  const nonConcave = [];
  const byKey = {};
  for (const st of steps) (byKey[`${st.blockId}|${st.intervention}`] ||= []).push(st);
  for (const arr of Object.values(byKey)) {
    for (let i = 1; i < arr.length; i++) if (arr[i].ratio > arr[i - 1].ratio * 1.05) nonConcave.push(arr[i]);
  }

  const spent = budget - left;
  const gain = plan.reduce((s, p) => s + p.expectedGain, 0);
  return {
    budget,
    spent,
    unspent: left,
    expectedGain: gain,
    expectedNet: gain - spent,
    plan,
    candidates: steps.sort((a, b) => b.ratio - a.ratio),
    nonConcave,
    members: members.length,
  };
}
