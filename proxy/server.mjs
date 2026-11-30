#!/usr/bin/env node
// Local proxy for running the web app against the live every.farm API.
//
// Browsers may refuse cross-site calls to api.every.farm. This tiny server (no
// dependencies) serves the app and forwards /v1/* to the API, adding your token from the
// environment so it never sits in the browser.
//
//   EVERYFARM_TOKEN=efv_... node proxy/server.mjs   (or set it in .env)
//   open http://localhost:8787  and use http://localhost:8787 as the API base URL
//
// Binds to 127.0.0.1 only.

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { loadEnv } from '../tools/env.mjs';

loadEnv();

const PORT = Number(process.env.PORT || 8787);
const UPSTREAM = process.env.EVERYFARM_BASE_URL || 'https://api.every.farm';
const TOKEN = process.env.EVERYFARM_TOKEN || '';
const APP = new URL('../index.html', import.meta.url);

const server = http.createServer(async (req, res) => {
  try {
    if (req.url === '/' || req.url === '/index.html') {
      const html = await readFile(APP).catch(() => null);
      if (!html) {
        res.writeHead(500, { 'content-type': 'text/plain' });
        return res.end('Run `npm run build` first.');
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(html);
    }
    if (!req.url.startsWith('/v1/') && !req.url.startsWith('/dataset/')) {
      res.writeHead(404);
      return res.end();
    }
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const headers = { accept: 'application/json' };
    if (req.headers['content-type']) headers['content-type'] = req.headers['content-type'];
    const auth = req.headers.authorization || (TOKEN ? `Bearer ${TOKEN}` : '');
    if (auth) headers.authorization = auth;
    const up = await fetch(UPSTREAM + req.url, {
      method: req.method,
      headers,
      body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks),
      redirect: 'follow',
    });
    const body = Buffer.from(await up.arrayBuffer());
    res.writeHead(up.status, { 'content-type': up.headers.get('content-type') || 'application/json' });
    res.end(body);
  } catch (e) {
    res.writeHead(502, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: `proxy: ${e.message}` }));
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`digi.farm on http://localhost:${PORT}  (API -> ${UPSTREAM}${TOKEN ? ', token from env' : ', token from browser'})`);
});
