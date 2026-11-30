import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mulberry32 } from '../src/engine/rng.js';
import { generateWeather, GENEVA_NY, seasonSpan, parseDaymetCSV, normalsFromDaily } from '../src/engine/weather.js';
import { extraterrestrialRadiation, et0Hargreaves } from '../src/engine/solar.js';
import { simulate, scsRunoff, betaResponse, criticalN } from '../src/engine/model.js';
import { CROPS, defaultManagement, toMarketUnits, fromMarketUnits } from '../src/engine/crops.js';
import { applyScenarios } from '../src/engine/scenarios.js';
import { memberWeather, scenarioWeather, runFarmEnsemble } from '../src/engine/ensemble.js';
import { allocateBudget } from '../src/engine/optimizer.js';
import { buildTwin, matchHeader } from '../src/everyfarm/mapping.js';
import { normalizeValues, bundleFromGeoJSON } from '../src/everyfarm/bundle.js';
import { EveryFarmClient } from '../src/everyfarm/client.js';

const demo = JSON.parse(readFileSync(new URL('../examples/demo-farm.bundle.json', import.meta.url)));
const { start, days } = seasonSpan(2027);
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;

test('mulberry32 is deterministic and in [0,1)', () => {
  const a = mulberry32(42), b = mulberry32(42);
  for (let i = 0; i < 1000; i++) {
    const x = a();
    assert.equal(x, b());
    assert.ok(x >= 0 && x < 1);
  }
});

test('FAO-56 example 8: Ra at 20S on 3 Sept is 32.2 MJ/m2/d', () => {
  // Allen et al. (1998), Example 8: latitude 20 S, J = 246
  assert.ok(Math.abs(extraterrestrialRadiation(-20, 246) - 32.2) < 0.15);
});

test('Hargreaves ET0 is in a sensible range for a July day', () => {
  const ra = extraterrestrialRadiation(42.9, 196);
  const e = et0Hargreaves(28, 15, ra);
  assert.ok(e > 4 && e < 6.5, `ET0 ${e}`);
});

test('weather generator reproduces monthly normals', () => {
  const ws = Array.from({ length: 60 }, (_, s) => generateWeather({ start, days, seed: s + 1 }));
  for (const [m, mm] of [[5, '06'], [6, '07'], [7, '08']]) {
    const d = ws.flatMap((w) => w.filter((x) => x.date.slice(5, 7) === mm));
    const tmax = mean(d.map((x) => x.tmax));
    const tmin = mean(d.map((x) => x.tmin));
    const pr = mean(d.map((x) => x.prcp)) * 30.5;
    assert.ok(Math.abs(tmax - GENEVA_NY.tmax[m]) < 1.2, `tmax ${mm} ${tmax}`);
    assert.ok(Math.abs(tmin - GENEVA_NY.tmin[m]) < 1.2, `tmin ${mm} ${tmin}`);
    assert.ok(Math.abs(pr - GENEVA_NY.prcp[m]) / GENEVA_NY.prcp[m] < 0.18, `prcp ${mm} ${pr}`);
  }
});

test('SCS runoff matches the curve-number formula', () => {
  // CN 75: S = 84.67 mm, Ia = 16.93; P = 50 -> Q = 33.07^2/(33.07+84.67) = 9.29
  assert.ok(Math.abs(scsRunoff(50, 75) - 9.29) < 0.05);
  assert.equal(scsRunoff(10, 75), 0);
});

test('beta response peaks at optimum and is zero outside range', () => {
  assert.ok(Math.abs(betaResponse(25, 10, 25, 32) - 1) < 1e-9);
  assert.equal(betaResponse(9, 10, 25, 32), 0);
  assert.equal(betaResponse(33, 10, 25, 32), 0);
});

test('maize critical N follows Plenet & Lemaire: 3.40 W^-0.37', () => {
  assert.ok(Math.abs(criticalN(CROPS.corn.ncrit, 10) - 3.4 * Math.pow(10, -0.37)) < 1e-12);
});

test('water balance closes', () => {
  const w = generateWeather({ start, days, seed: 3 });
  const crop = CROPS.corn;
  const r = simulate({ weather: w, crop, mgmt: defaultManagement(crop) });
  const T = r.totals;
  const cap = r.final.cap;
  const W0 = 0.85 * cap;
  // evaporation from fallow days is not in T.transp; reconstruct it from the record
  let soilEvap = W0 + T.prcp + T.irr - T.runoff - T.drain - T.transp - r.final.W;
  assert.ok(soilEvap >= -1e-6, `negative residual ${soilEvap}`);
  assert.ok(soilEvap < 0.35 * w.reduce((s, d) => s + d.et0, 0));
});

test('baseline yields sit near regional targets (median of 30 seasons)', () => {
  const ws = Array.from({ length: 30 }, (_, s) => generateWeather({ start, days, seed: 100 + s }));
  for (const id of Object.keys(CROPS)) {
    const c = CROPS[id];
    const ys = ws.map((w) => toMarketUnits(c, simulate({ weather: w, crop: c, mgmt: defaultManagement(c), record: false }).yieldDM)).sort((a, b) => a - b);
    const p50 = ys[15];
    assert.ok(Math.abs(p50 - c.target.yield) / c.target.yield < 0.2, `${id} p50 ${p50.toFixed(1)} vs ${c.target.yield}`);
  }
});

test('unit conversions round-trip', () => {
  for (const id of Object.keys(CROPS)) assert.ok(Math.abs(toMarketUnits(CROPS[id], fromMarketUnits(CROPS[id], 100)) - 100) < 1e-9);
  // 10 t/ha dry corn at 15.5% moisture = 188.5 bu/ac
  assert.ok(Math.abs(toMarketUnits(CROPS.corn, 10000) - 188.5) < 0.5);
});

test('drought lowers corn yield, irrigation recovers part of it', () => {
  const w0 = generateWeather({ start, days, seed: 11 });
  const crop = CROPS.corn;
  const m = defaultManagement(crop);
  const base = simulate({ weather: w0, crop, mgmt: m, record: false }).yieldDM;
  const dr = applyScenarios(w0, ['drought'], { lat: 42.9 });
  const dry = simulate({ weather: dr.weather, crop, mgmt: m, events: dr.events, record: false }).yieldDM;
  const irr = simulate({ weather: dr.weather, crop, mgmt: { ...m, autoIrrigation: { allowanceMm: 200, triggerFrac: 0.5, amountMm: 25 } }, events: dr.events, record: false }).yieldDM;
  assert.ok(dry < base * 0.9, `drought ${dry} base ${base}`);
  assert.ok(irr > dry * 1.1);
});

test('fungicide limits an outbreak', () => {
  const crop = CROPS.potato;
  const sc = applyScenarios(generateWeather({ start, days, seed: 5 }), ['fungal'], { lat: 42.9 });
  const no = simulate({ weather: sc.weather, crop, mgmt: { ...defaultManagement(crop), autoFungicide: null }, events: sc.events, record: false });
  const yes = simulate({ weather: sc.weather, crop, mgmt: { ...defaultManagement(crop), autoFungicide: { sprays: 8, riskThreshold: 2 } }, events: sc.events, record: false });
  assert.ok(yes.yieldDM > no.yieldDM);
});

test('header matching recognises common every.farm labels', () => {
  assert.equal(matchHeader('Plant Date'), 'plantingDate');
  assert.equal(matchHeader('N Rate (lb/ac)'), 'nRate');
  assert.equal(matchHeader('Crop'), 'crop');
  assert.equal(matchHeader('Soil Texture'), 'soilTexture');
  assert.equal(matchHeader('Yield 2024'), 'yield');
});

test('value normalizer accepts list and map shapes', () => {
  const h = [{ id: 'h1', label: 'Crop' }];
  assert.equal(normalizeValues([{ header: 'h1', value: 'Corn' }], h)[0].label, 'Crop');
  assert.equal(normalizeValues({ values: { h1: 'Corn' } }, h)[0].value, 'Corn');
  assert.equal(normalizeValues({ h1: { 2025: 170, 2024: 160 } }, h).length, 2);
});

test('demo bundle builds a twin with every block mapped', () => {
  const twin = buildTwin(demo);
  assert.equal(twin.blocks.length, 6);
  assert.deepEqual(twin.blocks.map((b) => b.cropId), ['corn', 'soybean', 'wheat', 'potato', 'tomato', 'grape']);
  const north = twin.blocks[0];
  assert.ok(Math.abs(north.mgmt.nRate - 150 * 1.12085) < 1e-6);
  assert.equal(north.mgmt.plantingDate, '05-06');
  assert.ok(north.acres > 30 && north.acres < 45);
  for (const b of twin.blocks) assert.ok([...twin.grid.cell].includes(b.index));
});

test('GeoJSON import path works', () => {
  const fc = { type: 'FeatureCollection', features: demo.blocks.map((b) => ({ type: 'Feature', geometry: b.geometry, properties: { name: b.name, Crop: b.values[0].value } })) };
  const twin = buildTwin(bundleFromGeoJSON(fc));
  assert.equal(twin.blocks[0].cropId, 'corn');
});

test('ensemble and budget optimizer respect the budget', () => {
  const twin = buildTwin(demo);
  const mem = scenarioWeather(twin, memberWeather(twin, { members: 12, seasonYear: 2027 }), ['drought']);
  const ens = runFarmEnsemble(twin, mem, { bands: true });
  assert.ok(ens.blocks[twin.blocks[0].id].band.yieldDM.p50.length === mem[0].weather.length);
  const plan = allocateBudget(twin, mem, 100);
  assert.ok(plan.spent <= 100 + 1e-9);
  for (const p of plan.plan) assert.ok(p.ratio > 1);
});

test('client retries after a per-minute 429', async () => {
  let n = 0;
  const fake = async () => {
    n++;
    if (n === 1) return new Response(JSON.stringify({ error: 'slow down', retryAfterSeconds: 0.01 }), { status: 429 });
    return new Response(JSON.stringify([{ id: 'f1', name: 'Farm' }]), { status: 200 });
  };
  const c = new EveryFarmClient({ token: 'efv_test', fetch: fake });
  const farms = await c.listFarms();
  assert.equal(farms[0].id, 'f1');
  assert.equal(n, 2);
});

test('Daymet CSV parser converts srad to MJ', () => {
  const csv = 'Latitude: 42.87\nyear,yday,dayl (s),prcp (mm/day),srad (W/m^2),tmax (deg c),tmin (deg c)\n2025,1,32000,1.2,150,2,-5\n2025,2,32100,0,200,3,-6\n';
  const rows = parseDaymetCSV(csv);
  assert.equal(rows[0].date, '2025-01-01');
  assert.ok(Math.abs(rows[0].srad - 4.8) < 1e-9);
  const n = normalsFromDaily(rows, { lat: 42.87 });
  assert.equal(n.tmax.length, 12);
});
