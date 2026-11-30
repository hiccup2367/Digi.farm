// Training-data export for machine learning.
//
// Each row is one (block, member, day) transition: forcing + action + state_t -> state_t+1.
// This is the format the Python side (python/digifarm/hybrid.py) trains on, and the format
// a real every.farm archive is mapped into once observed states replace simulated ones.

import { simulate } from './model.js';

export const STATE_VARS = ['tt', 'fsolar', 'biomass', 'wfrac', 'nsoil', 'nni', 'sev', 'canopyLoss'];
export const FORCING_VARS = ['tmax', 'tmin', 'prcp', 'srad', 'et0'];

export function trainingRows(twin, members, { scenario = 'baseline', maxMembers = 20 } = {}) {
  const rows = [];
  for (const b of twin.blocks) {
    members.slice(0, maxMembers).forEach((m, mi) => {
      const r = simulate({ weather: m.weather, crop: b.crop, soil: b.soil, mgmt: b.mgmt, events: m.events, assim: b.assim, record: true });
      const D = r.daily;
      for (let i = 0; i < m.weather.length - 1; i++) {
        if (D.phase[i] !== 1) continue;
        const w = m.weather[i];
        const row = {
          farm_id: twin.farm.id,
          block_id: b.id,
          crop: b.cropId,
          scenario,
          member: mi,
          date: w.date,
          awc: b.soil.awc,
          tmax: r3(w.tmax), tmin: r3(w.tmin), prcp: r3(w.prcp), srad: r3(w.srad), et0: r3(w.et0),
          irr: r3(D.irr[i]), spray: D.spray[i],
        };
        for (const v of STATE_VARS) {
          const src = v === 'tt' ? D.tt : D[v];
          row[`${v}_t`] = r3(src[i]);
          row[`${v}_t1`] = r3(src[i + 1]);
        }
        row.dB = r3(D.dB[i + 1]);
        rows.push(row);
      }
    });
  }
  return rows;
}

export function toCSV(rows) {
  if (!rows.length) return '';
  const cols = Object.keys(rows[0]);
  return [cols.join(','), ...rows.map((r) => cols.map((c) => r[c]).join(','))].join('\n');
}

export function toJSONL(rows) {
  return rows.map((r) => JSON.stringify(r)).join('\n');
}

function r3(x) {
  return Math.round(x * 1000) / 1000;
}
