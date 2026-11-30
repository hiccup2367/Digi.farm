// Bundle -> digital twin.
//
// every.farm lets each farm define its own block headers ("Crop", "Variety", "Plant Date",
// "N Rate (lb/ac)", ...). HEADER_MAP lists the labels digi.farm recognises for each model
// input. Matching ignores case and punctuation, then falls back to "label contains alias".
// Override or extend it per farm with `config.headerMap` (see examples/digifarm.config.json).

import { CROPS, cropWithOverrides, resolveCropId, defaultManagement } from '../engine/crops.js';
import { DEFAULT_SOIL } from '../engine/model.js';
import { GENEVA_NY, normalsFromDaily } from '../engine/weather.js';
import { polygonsOf, areaM2, centroidOf, rasterizeBlocks, idw, valueNoise, pointInPolygons } from '../engine/geo.js';
import { hashString } from '../engine/rng.js';

export const HEADER_MAP = {
  crop: ['crop', 'crop type', 'commodity', 'cultivar', 'variety', 'planted crop'],
  plantingDate: ['planting date', 'plant date', 'sowing date', 'seeding date', 'date planted'],
  nRate: ['n rate', 'nitrogen rate', 'nitrogen', 'n applied', 'total n'],
  awc: ['awc', 'available water capacity', 'available water', 'water holding capacity'],
  soilTexture: ['soil texture', 'texture', 'soil type', 'soil'],
  hydGroup: ['hydrologic group', 'hydrologic soil group', 'hsg'],
  irrigated: ['irrigated', 'irrigation', 'has irrigation'],
  yield: ['yield', 'historical yield', 'yield history', 'harvest yield'],
  rootDepth: ['root depth', 'rooting depth', 'soil depth', 'root zone depth'],
  sprays: ['fungicide sprays', 'spray count', 'sprays'],
  tsum: ['tsum', 'gdd to maturity', 'relative maturity gdd'],
};

// Typical plant-available water (volumetric) by USDA texture class (Rawls et al. style averages).
export const TEXTURE_AWC = {
  sand: 0.06, 'loamy sand': 0.08, 'sandy loam': 0.12, loam: 0.17, 'silt loam': 0.2, silt: 0.2,
  'sandy clay loam': 0.14, 'clay loam': 0.16, 'silty clay loam': 0.18, 'sandy clay': 0.12, 'silty clay': 0.15, clay: 0.14,
  gravel: 0.05, 'gravelly loam': 0.11, 'channery silt loam': 0.15,
};

// TR-55 curve numbers, row crops, straight row with residue, good condition.
export const HSG_CN = { A: 64, B: 75, C: 82, D: 85 };

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export function matchHeader(label, map = HEADER_MAP) {
  const n = norm(label).replace(/\b(lb ac|lbs ac|kg ha|in|mm|pct|percent)\b/g, '').trim();
  for (const [key, aliases] of Object.entries(map)) if (aliases.some((a) => norm(a) === n)) return key;
  for (const [key, aliases] of Object.entries(map)) if (aliases.some((a) => n.includes(norm(a)) && norm(a).length >= 3)) return key;
  return null;
}

function pickValue(values, key, map, { latest = true, all = false } = {}) {
  const hits = values.filter((v) => matchHeader(v.label, map) === key);
  if (!hits.length) return all ? [] : null;
  if (all) return hits;
  if (!latest) return hits[0];
  return hits.sort((a, b) => String(b.period || '').localeCompare(String(a.period || '')))[0];
}

function toMD(v) {
  if (!v) return null;
  const s = String(v);
  const m = s.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[2]}-${m[3]}`;
  const us = s.match(/^(\d{1,2})\/(\d{1,2})/);
  if (us) return `${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}`;
  if (/^\d{2}-\d{2}$/.test(s)) return s;
  return null;
}

function truthy(v) {
  if (typeof v === 'boolean') return v;
  return /^(y|yes|true|1|drip|pivot|sprinkler|irrigated)/i.test(String(v));
}

function nToKgHa(value, unit, label) {
  const x = Number(value);
  if (!Number.isFinite(x)) return null;
  const u = norm(`${unit || ''} ${label || ''}`);
  if (u.includes('kg')) return x;
  return x * 1.12085; // lb/ac -> kg/ha (US default when unit is unstated)
}

/**
 * Build a twin from a bundle.
 * @param bundle  digifarm.bundle/v1
 * @param config  {headerMap, defaultCrop, gridCols, gridRows, seasonYear}
 */
export function buildTwin(bundle, config = {}) {
  const map = { ...HEADER_MAP, ...(config.headerMap || {}) };
  const notes = [];
  const rawBlocks = (bundle.blocks || []).filter((b) => b.geometry);
  if (!rawBlocks.length) throw new Error('This farm has no blocks with geometry. Draw blocks in every.farm first.');

  const blocks = rawBlocks.map((b, i) => {
    const polys = polygonsOf(b.geometry);
    const areaHa = (b.area && Number(b.area) > 0 ? Number(b.area) : areaM2(polys)) / 10000;
    const vals = b.values || [];
    const used = {};

    const cropV = pickValue(vals, 'crop', map);
    let cropId = cropV ? resolveCropId(cropV.value) : null;
    if (!cropId) cropId = resolveCropId(b.name) || resolveCropId(b.description);
    if (!cropId) {
      cropId = config.defaultCrop || 'corn';
      notes.push(`${b.name}: no recognisable crop header, using ${CROPS[cropId].name}`);
    } else used.crop = cropV ? `${cropV.label} = ${cropV.value}` : 'block name';

    const overrides = {};
    const tsumV = pickValue(vals, 'tsum', map);
    if (tsumV && Number.isFinite(Number(tsumV.value))) {
      overrides.Tsum = Number(tsumV.value);
      used.tsum = `${tsumV.label} = ${tsumV.value}`;
    }
    const crop = cropWithOverrides(cropId, overrides);
    const mgmt = defaultManagement(crop);

    const pd = pickValue(vals, 'plantingDate', map);
    if (pd && toMD(pd.value)) {
      mgmt.plantingDate = toMD(pd.value);
      used.plantingDate = `${pd.label} = ${toMD(pd.value)}`;
    }
    const nr = pickValue(vals, 'nRate', map);
    if (nr) {
      const kg = nToKgHa(nr.value, nr.unit, nr.label);
      if (kg != null) {
        mgmt.nRate = kg;
        used.nRate = `${nr.label} = ${nr.value}${nr.unit ? ' ' + nr.unit : ''}`;
      }
    }
    const sp = pickValue(vals, 'sprays', map);
    if (sp && Number.isFinite(Number(sp.value))) {
      mgmt.autoFungicide = Number(sp.value) > 0 ? { sprays: Number(sp.value), riskThreshold: 3 } : null;
      used.sprays = `${sp.label} = ${sp.value}`;
    }
    const ir = pickValue(vals, 'irrigated', map);
    let irrigable = crop.defaultIrrigationMm ? true : null;
    if (ir) {
      irrigable = truthy(ir.value);
      used.irrigated = `${ir.label} = ${ir.value}`;
      if (irrigable && !mgmt.autoIrrigation) mgmt.autoIrrigation = { allowanceMm: 150, triggerFrac: 0.5, amountMm: 25 };
      if (!irrigable) mgmt.autoIrrigation = null;
    }

    const soil = { ...DEFAULT_SOIL };
    const awcV = pickValue(vals, 'awc', map);
    const texV = pickValue(vals, 'soilTexture', map);
    if (awcV && Number.isFinite(Number(awcV.value))) {
      let a = Number(awcV.value);
      const unit = norm(`${awcV.unit || ''} ${awcV.label}`);
      if (unit.includes('in')) a = a / 12; // in/ft -> fraction
      else if (a > 1) a = a / 100; // percent
      soil.awc = Math.min(0.3, Math.max(0.03, a));
      used.awc = `${awcV.label} = ${awcV.value}`;
    } else if (texV) {
      const key = Object.keys(TEXTURE_AWC).sort((a, b) => b.length - a.length).find((k) => norm(texV.value).includes(k));
      if (key) {
        soil.awc = TEXTURE_AWC[key];
        used.soilTexture = `${texV.label} = ${texV.value}`;
      }
    }
    const hsg = pickValue(vals, 'hydGroup', map);
    if (hsg && HSG_CN[String(hsg.value).trim().toUpperCase()[0]]) {
      soil.cn = HSG_CN[String(hsg.value).trim().toUpperCase()[0]];
      used.hydGroup = `${hsg.label} = ${hsg.value}`;
    }
    const rd = pickValue(vals, 'rootDepth', map);
    if (rd && Number.isFinite(Number(rd.value))) {
      let mm = Number(rd.value);
      const unit = norm(`${rd.unit || ''} ${rd.label}`);
      if (unit.includes('in')) mm *= 25.4;
      else if (unit.includes('cm')) mm *= 10;
      else if (mm < 5) mm *= 1000; // metres
      soil.rootDepth = Math.min(2000, Math.max(200, mm));
      used.rootDepth = `${rd.label} = ${rd.value}`;
    }
    const yh = pickValue(vals, 'yield', map, { all: true });
    const yields = yh.map((v) => Number(v.value)).filter((v) => Number.isFinite(v) && v > 0);
    const yieldHistory = yields.length ? { mean: yields.reduce((a, c) => a + c, 0) / yields.length, n: yields.length, label: yh[0].label } : null;

    return {
      index: i,
      id: String(b.id),
      name: b.name,
      polys,
      geometry: b.geometry,
      areaHa,
      acres: areaHa / 0.404686,
      cropId,
      crop,
      soil,
      mgmt,
      irrigable: irrigable === null ? false : irrigable,
      yieldHistory,
      used,
      assim: [],
      seed: hashString(String(b.id)),
    };
  });

  // farm location
  const geo = bundle.farm && bundle.farm.geolocation;
  const [clng, clat] = centroidOf(blocks.flatMap((b) => b.polys));
  const lat = geo && geo.lat != null ? geo.lat : clat;
  const lon = geo && geo.lng != null ? geo.lng : clng;

  // climate
  let normals;
  let observedDaily = null;
  if (bundle.weather && bundle.weather.daily && bundle.weather.daily.length > 300) {
    observedDaily = bundle.weather.daily;
    normals = normalsFromDaily(observedDaily, { name: `${bundle.weather.source || 'observed'} normals`, lat, lon, elev: bundle.weather.elev || 0 });
  } else {
    normals = { ...GENEVA_NY, lat };
    const dist = Math.hypot(lat - GENEVA_NY.lat, (lon - GENEVA_NY.lon) * Math.cos((lat * Math.PI) / 180)) * 111;
    if (dist > 150) notes.push(`Farm is ${Math.round(dist)} km from Geneva, NY but no Daymet weather is in the bundle: climate is approximate. Export with --daymet.`);
  }

  // observations: assign to blocks by id or location
  const findBlock = (o) => {
    if (o.blockId) return blocks.find((b) => b.id === String(o.blockId));
    if (o.lat != null && o.lng != null) return blocks.find((b) => pointInPolygons(o.lng, o.lat, b.polys));
    return null;
  };
  for (const o of bundle.observations || []) {
    const b = findBlock(o);
    if (!b || !o.date) continue;
    for (const [k, v] of Object.entries(o.fields || {})) {
      const variable = observationVariable(k);
      const x = Number(v);
      if (!variable || !Number.isFinite(x)) continue;
      const value = (variable === 'soil_water_frac' || variable === 'disease_severity') && x > 1 ? x / 100 : x;
      b.assim.push({ date: o.date, variable, value, source: o.collectorName || 'collector' });
    }
  }
  const ndviPts = [];
  for (const n of bundle.ndvi || []) {
    if (n.date) {
      const b = findBlock(n);
      if (b) b.assim.push({ date: n.date, variable: 'ndvi', value: n.value, source: 'ndvi', gain: 0.3 });
    }
    if (n.lat != null) ndviPts.push({ x: n.lng, y: n.lat, v: n.value });
  }
  // average multiple NDVI points per block and date into one observation
  for (const b of blocks) b.assim = collapseAssim(b.assim);

  // spatial grid and within-block soil classes
  const grid = rasterizeBlocks(blocks, config.gridCols || 34, config.gridRows || 20);
  const kx = Math.cos((lat * Math.PI) / 180);
  const cellMult = new Float32Array(grid.cell.length).fill(1);
  for (let k = 0; k < grid.cell.length; k++) {
    const bi = grid.cell[k];
    if (bi < 0) continue;
    const c = k % grid.cols;
    const r = Math.floor(k / grid.cols);
    if (ndviPts.length >= 5) {
      const [x, y] = grid.toLngLat(c, r);
      cellMult[k] = idw(ndviPts, x, y, 2, kx);
    } else {
      cellMult[k] = 1 + 0.18 * valueNoise(c / 4.5, r / 4.5, blocks[bi].seed & 0xffff);
    }
  }
  if (ndviPts.length >= 5) {
    // NDVI proxy: rescale each block's NDVI field to an AWC multiplier in [0.8, 1.2]
    for (const b of blocks) {
      const ks = [];
      for (let k = 0; k < grid.cell.length; k++) if (grid.cell[k] === b.index) ks.push(k);
      const v = ks.map((k) => cellMult[k]);
      const lo = Math.min(...v), hi = Math.max(...v);
      for (const k of ks) cellMult[k] = hi > lo ? 0.8 + (0.4 * (cellMult[k] - lo)) / (hi - lo) : 1;
    }
    notes.push('Within-block soil variation taken from NDVI (higher vigor treated as higher water holding).');
  }
  const CLASSES = 5;
  const cellClass = new Int8Array(grid.cell.length).fill(-1);
  for (const b of blocks) {
    b.classes = [];
    for (let q = 0; q < CLASSES; q++) b.classes.push({ mult: 0.8 + (0.4 * (q + 0.5)) / CLASSES, count: 0 });
  }
  for (let k = 0; k < grid.cell.length; k++) {
    const bi = grid.cell[k];
    if (bi < 0) continue;
    const q = Math.max(0, Math.min(CLASSES - 1, Math.floor(((cellMult[k] - 0.8) / 0.4) * CLASSES)));
    cellClass[k] = q;
    blocks[bi].classes[q].count++;
  }

  return {
    farm: { id: bundle.farm?.id || 'local', name: bundle.farm?.name || 'Farm', lat, lon, elev: bundle.weather?.elev || 0, source: bundle.source || 'unknown' },
    normals,
    observedDaily,
    blocks,
    grid: { ...grid, cellMult, cellClass },
    notes,
    bundle,
  };
}

function observationVariable(key) {
  const k = norm(key);
  if (/ndvi/.test(k)) return 'ndvi';
  if (/soil moist|vwc|soil water/.test(k)) return 'soil_water_frac';
  if (/severity|disease|infection/.test(k)) return 'disease_severity';
  if (/nitrate|no3/.test(k)) return 'soil_nitrate';
  return null;
}

function collapseAssim(list) {
  const m = new Map();
  for (const o of list) {
    const key = `${o.date}|${o.variable}`;
    if (!m.has(key)) m.set(key, { ...o, n: 0, sum: 0 });
    const e = m.get(key);
    e.sum += o.value;
    e.n++;
  }
  return [...m.values()].map((e) => ({ date: e.date, variable: e.variable, value: e.sum / e.n, source: e.source, gain: e.gain, n: e.n }));
}
