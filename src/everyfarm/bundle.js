// Farm bundle: the one JSON contract between every.farm and the simulator.
//
// A bundle is a snapshot of everything digi.farm needs from a farm, fetched once through
// the API (or exported with `node tools/export-farm.mjs`). Snapshots make runs
// reproducible, work offline, and are what ML training sets are keyed on.
//
// Schema "digifarm.bundle/v1" is documented in docs/DATA_SCHEMA.md.

import { asArray } from './client.js';

export const BUNDLE_SCHEMA = 'digifarm.bundle/v1';

/**
 * Pull a farm into a bundle.
 * @param client  EveryFarmClient
 * @param farmId  every.farm farm id
 * @param opts.ndviDatasetId     optional dataset (points or polygons) with an NDVI property
 * @param opts.collectorIds      optional collectors whose datapoints are field observations
 * @param opts.daymet            optional Daymet daily rows (see tools/export-farm.mjs)
 */
export async function fetchFarmBundle(client, farmId, opts = {}) {
  const log = opts.onLog || (() => {});
  log('Reading farm');
  const farm = await client.getFarm(farmId);
  log('Reading block headers');
  const headersResp = await client.listBlockHeaders(farmId).catch(() => ({ blockHeaders: [] }));
  const blockHeaders = asArray(headersResp, ['blockHeaders']);
  log('Reading blocks');
  const blocksResp = await client.listBlocks(farmId, 500);
  const blockList = asArray(blocksResp, ['blocks', 'items']);

  // Geometry: prefer the block footprint; fall back to the farm's signed blocks GeoJSON.
  let blocksGeo = null;
  const needGeo = blockList.some((b) => !isGeometry(b.footprint) && !isGeometry(b.geometry));
  if (needGeo && farm.blocksGeoJsonURL) {
    try {
      const r = await client.fetch(farm.blocksGeoJsonURL);
      blocksGeo = await r.json();
    } catch (e) {
      log(`Could not read blocksGeoJsonURL: ${e.message}`);
    }
  }

  const blocks = [];
  for (const b of blockList) {
    let detail = b;
    try {
      detail = await client.getBlock(b.id, true);
    } catch (e) {
      log(`Block ${b.name}: ${e.message}`);
    }
    let values = [];
    try {
      values = normalizeValues(await client.getBlockValues(b.id), blockHeaders);
    } catch {
      values = normalizeValues(detail.headerValues || detail.values || [], blockHeaders);
    }
    if (!values.length && detail.properties) values = valuesFromProperties(detail.properties);
    const geometry = pickGeometry(detail, b, blocksGeo);
    blocks.push({
      id: b.id,
      name: b.name || detail.name || b.id,
      description: b.description || detail.description || '',
      area: b.area ?? detail.area ?? null, // m2
      geometry,
      properties: detail.properties || b.properties || {},
      values,
    });
  }

  const observations = [];
  for (const cid of opts.collectorIds || []) {
    log(`Reading datapoints for collector ${cid}`);
    const col = await client.get(`/v1/collectors/${cid}`).catch(() => ({}));
    const pts = await client.listAllDatapoints(cid);
    for (const p of pts) observations.push(normalizeDatapoint(p, cid, col.name));
  }

  let ndvi = [];
  if (opts.ndviDatasetId) {
    log('Reading NDVI dataset');
    const g = await client.getDatasetGeoJSON(opts.ndviDatasetId);
    ndvi = ndviFromGeoJSON(g.geojson || g, opts.ndviDate || null, opts.ndviProperty);
  }

  return {
    schema: BUNDLE_SCHEMA,
    source: 'every.farm',
    exportedAt: new Date().toISOString(),
    farm: { id: farm.id || farmId, name: farm.name, geolocation: normalizeLatLng(farm.geolocation) },
    blockHeaders: blockHeaders.map((h) => ({ id: h.id, label: h.label, type: h.type, unit: h.unit, timeDimension: h.timeDimension ?? null })),
    blocks,
    observations,
    ndvi,
    weather: opts.daymet ? { source: 'daymet', daily: opts.daymet } : null,
  };
}

function isGeometry(g) {
  return g && typeof g === 'object' && (g.type === 'Polygon' || g.type === 'MultiPolygon' || g.type === 'Feature');
}

function pickGeometry(detail, b, blocksGeo) {
  for (const g of [detail.footprint, b.footprint, detail.geometry, b.geometry]) {
    if (isGeometry(g)) return g.type === 'Feature' ? g.geometry : g;
  }
  if (blocksGeo && blocksGeo.features) {
    const f = blocksGeo.features.find(
      (f) => f.id === b.id || (f.properties && (f.properties.id === b.id || f.properties.blockId === b.id || f.properties.name === b.name)),
    );
    if (f) return f.geometry;
  }
  return null;
}

export function normalizeLatLng(g) {
  if (!g) return null;
  if (Array.isArray(g) && g.length >= 2) return { lat: g[1], lng: g[0] };
  if (g.type === 'Point') return { lat: g.coordinates[1], lng: g.coordinates[0] };
  const lat = g.lat ?? g.latitude ?? g._latitude;
  const lng = g.lng ?? g.lon ?? g.longitude ?? g._longitude;
  return lat != null && lng != null ? { lat: Number(lat), lng: Number(lng) } : null;
}

/** Accepts the several shapes header values can come back in and returns a flat list. */
export function normalizeValues(resp, headers = []) {
  const byId = new Map(headers.map((h) => [h.id, h]));
  const list = Array.isArray(resp) ? resp : asArray(resp, ['values', 'headerValues']);
  if (list.length) {
    return list
      .map((v) => {
        const hid = v.headerId || v.header || v.id;
        const h = byId.get(hid) || headers.find((x) => x.label === v.label || x.label === v.header);
        return { header: h ? h.id : hid, label: v.label || (h && h.label) || String(hid), unit: v.unit || (h && h.unit) || null, period: v.period ?? null, value: v.value };
      })
      .filter((v) => v.value !== undefined && v.value !== null && v.value !== '');
  }
  // object maps: {headerIdOrLabel: value} or {headerIdOrLabel: {period: value}}
  const obj = resp && !Array.isArray(resp) ? resp.values || resp.headerValues || resp : null;
  const out = [];
  if (obj && typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) {
      const h = byId.get(k) || headers.find((x) => x.label === k);
      const label = h ? h.label : k;
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        for (const [period, val] of Object.entries(v)) out.push({ header: h ? h.id : k, label, unit: h && h.unit, period, value: val });
      } else if (v !== null && v !== undefined && v !== '') out.push({ header: h ? h.id : k, label, unit: h && h.unit, period: null, value: v });
    }
  }
  return out;
}

export function valuesFromProperties(props) {
  return Object.entries(props || {})
    .filter(([, v]) => v !== null && v !== undefined && typeof v !== 'object')
    .map(([k, v]) => ({ header: k, label: k, unit: null, period: null, value: v }));
}

export function normalizeDatapoint(p, collectorId, collectorName) {
  const fields = { ...(p.fields || p.properties || p.data || {}) };
  for (const [k, v] of Object.entries(p)) {
    if (!['id', 'lat', 'lng', 'accuracy', 'fields', 'properties', 'data', 'geometry'].includes(k) && typeof v !== 'object') fields[k] = v;
  }
  let lat = p.lat;
  let lng = p.lng;
  if ((lat == null || lng == null) && p.geometry && p.geometry.type === 'Point') [lng, lat] = p.geometry.coordinates;
  const date = String(p.date || p.timestamp || p.createdAt || p.created || fields.date || fields.Date || '').slice(0, 10) || null;
  return { id: p.id, collectorId, collectorName: collectorName || null, lat, lng, date, fields };
}

/** Extract NDVI values from a dataset FeatureCollection (points or polygons). */
export function ndviFromGeoJSON(fc, date, prop) {
  const feats = (fc && fc.features) || [];
  const key = prop || findKey(feats[0] && feats[0].properties, ['ndvi', 'NDVI', 'mean', 'value', 'temporal_mean']);
  if (!key) return [];
  return feats
    .map((f) => {
      const c = f.geometry && (f.geometry.type === 'Point' ? f.geometry.coordinates : centroidRough(f.geometry));
      const v = Number(f.properties[key]);
      const d = date || f.properties.date || f.properties.Date || null;
      return c && Number.isFinite(v) ? { lng: c[0], lat: c[1], value: v, date: d ? String(d).slice(0, 10) : null } : null;
    })
    .filter(Boolean);
}

function findKey(props, keys) {
  if (!props) return null;
  for (const k of keys) if (k in props) return k;
  const lower = Object.keys(props).find((k) => keys.some((x) => k.toLowerCase().includes(x.toLowerCase())));
  return lower || null;
}

function centroidRough(g) {
  const ring = g.type === 'Polygon' ? g.coordinates[0] : g.type === 'MultiPolygon' ? g.coordinates[0][0] : null;
  if (!ring) return null;
  let x = 0, y = 0;
  for (const [a, b] of ring) { x += a; y += b; }
  return [x / ring.length, y / ring.length];
}

/** Turn a plain GeoJSON FeatureCollection of fields (e.g. an every.farm export) into a bundle. */
export function bundleFromGeoJSON(fc, name = 'Imported farm') {
  const blocks = (fc.features || [])
    .filter((f) => f.geometry && (f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon'))
    .map((f, i) => ({
      id: String(f.id ?? f.properties?.id ?? `block-${i + 1}`),
      name: String(f.properties?.name ?? f.properties?.Name ?? `Block ${i + 1}`),
      description: '',
      area: null,
      geometry: f.geometry,
      properties: f.properties || {},
      values: valuesFromProperties(f.properties),
    }));
  return { schema: BUNDLE_SCHEMA, source: 'geojson', exportedAt: new Date().toISOString(), farm: { id: 'local', name, geolocation: null }, blockHeaders: [], blocks, observations: [], ndvi: [], weather: null };
}
