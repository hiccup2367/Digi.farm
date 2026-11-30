// Builds examples/demo-farm.bundle.json: a FICTIONAL farm near Seneca Lake, NY shaped
// exactly like an every.farm export, so the demo exercises the same code path as real data.
// Run: node tools/make-demo.mjs

import { writeFileSync } from 'node:fs';
import { BUNDLE_SCHEMA } from '../src/everyfarm/bundle.js';
import { Rng } from '../src/engine/rng.js';

const LAT0 = 42.862;
const LON0 = -76.995;
const mPerDegLat = 111320;
const mPerDegLon = 111320 * Math.cos((LAT0 * Math.PI) / 180);
const ll = ([x, y]) => [+(LON0 + x / mPerDegLon).toFixed(7), +(LAT0 + y / mPerDegLat).toFixed(7)];
const poly = (pts) => ({ type: 'Polygon', coordinates: [[...pts, pts[0]].map(ll)] });

const headers = [
  { id: 'h_crop', label: 'Crop', type: 'Select', unit: null, timeDimension: 'year' },
  { id: 'h_variety', label: 'Variety', type: 'Text', unit: null, timeDimension: 'year' },
  { id: 'h_plant', label: 'Plant Date', type: 'Date and Time', unit: null, timeDimension: 'year' },
  { id: 'h_n', label: 'N Rate', type: 'Number', unit: 'lb/ac', timeDimension: 'year' },
  { id: 'h_tex', label: 'Soil Texture', type: 'Select', unit: null, timeDimension: null },
  { id: 'h_hsg', label: 'Hydrologic Group', type: 'Select', unit: null, timeDimension: null },
  { id: 'h_irr', label: 'Irrigated', type: 'Select', unit: null, timeDimension: null },
  { id: 'h_yield', label: 'Yield', type: 'Number', unit: null, timeDimension: 'year' },
];

const v = (header, value, period = null) => {
  const h = headers.find((x) => x.id === header);
  return { header, label: h.label, unit: h.unit, period, value };
};
const hist = (vals, first = 2022) => vals.map((y, i) => v('h_yield', y, String(first + i)));

const blocks = [
  {
    id: 'blk_north40', name: 'North 40',
    geometry: poly([[0, 270], [500, 255], [520, 560], [10, 575]]),
    values: [v('h_crop', 'Corn', '2026'), v('h_variety', '95-day hybrid', '2026'), v('h_plant', '2026-05-06T00:00:00Z', '2026'), v('h_n', 150, '2026'), v('h_tex', 'Silt loam'), v('h_hsg', 'B'), v('h_irr', 'No'), ...hist([168, 175, 152, 181])],
  },
  {
    id: 'blk_lakeview', name: 'Lakeview Beans',
    geometry: poly([[540, 300], [900, 290], [905, 560], [545, 565]]),
    values: [v('h_crop', 'Soybeans', '2026'), v('h_plant', '2026-05-21T00:00:00Z', '2026'), v('h_tex', 'Loam'), v('h_hsg', 'B'), v('h_irr', 'No'), ...hist([52, 49, 55], 2023)],
  },
  {
    id: 'blk_backwheat', name: 'Back Wheat',
    geometry: poly([[0, 0], [370, 10], [380, 235], [0, 240]]),
    values: [v('h_crop', 'Winter wheat', '2026'), v('h_n', 80, '2026'), v('h_tex', 'Silt loam'), v('h_hsg', 'C'), v('h_irr', 'No'), ...hist([82, 78, 85], 2023)],
  },
  {
    id: 'blk_spud', name: 'Spud Patch',
    geometry: poly([[400, 0], [580, 0], [585, 235], [400, 240]]),
    values: [v('h_crop', 'Potato', '2026'), v('h_variety', 'Superior', '2026'), v('h_plant', '2026-04-30T00:00:00Z', '2026'), v('h_n', 160, '2026'), v('h_tex', 'Sandy loam'), v('h_hsg', 'A'), v('h_irr', 'Yes'), ...hist([310, 295], 2024)],
  },
  {
    id: 'blk_tomato', name: 'Market Tomatoes',
    geometry: poly([[605, 0], [690, 0], [690, 120], [605, 120]]),
    values: [v('h_crop', 'Tomato', '2026'), v('h_plant', '2026-05-26T00:00:00Z', '2026'), v('h_n', 115, '2026'), v('h_tex', 'Loam'), v('h_irr', 'Drip'), ...hist([24], 2025)],
  },
  {
    id: 'blk_concord', name: 'Concord Vineyard',
    geometry: poly([[715, 20], [905, 10], [905, 270], [705, 275]]),
    values: [v('h_crop', 'Grapes', '2026'), v('h_variety', 'Concord', '2026'), v('h_tex', 'Gravelly loam'), v('h_hsg', 'B'), v('h_irr', 'No'), ...hist([7.8, 8.4, 6.9], 2023)],
  },
];

// Fictional NDVI survey (as from the every.farm Satellite Imagery plugin, Sentinel-2,
// July 15) with a gentle wet/dry pattern across the farm.
const rng = new Rng(7);
const ndvi = [];
for (let x = 20; x <= 890; x += 55)
  for (let y = 15; y <= 560; y += 55) {
    const base = 0.78 - 0.12 * Math.exp(-((x - 250) ** 2 + (y - 420) ** 2) / 2 / 120 ** 2) + 0.05 * Math.sin(x / 140) + (rng.uniform() - 0.5) * 0.04;
    const [lng, lat] = ll([x, y]);
    ndvi.push({ lng, lat, value: +base.toFixed(3), date: '2026-07-15' });
  }

const observations = [
  { id: 'dp1', collectorId: 'col_scout', collectorName: 'Scouting', lat: ll([480, 120])[1], lng: ll([480, 120])[0], date: '2026-07-24', fields: { disease_severity_pct: 3 } },
  { id: 'dp2', collectorId: 'col_scout', collectorName: 'Scouting', lat: ll([800, 150])[1], lng: ll([800, 150])[0], date: '2026-07-10', fields: { disease_severity_pct: 1 } },
  { id: 'dp3', collectorId: 'col_probe', collectorName: 'Soil probe', lat: ll([250, 400])[1], lng: ll([250, 400])[0], date: '2026-07-01', fields: { soil_moisture_pct: 48 } },
];

const bundle = {
  schema: BUNDLE_SCHEMA,
  source: 'every.farm (demo, fictional)',
  exportedAt: '2026-11-13T00:00:00Z',
  farm: { id: 'demo-seneca', name: 'Seneca Ridge Demo Farm (fictional)', geolocation: { lat: LAT0 + 290 / mPerDegLat, lng: LON0 + 450 / mPerDegLon } },
  blockHeaders: headers,
  blocks: blocks.map((b) => ({ ...b, description: '', area: null, properties: {} })),
  observations,
  ndvi,
  weather: null,
};

writeFileSync(new URL('../examples/demo-farm.bundle.json', import.meta.url), JSON.stringify(bundle, null, 1));
console.log(`Wrote demo bundle: ${blocks.length} blocks, ${ndvi.length} NDVI points`);
