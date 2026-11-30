#!/usr/bin/env node
// Export an every.farm farm into a digifarm bundle (JSON on stdout).
//
//   EVERYFARM_TOKEN=efv_... node tools/export-farm.mjs --list
//   (or put EVERYFARM_TOKEN in a .env file at the repo root; see .env.example)
//   EVERYFARM_TOKEN=efv_... node tools/export-farm.mjs --farm <farmId> \
//        [--ndvi <datasetId> [--ndvi-date YYYY-MM-DD]] [--collector <id> ...] \
//        [--daymet [--years 2015-2025]] > farm.bundle.json
//
// --daymet pulls daily weather for the farm's location from ORNL Daymet (public,
// no key), which replaces the approximate Geneva, NY normals with the farm's own climate.

import { EveryFarmClient } from '../src/everyfarm/client.js';
import { fetchFarmBundle, normalizeLatLng } from '../src/everyfarm/bundle.js';
import { parseDaymetCSV } from '../src/engine/weather.js';
import { loadEnv } from './env.mjs';

loadEnv();

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const opt = (name, def = null) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : def;
};
const many = (name) => args.flatMap((a, i) => (a === `--${name}` && args[i + 1] ? [args[i + 1]] : []));
const log = (m) => process.stderr.write(`${m}\n`);

const token = process.env.EVERYFARM_TOKEN;
const baseUrl = process.env.EVERYFARM_BASE_URL || 'https://api.every.farm';
if (!token) {
  log('Set EVERYFARM_TOKEN (create one in app.every.farm > account menu > API Tokens).');
  process.exit(1);
}
const client = new EveryFarmClient({ token, baseUrl, onLog: log });

if (flag('list')) {
  const farms = await client.listFarms();
  for (const f of Array.isArray(farms) ? farms : farms.farms || []) log(`${f.id}\t${f.name}\t${f.role || ''}`);
  process.exit(0);
}

const farmId = opt('farm');
if (!farmId) {
  log('Usage: --farm <farmId> (see --list)');
  process.exit(1);
}

let daymet = null;
if (flag('daymet')) {
  const farm = await client.getFarm(farmId);
  let g = normalizeLatLng(farm.geolocation);
  if (!g) {
    log('Farm has no geolocation; using the first block centroid.');
    const b = await client.listBlocks(farmId, 1);
    const blk = (Array.isArray(b) ? b : b.blocks || [])[0];
    const ring = blk && blk.footprint && blk.footprint.coordinates && blk.footprint.coordinates[0];
    if (ring) g = { lng: ring.reduce((s, p) => s + p[0], 0) / ring.length, lat: ring.reduce((s, p) => s + p[1], 0) / ring.length };
  }
  if (!g) {
    log('Could not locate the farm for Daymet; skipping weather.');
  } else {
    const [y0, y1] = (opt('years') || `${new Date().getFullYear() - 11}-${new Date().getFullYear() - 1}`).split('-').map(Number);
    const years = Array.from({ length: y1 - y0 + 1 }, (_, i) => y0 + i).join(',');
    const url = `https://daymet.ornl.gov/single-pixel/api/data?lat=${g.lat.toFixed(5)}&lon=${g.lng.toFixed(5)}&vars=tmax,tmin,prcp,srad,dayl&years=${years}`;
    log(`Fetching Daymet ${years} for ${g.lat.toFixed(4)}, ${g.lng.toFixed(4)}`);
    const res = await fetch(url);
    if (!res.ok) log(`Daymet returned ${res.status}; skipping weather.`);
    else daymet = parseDaymetCSV(await res.text());
  }
}

const bundle = await fetchFarmBundle(client, farmId, {
  ndviDatasetId: opt('ndvi'),
  ndviDate: opt('ndvi-date'),
  collectorIds: many('collector'),
  daymet,
  onLog: log,
});
process.stdout.write(JSON.stringify(bundle, null, 1));
log(`Exported ${bundle.blocks.length} blocks${daymet ? `, ${daymet.length} days of Daymet weather` : ''}.`);
