// End-to-end check of the every.farm path against a mock API shaped like the public docs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { EveryFarmClient } from '../src/everyfarm/client.js';
import { fetchFarmBundle } from '../src/everyfarm/bundle.js';
import { buildTwin } from '../src/everyfarm/mapping.js';
import { resultsBlockValues } from '../src/everyfarm/writeback.js';
import { memberWeather, scenarioWeather, runFarmEnsemble } from '../src/engine/ensemble.js';

const demo = JSON.parse(readFileSync(new URL('../examples/demo-farm.bundle.json', import.meta.url)));

function mockServer() {
  const seen = [];
  const srv = http.createServer((req, res) => {
    seen.push(`${req.method} ${req.url}`);
    if (req.headers.authorization !== 'Bearer efv_mock') {
      res.writeHead(401, { 'WWW-Authenticate': 'Bearer' });
      return res.end(JSON.stringify({ error: 'missing token' }));
    }
    const u = new URL(req.url, 'http://x');
    const send = (o) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (u.pathname === '/v1/farms') return send([{ id: 'f1', name: 'Mock Farm', role: 'Owner', geolocation: { lat: 42.86, lng: -76.99 } }]);
    if (u.pathname === '/v1/farms/f1') return send({ id: 'f1', name: 'Mock Farm', geolocation: { lat: 42.86, lng: -76.99 }, blockFields: [] });
    if (u.pathname === '/v1/farms/f1/block-headers') return send({ blockHeaders: demo.blockHeaders });
    if (u.pathname === '/v1/farms/f1/blocks') return send({ blocks: demo.blocks.map((b) => ({ id: b.id, name: b.name, description: '', area: null, footprint: b.geometry, properties: {} })) });
    const mb = u.pathname.match(/^\/v1\/blocks\/([^/]+)(\/values)?$/);
    if (mb) {
      const b = demo.blocks.find((x) => x.id === mb[1]);
      if (mb[2]) return send({ values: b.values.map((v) => ({ header: v.header, period: v.period, value: v.value })) });
      return send({ id: b.id, name: b.name, area: null, footprint: b.geometry });
    }
    res.writeHead(404);
    res.end(JSON.stringify({ error: 'not found' }));
  });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r({ srv, seen, url: `http://127.0.0.1:${srv.address().port}` })));
}

test('bundle export from a mock every.farm API builds the same twin as the demo', async () => {
  const { srv, url, seen } = await mockServer();
  try {
    const client = new EveryFarmClient({ baseUrl: url, token: 'efv_mock' });
    const bundle = await fetchFarmBundle(client, 'f1');
    assert.equal(bundle.blocks.length, 6);
    assert.ok(seen.some((s) => s.startsWith('GET /v1/blocks/blk_north40/values')));
    const twin = buildTwin(bundle);
    assert.deepEqual(twin.blocks.map((b) => b.cropId), ['corn', 'soybean', 'wheat', 'potato', 'tomato', 'grape']);
    assert.equal(twin.blocks[0].mgmt.plantingDate, '05-06');
    const mem = scenarioWeather(twin, memberWeather(twin, { members: 4, seasonYear: 2027 }), []);
    const ens = runFarmEnsemble(twin, mem, { bands: false });
    const rows = resultsBlockValues(twin, ens, { seasonYear: 2027 });
    assert.equal(rows.length, 18);
    assert.ok(rows.every((r) => r.period === '2027'));
  } finally {
    srv.close();
  }
});

test('401 surfaces as an error with status', async () => {
  const { srv, url } = await mockServer();
  try {
    const client = new EveryFarmClient({ baseUrl: url, token: 'efv_wrong' });
    await assert.rejects(client.listFarms(), (e) => e.status === 401);
  } finally {
    srv.close();
  }
});
