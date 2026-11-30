// Parity fixtures: the JS engine's answers for a few seeds, checked by python/tests/test_parity.py
import { writeFileSync } from 'node:fs';
import { generateWeather, seasonSpan } from '../src/engine/weather.js';
import { CROPS, defaultManagement } from '../src/engine/crops.js';
import { simulate } from '../src/engine/model.js';

const { start, days } = seasonSpan(2027);
const cases = [];
for (const seed of [1, 2, 3]) {
  const w = generateWeather({ start, days, seed });
  const row = { seed, weather: w.slice(0, 120).map((d) => [d.tmax, d.tmin, d.prcp, d.srad, d.et0]), yields: {} };
  for (const id of Object.keys(CROPS)) {
    const r = simulate({ weather: w, crop: CROPS[id], mgmt: defaultManagement(CROPS[id]), record: false });
    row.yields[id] = { yieldDM: r.yieldDM, matureDay: r.matureDay, sprays: r.totals.sprays, irr: r.totals.irr };
  }
  cases.push(row);
}
writeFileSync(new URL('../python/tests/fixtures.json', import.meta.url), JSON.stringify({ start, days, cases }));
console.log('Wrote python/tests/fixtures.json');
