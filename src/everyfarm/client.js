// every.farm Developer API client (https://every.farm/docs/developer-api/).
//
//   Base URL     https://api.every.farm
//   Auth         Authorization: Bearer efv_...   (create in app.every.farm > account menu > API Tokens)
//   Discovery    GET /v1 (manifest), GET /v1/openapi.json, GET /v1/docs?q=
//   Rate limits  60 req/min per token, 10,000 req/day. 429 bodies carry retryAfterSeconds
//                (per-minute) or resetsAt (daily). This client waits and retries on the
//                per-minute limit and stops on the daily one.
//
// Works in Node 18+ and browsers. Browsers may block cross-origin calls; in that case point
// `baseUrl` at the bundled proxy (proxy/server.mjs), which also keeps the token server-side.

export class EveryFarmError extends Error {
  constructor(status, body, url) {
    super(`every.farm ${status} on ${url}: ${body && body.error ? body.error : JSON.stringify(body)}`);
    this.status = status;
    this.body = body;
    this.url = url;
  }
}

export class EveryFarmClient {
  /**
   * @param {object} o
   * @param {string} o.token     efv_... token (omit when calling through the proxy)
   * @param {string} o.baseUrl   default https://api.every.farm
   * @param {Function} o.fetch   custom fetch (tests, Node < 18)
   * @param {number} o.maxRetries retries on 429 per-minute limits and 5xx
   * @param {Function} o.onLog   progress callback (message) => void
   */
  constructor({ token = null, baseUrl = 'https://api.every.farm', fetch: f = null, maxRetries = 3, onLog = null } = {}) {
    this.token = token;
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.fetch = f || globalThis.fetch.bind(globalThis);
    this.maxRetries = maxRetries;
    this.onLog = onLog || (() => {});
  }

  async request(method, path, { query, body, raw = false } = {}) {
    const url = new URL(this.baseUrl + path);
    if (query) for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    const headers = { Accept: 'application/json' };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    for (let attempt = 0; ; attempt++) {
      const res = await this.fetch(url.toString(), { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
      if (raw && res.ok) return res;
      const text = await res.text();
      let json = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = { error: text };
      }
      if (res.ok) return json;
      if (res.status === 429 && json && json.retryAfterSeconds && attempt < this.maxRetries) {
        this.onLog(`Rate limited, waiting ${json.retryAfterSeconds}s`);
        await sleep(json.retryAfterSeconds * 1000);
        continue;
      }
      if (res.status >= 500 && attempt < this.maxRetries) {
        await sleep(1000 * 2 ** attempt);
        continue;
      }
      throw new EveryFarmError(res.status, json, url.toString());
    }
  }

  get(path, query) {
    return this.request('GET', path, { query });
  }
  post(path, body) {
    return this.request('POST', path, { body });
  }
  put(path, body) {
    return this.request('PUT', path, { body });
  }

  // ---- discovery ------------------------------------------------------------
  manifest() { return this.get('/v1'); }
  openapi() { return this.get('/v1/openapi.json'); }
  usage() { return this.get('/v1/usage'); }

  // ---- farms and blocks -----------------------------------------------------
  listFarms() { return this.get('/v1/farms'); }
  getFarm(farmId) { return this.get(`/v1/farms/${farmId}`); }
  listBlocks(farmId, limit = 100) { return this.get(`/v1/farms/${farmId}/blocks`, { limit }); }
  getBlock(blockId, includeValues = true) {
    return this.get(`/v1/blocks/${blockId}`, includeValues ? { include: 'headerValues' } : undefined);
  }
  listBlockHeaders(farmId) { return this.get(`/v1/farms/${farmId}/block-headers`); }
  getBlockValues(blockId, period) { return this.get(`/v1/blocks/${blockId}/values`, period ? { period } : undefined); }

  // ---- datasets ---------------------------------------------------------------
  listDatasets(farmId, { limit = 50, folder, order = 'updatedOn', direction = 'desc' } = {}) {
    return this.get(`/v1/farms/${farmId}/datasets`, { limit, folder, order, direction });
  }
  getDataset(datasetId) { return this.get(`/v1/datasets/${datasetId}`); }
  getDatasetGeoJSON(datasetId) { return this.get(`/v1/datasets/${datasetId}/geojson`); }

  // ---- collectors (field observations) ---------------------------------------
  listCollectors(farmId) { return this.get(`/v1/farms/${farmId}/collectors`); }
  async listAllDatapoints(collectorId, { max = 2000 } = {}) {
    const out = [];
    let startAfter;
    while (out.length < max) {
      const page = await this.get(`/v1/collectors/${collectorId}/datapoints`, { limit: 200, start_after: startAfter, resolve_images: false });
      const items = asArray(page, ['datapoints', 'dataPoints', 'items', 'data']);
      if (!items.length) break;
      out.push(...items);
      const last = items[items.length - 1];
      startAfter = last.id || last.datapointId;
      if (items.length < 200 || !startAfter) break;
    }
    return out;
  }

  // ---- satellite ----------------------------------------------------------------
  satelliteIndices() { return this.get('/v1/satellite/indices'); }
  satelliteScenes({ farmId, blockId, start, end, collections, cloudCoverMax, limit = 25 }) {
    return this.get('/v1/satellite/scenes', {
      farm_id: farmId, block_id: blockId, start, end,
      collections: Array.isArray(collections) ? collections.join(',') : collections,
      cloud_cover_max: cloudCoverMax, limit,
    });
  }
  /** Start a satellite analysis. `inputs` follows the schema in /v1/openapi.json. */
  startSatelliteAnalysis({ recipe, farmId, blockId, inputs, cellSize = 10, folderId, datasetName, datasetDescription }) {
    return this.post('/v1/satellite/analyses', {
      recipe, farm_id: farmId, block_id: blockId, inputs, cell_size: cellSize,
      folder_id: folderId, dataset_name: datasetName, dataset_description: datasetDescription,
    });
  }
  satelliteAnalysis(jobId) { return this.get(`/v1/satellite/analyses/${jobId}`); }
  async waitForAnalysis(jobId, { intervalMs = 5000, timeoutMs = 10 * 60 * 1000 } = {}) {
    const t0 = Date.now();
    for (;;) {
      const j = await this.satelliteAnalysis(jobId);
      this.onLog(`Analysis ${jobId}: ${j.status} ${j.stage || ''} ${j.percent ?? ''}%`);
      if (j.status === 'complete' || j.status === 'completed') return j;
      if (j.status === 'failed') throw new Error(`Analysis failed${j.retryable ? ' (retryable)' : ''}`);
      if (Date.now() - t0 > timeoutMs) throw new Error('Analysis timed out');
      await sleep(intervalMs);
    }
  }

  // ---- write-back (needs a token with the write scope) ---------------------------
  createDataset(farmId, { name, geojson, description, folderId = 'root', vizSettings }) {
    return this.post(`/v1/farms/${farmId}/datasets`, { name, geojson, description, folderId, vizSettings });
  }
  replaceDatasetGeoJSON(datasetId, geojson) { return this.put(`/v1/datasets/${datasetId}/geojson`, geojson); }
  bulkUpsertBlockValues(farmId, { values, blockKey = 'id', createMissingHeaders = true }) {
    return this.post(`/v1/farms/${farmId}/block-values:bulkUpsert`, { blockKey, createMissingHeaders, values });
  }
  createFolder(farmId, { name, description, parentFolderId }) {
    return this.post(`/v1/farms/${farmId}/folders`, { name, description, parentFolderId });
  }
}

export function asArray(x, keys = []) {
  if (Array.isArray(x)) return x;
  if (!x || typeof x !== 'object') return [];
  for (const k of keys) if (Array.isArray(x[k])) return x[k];
  const firstArr = Object.values(x).find(Array.isArray);
  return firstArr || [];
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
