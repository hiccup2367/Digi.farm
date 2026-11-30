// digi.farm web app: wires the twin, the engine, the pixel world and the panels together.

import demoBundle from '../../examples/demo-farm.bundle.json';
import { buildTwin, HEADER_MAP } from '../everyfarm/mapping.js';
import { EveryFarmClient } from '../everyfarm/client.js';
import { fetchFarmBundle, bundleFromGeoJSON, BUNDLE_SCHEMA } from '../everyfarm/bundle.js';
import { writeBack, resultsGeoJSON } from '../everyfarm/writeback.js';
import { memberWeather, scenarioWeather, runFarmEnsemble, calibrateToHistory } from '../engine/ensemble.js';
import { SCENARIOS } from '../engine/scenarios.js';
import { simulate } from '../engine/model.js';
import { allocateBudget, INTERVENTIONS } from '../engine/optimizer.js';
import { DEFAULT_COSTS, PRICE_SOURCE } from '../engine/economics.js';
import { toMarketUnits, CROPS } from '../engine/crops.js';
import { parseDaymetCSV } from '../engine/weather.js';
import { trainingRows, toCSV, toJSONL } from '../engine/export.js';
import { prettyDate, daysBetween } from '../engine/dates.js';
import { World } from '../render/world.js';
import { BandChart } from '../render/charts.js';
import { cropSprite } from '../render/sprites.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const money = (v) => `${v < 0 ? '-' : ''}$${Math.abs(Math.round(v)).toLocaleString('en-US')}`;
const pct = (v, d = 0) => `${(v * 100).toFixed(d)}%`;
const f1 = (v) => (Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1));
const cToF = (c) => (c * 9) / 5 + 32;

const ICON = { sun: '☀', drought: '♨', heat: '☀', fungus: '⚘', rain: '☂', frost: '❄', hail: '☁', globe: '♁' };

const S = {
  bundle: null,
  twin: null,
  client: null,
  canWrite: false,
  seasonYear: 2027,
  scenarios: [],
  intensity: 1,
  members: 40,
  weatherMode: 'generator',
  base: null,
  baseKey: '',
  baselineEns: null,
  scen: null,
  ens: null,
  member: 0,
  day: 0,
  dayF: 0,
  playing: false,
  speed: 8,
  selected: 0,
  costs: { ...DEFAULT_COSTS },
  budget: 100,
  allow: Object.keys(INTERVENTIONS),
  calLog: null,
  calibrated: false,
  plan: null,
  activeTab: 'farm',
};

let world;
let charts = [];

// ------------------------------------------------------------------------------------
export function start() {
  drawLogo();
  world = new World($('#world'), { onHover: showTileTip, onClick: (bi) => selectBlock(bi, true) });
  $$('.tab').forEach((t) => t.addEventListener('click', () => showTab(t.dataset.tab)));
  $('#play').addEventListener('click', togglePlay);
  $('#dayRange').addEventListener('input', (e) => setDay(Number(e.target.value)));
  $('#speed').addEventListener('change', (e) => (S.speed = Number(e.target.value)));
  $('#member').addEventListener('change', (e) => {
    S.member = Number(e.target.value);
    buildRealization();
    renderBlockTab();
  });
  window.addEventListener('resize', () => {
    world.resize();
    charts.forEach((c) => c.draw());
  });
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) {
      e.preventDefault();
      togglePlay();
    }
  });
  $('#foot').innerHTML = `Crop growth: SIMPLE (Zhao et al. 2019) with digi.farm water, nitrogen and disease extensions. Prices: ${esc(PRICE_SOURCE)}. Demo farm is fictional.`;
  loadBundle(demoBundle);
  requestAnimationFrame(loop);
}

function drawLogo() {
  const c = $('#logo').getContext('2d');
  const spr = cropSprite({ crop: 'corn', phase: 1, stage: 0.62, cover: 0.9, stress: 0, sev: 0, loss: 0, frame: 0, variant: 1 });
  c.fillStyle = '#8a5c34';
  c.fillRect(0, 12, 16, 4);
  c.drawImage(spr, 0, 0);
}

// ------------------------------------------------------------------------------------
function loadBundle(bundle, { keepTab = false } = {}) {
  try {
    S.bundle = bundle;
    S.twin = buildTwin(bundle);
  } catch (e) {
    renderFarmTab(`Could not build a twin from that data: ${e.message}`);
    return;
  }
  S.base = null;
  S.baseKey = '';
  S.baselineEns = null;
  S.calibrated = false;
  S.plan = null;
  S.selected = 0;
  S.weatherMode = S.twin.observedDaily ? S.weatherMode : 'generator';
  world.setTwin(S.twin);
  world.select(0);
  const t = S.twin;
  const acres = t.blocks.reduce((s, b) => s + b.acres, 0);
  $('#farmBadge').innerHTML = `<b>${esc(t.farm.name)}</b><span class="pill">${esc(t.farm.source)}</span><br>${t.blocks.length} blocks &middot; ${acres.toFixed(0)} ac &middot; ${t.farm.lat.toFixed(3)}, ${t.farm.lon.toFixed(3)}`;
  if (!keepTab) showTab('farm');
  run({ resetDay: true });
}

function setBusy(on) {
  $('#busy').hidden = !on;
}

let runTimer = null;
function scheduleRun(opts) {
  clearTimeout(runTimer);
  runTimer = setTimeout(() => run(opts), 250);
}

function run({ resetDay = false } = {}) {
  setBusy(true);
  setTimeout(() => {
    try {
      const t = S.twin;
      const key = `${S.members}|${S.seasonYear}|${S.weatherMode}`;
      if (key !== S.baseKey || !S.base) {
        S.base = memberWeather(t, { members: S.members, seasonYear: S.seasonYear, weatherMode: S.weatherMode });
        S.baseKey = key;
        S.baselineEns = null;
      }
      if (!S.calibrated) {
        S.calLog = calibrateToHistory(t, scenarioWeather(t, S.base.slice(0, 20), ['baseline']));
        S.calibrated = true;
      }
      if (!S.baselineEns) S.baselineEns = runFarmEnsemble(t, scenarioWeather(t, S.base, ['baseline']), { costs: S.costs });
      S.scen = scenarioWeather(t, S.base, S.scenarios, S.intensity);
      S.ens = S.scenarios.length ? runFarmEnsemble(t, S.scen, { costs: S.costs }) : S.baselineEns;
      if (S.member >= S.scen.length) S.member = 0;
      const sel = $('#member');
      sel.innerHTML = S.scen.map((m, i) => `<option value="${i}">${esc(m.label)}</option>`).join('');
      sel.value = String(S.member);
      buildRealization();
      const n = S.scen[0].weather.length;
      $('#dayRange').max = String(n - 1);
      if (resetDay) setDay(Math.max(0, daysBetween(S.scen[0].weather[0].date, `${S.scen[0].year}-07-20`)));
      else setDay(Math.min(S.day, n - 1));
      renderAll();
    } catch (e) {
      console.error(e);
      renderFarmTab(`Simulation error: ${e.message}`);
    } finally {
      setBusy(false);
    }
  }, 30);
}

function buildRealization() {
  const t = S.twin;
  const m = S.scen[S.member];
  const blocks = t.blocks.map((b) =>
    b.classes.map((cl) => (cl.count ? simulate({ weather: m.weather, crop: b.crop, soil: { ...b.soil, awc: b.soil.awc * cl.mult }, mgmt: b.mgmt, events: m.events, assim: b.assim, record: true }) : null)),
  );
  // snowpack (degree-day melt, 3 mm/C/day) for the picture
  const snow = new Float32Array(m.weather.length);
  let sp = 0;
  m.weather.forEach((w, i) => {
    const tm = (w.tmax + w.tmin) / 2;
    if (tm < 0.5) sp += w.prcp;
    else sp = Math.max(0, sp - 3 * tm - 0.2 * w.prcp);
    snow[i] = sp;
  });
  const farmWfrac = new Float32Array(m.weather.length);
  const totalAc = t.blocks.reduce((s, b) => s + b.acres, 0);
  t.blocks.forEach((b, bi) => {
    const r = blocks[bi].find(Boolean);
    if (!r) return;
    for (let i = 0; i < farmWfrac.length; i++) farmWfrac[i] += (r.daily.wfrac[i] * b.acres) / totalAc;
  });
  const hailDays = new Set((m.events.hail || []).map((h) => daysBetween(m.weather[0].date, `${m.year}-${h.date}`)));
  S.real = { weather: m.weather, blocks, snow, farmWfrac, hailDays };
  world.setRealization(S.real);
}

// ------------------------------------------------------------------------------------
let lastT = performance.now();
let lastHudDay = -1;
function loop(now) {
  const dt = Math.min(0.1, (now - lastT) / 1000);
  lastT = now;
  if (S.playing && S.scen) {
    S.dayF += dt * S.speed;
    const n = S.scen[0].weather.length;
    if (S.dayF >= n - 1) {
      S.dayF = n - 1;
      togglePlay(false);
    }
    const d = Math.floor(S.dayF);
    if (d !== S.day) setDay(d, true);
  }
  world.draw(now);
  requestAnimationFrame(loop);
}

function togglePlay(force) {
  S.playing = typeof force === 'boolean' ? force : !S.playing;
  if (S.playing && S.scen && S.day >= S.scen[0].weather.length - 1) S.dayF = 0;
  $('#play').innerHTML = S.playing ? '&#10074;&#10074;' : '&#9654;';
}

function setDay(d, fromPlay = false) {
  S.day = d;
  if (!fromPlay) S.dayF = d;
  world.setDay(d);
  $('#dayRange').value = String(d);
  if (d !== lastHudDay) {
    lastHudDay = d;
    renderHud();
    charts.forEach((c) => c.setCursor(d));
  }
}

function renderHud() {
  if (!S.real) return;
  const w = S.real.weather[S.day];
  const y = w.date.slice(0, 4);
  $('#hudDate').textContent = `${prettyDate(w.date)}, ${y}`;
  const icon = w.prcp > 0.5 ? ((w.tmax + w.tmin) / 2 < 0.5 ? '❄' : '☂') : w.ra && w.srad / (0.75 * w.ra) < 0.6 ? '☁' : '☀';
  $('#hudWeather').textContent = `${icon} ${cToF(w.tmax).toFixed(0)}/${cToF(w.tmin).toFixed(0)}°F · ${(w.prcp / 25.4).toFixed(2)} in rain`;
  $('#hudScenario').textContent = scenarioLabel();
  if (S.ens) $('#hudProfit').textContent = money(S.ens.total.profit.p50);
}

function scenarioLabel() {
  if (!S.scenarios.length) return 'Baseline';
  const names = S.scenarios.map((id) => SCENARIOS[id].name);
  return names.join(' + ') + (S.intensity !== 1 ? ` (x${S.intensity})` : '');
}

// ------------------------------------------------------------------------------------
const STAGES = {
  corn: ['Emergence', 'Vegetative (V-stages)', 'Tasseling / silking', 'Grain fill', 'Dent / dry-down'],
  soybean: ['Emergence', 'Vegetative', 'Flowering (R1-R2)', 'Pod fill (R3-R6)', 'Maturing (R7)'],
  wheat: ['Green-up', 'Tillering / jointing', 'Heading / flowering', 'Grain fill', 'Ripening'],
  potato: ['Emergence', 'Vegetative', 'Tuber initiation', 'Tuber bulking', 'Vine senescence'],
  tomato: ['Establishment', 'Vegetative', 'Flowering', 'Fruit set / sizing', 'Ripening'],
  grape: ['Budbreak', 'Shoot growth', 'Bloom', 'Berry growth / veraison', 'Ripening'],
};
function stageName(cropId, phase, stage) {
  if (phase === 0) return cropId === 'grape' ? 'Dormant' : 'Not planted yet';
  if (phase === 2) return 'Mature, awaiting harvest';
  if (phase === 3) return cropId === 'grape' ? 'Post-harvest' : 'Harvested';
  const cuts = [0.1, 0.35, 0.55, 0.85];
  const i = cuts.findIndex((c) => stage < c);
  return STAGES[cropId][i === -1 ? 4 : i];
}

function showTileTip(t) {
  const tip = $('#tileTip');
  if (!t) {
    tip.hidden = true;
    return;
  }
  const st = world.cellState(t.k);
  if (!st) {
    tip.hidden = true;
    return;
  }
  const b = st.block;
  const units = toMarketUnits(b.crop, st.finalYieldDM);
  tip.hidden = false;
  tip.innerHTML = `<b>${esc(b.name)}</b> <span class="muted">${esc(b.crop.name)}</span><br>
    ${esc(stageName(b.cropId, st.phase, st.stage))}<br>
    Light captured ${pct(st.fsolar)} &middot; soil water ${pct(Math.min(1.5, st.wfrac))}<br>
    Stress ${pct(st.stress)} &middot; disease ${pct(st.sev, 1)}<br>
    <span class="muted">Season yield at this spot: ${f1(units)} ${esc(b.crop.yield.unit)}</span>`;
  const wrap = $('#worldWrap').getBoundingClientRect();
  const cr = $('#world').getBoundingClientRect();
  let x = cr.left - wrap.left + t.px + 14;
  let y = cr.top - wrap.top + t.py + 14;
  if (x + 230 > wrap.width) x -= 250;
  if (y + 130 > wrap.height) y -= 150;
  tip.style.left = `${x}px`;
  tip.style.top = `${y}px`;
}

function selectBlock(bi, openTab = false) {
  S.selected = bi;
  world.select(bi);
  if (openTab) showTab('block');
  else renderBlockTab();
}

function showTab(id) {
  S.activeTab = id;
  $$('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === id));
  $$('.tab-body').forEach((b) => (b.hidden = b.id !== `tab-${id}`));
  renderTab(id);
}

function renderAll() {
  renderHud();
  renderTab(S.activeTab);
}

function renderTab(id) {
  if (id === 'farm') renderFarmTab();
  if (id === 'whatif') renderWhatIfTab();
  if (id === 'budget') renderBudgetTab();
  if (id === 'block') renderBlockTab();
  if (id === 'data') renderDataTab();
  if (id === 'model') renderModelTab();
}

// ---- Farm tab ----------------------------------------------------------------------
function blockIcon(b) {
  const c = document.createElement('canvas');
  c.width = 16;
  c.height = 16;
  const ctx = c.getContext('2d');
  ctx.drawImage(cropSprite({ crop: b.crop.sprite, phase: 1, stage: 0.62, cover: 0.85, stress: 0, sev: 0, loss: 0, frame: 0, variant: 1 }), 0, 0);
  return c;
}

function renderFarmTab(error) {
  const el = $('#tab-farm');
  const t = S.twin;
  if (!t) return;
  const climate = t.observedDaily ? `${t.normals.name} (${t.observedDaily.length} days of observed weather)` : esc(t.normals.name);
  el.innerHTML = `
    ${error ? `<div class="warn">${esc(error)}</div>` : ''}
    <h2>${esc(t.farm.name)}</h2>
    <p class="note">Source: ${esc(t.farm.source)} &middot; climate: ${climate}</p>
    ${t.notes.map((n) => `<div class="warn">${esc(n)}</div>`).join('')}
    ${S.calLog && S.calLog.length ? `<div class="ok">Calibrated ${S.calLog.length} block${S.calLog.length > 1 ? 's' : ''} to their own yield history (harvest index scaled ${S.calLog.map((c) => `${c.factor.toFixed(2)}x`).join(', ')}).</div>` : ''}
    <h3>Blocks</h3>
    <div id="blkList"></div>

    <h3>Connect to every.farm</h3>
    <p class="note">Uses the every.farm Developer API with your own token (create one in app.every.farm, account menu, API Tokens; <i>read</i> scope is enough, add <i>write</i> to send forecasts back). The token stays in this tab's memory only.</p>
    <div class="field"><label>API base URL</label><input type="text" id="efBase" value="${esc((S.client && S.client.baseUrl) || 'https://api.every.farm')}"></div>
    <div class="field"><label>API token</label><input type="password" id="efToken" placeholder="efv_..." autocomplete="off"></div>
    <div class="row"><button class="btn primary" id="efConnect">Connect</button><span class="note" id="efStatus"></span></div>
    <div id="efFarms"></div>
    <div class="log" id="efLog" hidden></div>

    <h3>Or load a file</h3>
    <div class="drop" id="drop">Drop a <b>farm bundle</b> (.json from <code>tools/export-farm.mjs</code>), a <b>GeoJSON</b> of fields, or a <b>Daymet CSV</b> for this farm's weather. Or click to choose.</div>
    <input type="file" id="file" accept=".json,.geojson,.csv" hidden>
    <div class="row"><button class="btn small" id="resetDemo">Reload demo farm</button></div>
  `;
  const list = $('#blkList', el);
  t.blocks.forEach((b, i) => {
    const r = S.ens && S.ens.blocks[b.id];
    const row = document.createElement('div');
    row.className = 'blk';
    row.appendChild(blockIcon(b));
    const info = document.createElement('div');
    info.style.flex = '1';
    info.innerHTML = `<div class="nm">${esc(b.name)} <span class="muted" style="font-family:var(--body);font-weight:normal">${esc(b.crop.name)}, ${b.acres.toFixed(1)} ac</span></div>
      ${r ? `<div class="note">Median ${f1(r.yield.p50)} ${esc(b.crop.yield.unit)} (P10 ${f1(r.yield.p10)} to P90 ${f1(r.yield.p90)})</div>` : ''}
      <div class="used">${Object.entries(b.used).map(([k, v]) => `<span title="${esc(k)}">${esc(v)}</span>`).join('') || '<span>no headers matched: defaults used</span>'}</div>`;
    row.appendChild(info);
    row.addEventListener('click', () => selectBlock(i, true));
    list.appendChild(row);
  });

  $('#efConnect', el).addEventListener('click', connectEveryFarm);
  const drop = $('#drop', el);
  const file = $('#file', el);
  drop.addEventListener('click', () => file.click());
  drop.addEventListener('dragover', (e) => {
    e.preventDefault();
    drop.classList.add('over');
  });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    drop.classList.remove('over');
    if (e.dataTransfer.files[0]) readFile(e.dataTransfer.files[0]);
  });
  file.addEventListener('change', () => file.files[0] && readFile(file.files[0]));
  $('#resetDemo', el).addEventListener('click', () => loadBundle(demoBundle));
}

async function readFile(f) {
  const text = await f.text();
  if (/\.csv$/i.test(f.name) || text.includes('year,yday')) {
    try {
      const daily = parseDaymetCSV(text);
      const b = { ...S.bundle, weather: { source: 'daymet', daily } };
      S.weatherMode = 'generator';
      loadBundle(b);
    } catch (e) {
      renderFarmTab(e.message);
    }
    return;
  }
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    renderFarmTab('That file is not valid JSON.');
    return;
  }
  if (json.schema === BUNDLE_SCHEMA) loadBundle(json);
  else if (json.type === 'FeatureCollection') loadBundle(bundleFromGeoJSON(json, f.name.replace(/\.(geo)?json$/i, '')));
  else if (json.geojson && json.geojson.type === 'FeatureCollection') loadBundle(bundleFromGeoJSON(json.geojson, json.datasetName || f.name));
  else renderFarmTab('Unrecognised file. Expected a digifarm bundle, a GeoJSON FeatureCollection, or a Daymet CSV.');
}

function efLog(msg) {
  const l = $('#efLog');
  if (!l) return;
  l.hidden = false;
  l.textContent += `${msg}\n`;
  l.scrollTop = l.scrollHeight;
}

async function connectEveryFarm() {
  const base = $('#efBase').value.trim();
  const token = $('#efToken').value.trim();
  const status = $('#efStatus');
  status.textContent = 'Connecting...';
  S.client = new EveryFarmClient({ baseUrl: base, token: token || null, onLog: efLog });
  try {
    const farmsResp = await S.client.listFarms();
    const farms = Array.isArray(farmsResp) ? farmsResp : farmsResp.farms || farmsResp.items || [];
    S.canWrite = farms.some((f) => /owner|admin|editor/i.test(f.role || ''));
    status.textContent = `${farms.length} farm${farms.length === 1 ? '' : 's'} found`;
    $('#efFarms').innerHTML = `
      <div class="field"><label>Farm</label><select id="efFarm">${farms.map((f) => `<option value="${esc(f.id)}">${esc(f.name)} (${esc(f.role || '')})</option>`).join('')}</select></div>
      <div class="row"><button class="btn small" id="efScan">Find NDVI datasets and collectors</button></div>
      <div id="efExtras"></div>
      <div class="row"><button class="btn primary" id="efLoad">Build twin from this farm</button></div>`;
    $('#efScan').addEventListener('click', scanFarm);
    $('#efLoad').addEventListener('click', loadFromEveryFarm);
  } catch (e) {
    const blocked = e instanceof TypeError || /Failed to fetch|NetworkError|CSP|blocked/i.test(e.message);
    status.textContent = '';
    $('#efFarms').innerHTML = blocked
      ? `<div class="warn">The browser could not reach ${esc(base)}. Pages hosted inside Claude cannot call other sites, and browsers may block cross-site calls elsewhere. Two ways round it:<br>
        1. Run <code>node proxy/server.mjs</code> from the repo and use <code>http://localhost:8787</code> as the base URL (open the app from the repo, not this preview).<br>
        2. Export a snapshot: <code>EVERYFARM_TOKEN=efv_... node tools/export-farm.mjs --farm &lt;id&gt; --daymet &gt; farm.bundle.json</code>, then drop the file below.</div>`
      : `<div class="warn">${esc(e.message)}</div>`;
  }
}

async function scanFarm() {
  const farmId = $('#efFarm').value;
  const ex = $('#efExtras');
  ex.innerHTML = '<p class="note">Reading datasets and collectors...</p>';
  try {
    const [ds, cols] = await Promise.all([S.client.listDatasets(farmId, { limit: 50 }), S.client.listCollectors(farmId).catch(() => [])]);
    const datasets = Array.isArray(ds) ? ds : ds.datasets || ds.items || [];
    const collectors = Array.isArray(cols) ? cols : cols.collectors || cols.items || [];
    ex.innerHTML = `
      <div class="field"><label>NDVI dataset</label><select id="efNdvi"><option value="">none</option>${datasets.map((d) => `<option value="${esc(d.id)}" ${/ndvi/i.test(d.name) ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select></div>
      <div class="field"><label>NDVI date</label><input type="text" id="efNdviDate" placeholder="YYYY-MM-DD (if not in the data)"></div>
      <div class="note">Field observations (collectors). Fields named like NDVI, soil moisture, disease severity or nitrate are assimilated:</div>
      <div class="chips">${collectors.map((c) => `<label class="chip"><input type="checkbox" value="${esc(c.id)}" class="efCol"> ${esc(c.name)}</label>`).join('') || '<span class="note">none</span>'}</div>`;
  } catch (e) {
    ex.innerHTML = `<div class="warn">${esc(e.message)}</div>`;
  }
}

async function loadFromEveryFarm() {
  const farmId = $('#efFarm').value;
  efLog(`Building twin for farm ${farmId}`);
  try {
    const bundle = await fetchFarmBundle(S.client, farmId, {
      ndviDatasetId: $('#efNdvi') ? $('#efNdvi').value || null : null,
      ndviDate: $('#efNdviDate') ? $('#efNdviDate').value || null : null,
      collectorIds: $$('.efCol:checked').map((c) => c.value),
      onLog: efLog,
    });
    loadBundle(bundle, { keepTab: true });
    efLog(`Loaded ${bundle.blocks.length} blocks`);
  } catch (e) {
    efLog(`Error: ${e.message}`);
  }
}

// ---- What-if tab ---------------------------------------------------------------------
function renderWhatIfTab() {
  const el = $('#tab-whatif');
  const t = S.twin;
  if (!t || !S.ens) return;
  const ids = Object.keys(SCENARIOS).filter((k) => k !== 'baseline');
  const tot = S.ens.total.profit;
  const btot = S.baselineEns.total.profit;
  const dTot = tot.p50 - btot.p50;
  el.innerHTML = `
    <h2>What if...</h2>
    <p class="note">Pick one or more shocks. They stack. Each run simulates every block through ${S.members} different weather seasons so you see the spread, not one guess.</p>
    <div class="chips" id="scChips">${ids
      .map((id) => `<button class="chip ${S.scenarios.includes(id) ? 'on' : ''}" data-id="${id}" title="${esc(SCENARIOS[id].description)}"><span class="ico">${ICON[SCENARIOS[id].icon] || ''}</span>${esc(SCENARIOS[id].name)}</button>`)
      .join('')}</div>
    <div class="field" style="margin-top:8px"><label>Intensity x${S.intensity.toFixed(2)}</label><input type="range" id="scInt" min="0.25" max="2" step="0.25" value="${S.intensity}"></div>
    <div class="field"><label>Weather draws: ${S.members}</label><input type="range" id="scMem" min="10" max="80" step="10" value="${S.members}"></div>
    <div class="field"><label>Season</label><select id="scYear">
      <option value="2027" ${S.seasonYear === 2027 ? 'selected' : ''}>2027 (forecast)</option>
      <option value="2026" ${S.seasonYear === 2026 ? 'selected' : ''}>2026 (hindcast, uses this year's observations)</option></select></div>
    <div class="field"><label>Weather source</label><select id="scMode">
      <option value="generator" ${S.weatherMode === 'generator' ? 'selected' : ''}>Stochastic generator (${esc(t.normals.name)})</option>
      <option value="observed" ${S.weatherMode === 'observed' ? 'selected' : ''} ${t.observedDaily ? '' : 'disabled'}>Replay observed years${t.observedDaily ? '' : ' (load Daymet first)'}</option></select></div>
    <div id="scDesc" class="note">${S.scenarios.map((id) => `<b>${esc(SCENARIOS[id].name)}:</b> ${esc(SCENARIOS[id].description)}`).join('<br>') || 'Baseline: climate-normal weather and each block\'s current plan.'}</div>

    <h3>Whole farm</h3>
    <div class="tiles">
      <div class="tile"><div class="k">Profit, median</div><div class="v">${money(tot.p50)}</div><div class="r">P10 ${money(tot.p10)} / P90 ${money(tot.p90)}</div></div>
      <div class="tile"><div class="k">vs baseline</div><div class="v ${dTot >= 0 ? 'pos' : 'neg'}">${dTot >= 0 ? '+' : ''}${money(dTot)}</div><div class="r">median to median</div></div>
      <div class="tile"><div class="k">Bad-year profit</div><div class="v">${money(tot.p10)}</div><div class="r">1 season in 10 is worse</div></div>
    </div>
    <h3>By block</h3>
    <table class="t"><thead><tr><th>Block</th><th class="num">Yield</th><th class="num">vs base</th><th class="num">Profit</th><th class="num">Disease / dry</th></tr></thead><tbody>
    ${t.blocks
      .map((b, i) => {
        const r = S.ens.blocks[b.id];
        const r0 = S.baselineEns.blocks[b.id];
        const d = r0.yield.p50 > 0 ? r.yield.p50 / r0.yield.p50 - 1 : 0;
        return `<tr class="click" data-i="${i}"><td>${esc(b.name)}<br><span class="muted">${esc(b.crop.name)}</span></td>
          <td class="num">${f1(r.yield.p50)} <span class="muted">${esc(b.crop.yield.unit)}</span><br><span class="muted">${f1(r.yield.p10)} to ${f1(r.yield.p90)}</span></td>
          <td class="num ${d >= 0 ? 'pos' : 'neg'}">${d >= 0 ? '+' : ''}${(d * 100).toFixed(0)}%</td>
          <td class="num">${money(r.profit.p50)}</td><td class="num">${pct(r.peakSeverity.p50)}<br><span class="muted">${r.stressDays.p50.toFixed(0)} d</span></td></tr>`;
      })
      .join('')}
    </tbody></table>
    <p class="note">Disease = share of canopy diseased at season end. Dry = days the crop grew at under 80% of its water-unlimited rate. All values are medians over the weather draws.</p>
    <h3>What the twin says</h3>
    <div id="story">${story()}</div>`;
  $$('#scChips .chip', el).forEach((c) =>
    c.addEventListener('click', () => {
      const id = c.dataset.id;
      S.scenarios = S.scenarios.includes(id) ? S.scenarios.filter((x) => x !== id) : [...S.scenarios, id];
      c.classList.toggle('on');
      scheduleRun();
    }),
  );
  $('#scInt', el).addEventListener('change', (e) => {
    S.intensity = Number(e.target.value);
    scheduleRun();
  });
  $('#scMem', el).addEventListener('change', (e) => {
    S.members = Number(e.target.value);
    scheduleRun();
  });
  $('#scYear', el).addEventListener('change', (e) => {
    S.seasonYear = Number(e.target.value);
    scheduleRun({ resetDay: true });
  });
  $('#scMode', el).addEventListener('change', (e) => {
    S.weatherMode = e.target.value;
    scheduleRun({ resetDay: true });
  });
  $$('tr.click', el).forEach((r) => r.addEventListener('click', () => selectBlock(Number(r.dataset.i), true)));
}

function story() {
  const t = S.twin;
  if (!S.scenarios.length) {
    const risky = [...t.blocks].sort((a, b) => S.ens.blocks[a.id].profit.p10 / Math.max(1, a.acres) - S.ens.blocks[b.id].profit.p10 / Math.max(1, b.acres))[0];
    const r = S.ens.blocks[risky.id];
    return `<p>In a normal season the farm's median profit is ${money(S.ens.total.profit.p50)}. Weather alone moves it between ${money(S.ens.total.profit.p10)} and ${money(S.ens.total.profit.p90)} (P10 to P90). The most exposed block per acre is <b>${esc(risky.name)}</b>: in a bad year (P10) it makes ${money(r.profit.p10)}. Try a shock above, or open <b>Budget</b> to see where extra money pays best.</p>`;
  }
  const lines = [];
  const rows = t.blocks.map((b) => {
    const r = S.ens.blocks[b.id];
    const r0 = S.baselineEns.blocks[b.id];
    return { b, r, r0, loss: r0.profit.p50 - r.profit.p50, d: r.yield.p50 / Math.max(1e-9, r0.yield.p50) - 1 };
  });
  rows.sort((a, b) => b.loss - a.loss);
  const worst = rows[0];
  const best = rows[rows.length - 1];
  const reasons = (x) => {
    const out = [];
    if (x.r.stressDays.p50 > x.r0.stressDays.p50 + 4) out.push(`water stress on ${x.r.stressDays.p50.toFixed(0)} days instead of ${x.r0.stressDays.p50.toFixed(0)}`);
    if (x.r.peakSeverity.p50 > x.r0.peakSeverity.p50 + 0.05) out.push(`${x.b.crop.disease.name.toLowerCase()} reaching ${pct(x.r.peakSeverity.p50)} of the canopy`);
    if (S.scenarios.includes('frost')) out.push('frost-killed leaf area that has to regrow');
    if (S.scenarios.includes('hail')) out.push('canopy stripped by hail');
    if (S.scenarios.includes('heatwave') || S.scenarios.includes('climate2050')) out.push('heat shortening the season and cutting growth on hot days');
    if (S.scenarios.includes('wet')) out.push('waterlogging and nitrate washed below the roots');
    return out;
  };
  const why = reasons(worst);
  lines.push(`<p>Hardest hit: <b>${esc(worst.b.name)}</b> (${esc(worst.b.crop.name)}), median yield ${worst.d >= 0 ? 'up' : 'down'} ${pct(Math.abs(worst.d))}, about ${money(worst.loss)} less profit${why.length ? `, mainly from ${why.slice(0, 2).join(' and ')}` : ''}.</p>`);
  if (best.loss < 0) lines.push(`<p><b>${esc(best.b.name)}</b> actually gains ${money(-best.loss)}: ${best.b.crop.legume ? 'this crop' : 'it'} benefits from the changed conditions.</p>`);
  const dTot = S.ens.total.profit.p50 - S.baselineEns.total.profit.p50;
  lines.push(`<p>Whole farm: ${dTot >= 0 ? '+' : ''}${money(dTot)} in a typical year under this scenario, and ${money(S.ens.total.profit.p10)} in a bad one. The <b>Budget</b> tab finds the cheapest fixes.</p>`);
  return lines.join('');
}

// ---- Budget tab -----------------------------------------------------------------------
function renderBudgetTab() {
  const el = $('#tab-budget');
  if (!S.twin || !S.scen) return;
  const c = S.costs;
  el.innerHTML = `
    <h2>Where should extra money go?</h2>
    <p class="note">The twin tries every affordable action on every block across all ${S.members} weather draws of the current scenario (<b>${esc(scenarioLabel())}</b>), then spends the budget where each dollar returns the most.</p>
    <div class="field"><label>Budget ($)</label><input type="number" id="bgAmt" min="0" step="10" value="${S.budget}"></div>
    <div class="chips" style="margin:6px 0">${Object.values(INTERVENTIONS).map((iv) => `<label class="chip ${S.allow.includes(iv.id) ? 'on' : ''}"><input type="checkbox" class="bgAllow" value="${iv.id}" ${S.allow.includes(iv.id) ? 'checked' : ''} hidden>${esc(iv.label)}</label>`).join('')}</div>
    <details><summary>Input prices (edit to your quotes)</summary>
      <div class="field"><label>Nitrogen $/lb N</label><input type="number" step="0.01" id="cN" value="${c.nPricePerLb}"></div>
      <div class="field"><label>Sidedress pass $/ac</label><input type="number" step="1" id="cNA" value="${c.nApplicationPerAc}"></div>
      <div class="field"><label>Water $/acre-inch</label><input type="number" step="1" id="cI" value="${c.irrigationPerAcIn}"></div>
      <div class="field"><label>Fungicide $/ac</label><input type="number" step="1" id="cS" value="${c.sprayPerAc}"></div>
      <p class="note">${esc(PRICE_SOURCE)}. Input prices are placeholders.</p>
    </details>
    <div class="row"><button class="btn primary" id="bgGo">Find the best use</button></div>
    <div id="bgOut">${S.plan ? planHTML(S.plan) : ''}</div>`;
  $('#bgAmt', el).addEventListener('change', (e) => (S.budget = Math.max(0, Number(e.target.value) || 0)));
  $$('.bgAllow', el).forEach((cb) =>
    cb.parentElement.addEventListener('click', (e) => {
      e.preventDefault();
      cb.checked = !cb.checked;
      cb.parentElement.classList.toggle('on', cb.checked);
      S.allow = $$('.bgAllow', el).filter((x) => x.checked).map((x) => x.value);
    }),
  );
  for (const [id, key] of [['cN', 'nPricePerLb'], ['cNA', 'nApplicationPerAc'], ['cI', 'irrigationPerAcIn'], ['cS', 'sprayPerAc']])
    $(`#${id}`, el).addEventListener('change', (e) => (S.costs[key] = Number(e.target.value)));
  $('#bgGo', el).addEventListener('click', () => {
    setBusy(true);
    setTimeout(() => {
      S.plan = allocateBudget(S.twin, S.scen, S.budget, { costs: S.costs, allow: S.allow });
      setBusy(false);
      $('#bgOut').innerHTML = planHTML(S.plan);
      wirePlan();
    }, 30);
  });
  wirePlan();
}

function planHTML(p) {
  if (!p.plan.length)
    return `<div class="warn">Nothing on this farm returns more than it costs under <b>${esc(scenarioLabel())}</b>. Keeping the ${money(p.budget)} is the best move.</div>${candTable(p)}`;
  const items = p.plan
    .map(
      (x) => `<div class="plan-item"><div class="big">${money(x.spend)} on ${esc(x.label.toLowerCase())}, ${esc(x.blockName)}</div>
      ${esc(x.unitLabel)}${x.level > 1 ? ` (step ${x.level})` : ''} on ${x.acresTreated.toFixed(1)} ac${x.areaFraction < 0.999 ? ` of ${(x.acresTreated / x.areaFraction).toFixed(1)}` : ''}.<br>
      Expected return <b>${money(x.expectedGain)}</b> (${x.ratio.toFixed(1)}x the cost). Chance it does not pay for itself: ${pct(x.probLoss)}.</div>`,
    )
    .join('');
  return `<div class="tiles"><div class="tile"><div class="k">Spent</div><div class="v">${money(p.spent)}</div><div class="r">of ${money(p.budget)}</div></div>
    <div class="tile"><div class="k">Expected back</div><div class="v pos">${money(p.expectedGain)}</div><div class="r">extra revenue</div></div>
    <div class="tile"><div class="k">Net gain</div><div class="v ${p.expectedNet >= 0 ? 'pos' : 'neg'}">${money(p.expectedNet)}</div><div class="r">average over ${p.members} seasons</div></div></div>
    ${items}
    ${p.unspent > 0.5 ? `<p class="note">${money(p.unspent)} left unspent: nothing else returns more than it costs.</p>` : ''}
    <div class="row"><button class="btn" id="bgApply">Apply this plan to the twin</button><span class="note">re-runs the season with it</span></div>
    ${candTable(p)}
    <p class="note">Each option is valued against the block's current plan on the same weather draws. Interactions between two actions on one block are not modelled. Partial steps treat part of a block.</p>`;
}

function candTable(p) {
  return `<h3>All options, best first</h3><table class="t"><thead><tr><th>Block</th><th>Action</th><th class="num">$/ac</th><th class="num">Return per $</th><th class="num">Risk</th></tr></thead><tbody>
  ${p.candidates
    .slice(0, 12)
    .map((c) => `<tr><td>${esc(c.blockName)}</td><td>${esc(c.label)}${c.level > 1 ? ` #${c.level}` : ''}</td><td class="num">${c.costPerAc.toFixed(0)}</td><td class="num ${c.ratio > 1 ? 'pos' : 'neg'}">${c.ratio.toFixed(2)}</td><td class="num">${pct(c.probLoss)}</td></tr>`)
    .join('')}</tbody></table><p class="note">Risk = share of weather draws where the step earned back less than it cost.</p>`;
}

function wirePlan() {
  const b = $('#bgApply');
  if (!b) return;
  b.addEventListener('click', () => {
    const start = S.scen[0].weather[0].date;
    for (const x of S.plan.plan) {
      const blk = S.twin.blocks.find((bb) => bb.id === x.blockId);
      const iv = INTERVENTIONS[x.intervention];
      // spread partial steps across the block (dose x area share); fungicide needs >= half
      if (x.intervention === 'fungicide' && x.areaFraction < 0.5) continue;
      if (x.intervention === 'fungicide') blk.mgmt = iv.apply(blk.mgmt, 1, blk, start);
      else {
        const before = blk.mgmt;
        const after = iv.apply(before, 1, blk, start);
        if (x.intervention === 'irrigation') blk.mgmt = { ...after, autoIrrigation: { ...after.autoIrrigation, allowanceMm: (before.autoIrrigation ? before.autoIrrigation.allowanceMm : 0) + 25.4 * x.areaFraction } };
        if (x.intervention === 'nitrogen') {
          const ev = after.nEvents[after.nEvents.length - 1];
          blk.mgmt = { ...after, nEvents: [...before.nEvents, { ...ev, kg: 22.4 * x.areaFraction }] };
        }
      }
    }
    S.plan = null;
    S.baselineEns = null;
    run();
    showTab('whatif');
  });
}

// ---- Block tab --------------------------------------------------------------------------
function renderBlockTab() {
  const el = $('#tab-block');
  const t = S.twin;
  if (!t || !S.ens) return;
  const b = t.blocks[S.selected] || t.blocks[0];
  const r = S.ens.blocks[b.id];
  const r0 = S.baselineEns.blocks[b.id];
  const unitK = toMarketUnits(b.crop, 1);
  const mg = b.mgmt;
  const matureDate = r.matureDay.p50 >= 0 && S.scen ? S.scen[0].weather[Math.round(r.matureDay.p50)]?.date : null;
  el.innerHTML = `
    <h2>${esc(b.name)}</h2>
    <p class="note">${esc(b.crop.name)} &middot; ${b.acres.toFixed(1)} ac &middot; soil holds ${(b.soil.awc * (b.soil.rootDepth || b.crop.rootDepth) / 25.4).toFixed(1)} in of plant-available water &middot; runoff CN ${b.soil.cn}</p>
    <div class="used">${Object.entries(b.used).map(([k, v]) => `<span title="${esc(k)}">${esc(v)}</span>`).join('') || '<span>no every.farm headers matched; defaults in use</span>'}</div>
    ${b.calibration ? `<p class="note">Calibrated to ${b.calibration.years} year(s) of this block's yield history: simulated ${f1(b.calibration.simulated)} vs recorded ${f1(b.calibration.observed)}, harvest index ${b.calibration.hiBefore.toFixed(2)} to ${b.calibration.hiAfter.toFixed(2)}.</p>` : ''}
    <div class="tiles">
      <div class="tile"><div class="k">Yield, median</div><div class="v">${f1(r.yield.p50)}</div><div class="r">${esc(b.crop.yield.unit)}; P10 ${f1(r.yield.p10)} / P90 ${f1(r.yield.p90)}</div></div>
      <div class="tile"><div class="k">vs baseline</div><div class="v ${r.yield.p50 >= r0.yield.p50 ? 'pos' : 'neg'}">${r.yield.p50 >= r0.yield.p50 ? '+' : ''}${f1(r.yield.p50 - r0.yield.p50)}</div><div class="r">${esc(b.crop.yield.unit)}</div></div>
      <div class="tile"><div class="k">Matures</div><div class="v">${matureDate ? prettyDate(matureDate) : 'n/a'}</div><div class="r">median date</div></div>
    </div>
    <div id="blkCharts"></div>
    <p class="chart-cap">Line: median across ${S.members} weather draws. Shading: P10 to P90. Dashed: the day shown on the map.</p>
    <h3>Management (edits re-run the twin)</h3>
    <div class="field"><label>Planting / start</label><input type="text" id="mPlant" value="${esc(mg.plantingDate || b.crop.plantMD)}" placeholder="MM-DD"></div>
    <div class="field"><label>Nitrogen (lb N/ac)</label><input type="number" id="mN" value="${((mg.nRate ?? b.crop.defaultN) / 1.12085).toFixed(0)}" ${b.crop.legume ? 'disabled' : ''}></div>
    <div class="field"><label>Irrigation (in/season)</label><input type="number" step="0.5" id="mIrr" value="${mg.autoIrrigation ? (mg.autoIrrigation.allowanceMm / 25.4).toFixed(1) : 0}"></div>
    <div class="field"><label>Fungicide sprays</label><input type="number" step="1" min="0" id="mSpr" value="${mg.autoFungicide ? mg.autoFungicide.sprays : 0}"></div>
    <details><summary>Crop and soil parameters</summary>
      ${[['Tsum', 'Thermal time to maturity (C-days)'], ['HI', 'Harvest index'], ['RUE', 'Radiation use efficiency (g/MJ)'], ['I50A', 'Thermal time to 50% light capture'], ['Swater', 'Drought sensitivity'], ['Theat', 'Heat-stress threshold (C)']]
        .map(([k, lab]) => `<div class="field"><label>${lab}</label><input type="number" step="any" class="pCrop" data-k="${k}" value="${+b.crop[k].toFixed(3)}"></div>`)
        .join('')}
      <div class="field"><label>Water capacity (fraction)</label><input type="number" step="0.01" id="pAwc" value="${b.soil.awc.toFixed(3)}"></div>
      <div class="field"><label>Curve number</label><input type="number" step="1" id="pCn" value="${b.soil.cn}"></div>
      <p class="note">${esc(b.crop.provenance.growth)}. Disease: ${esc(b.crop.disease.name)} (${esc(b.crop.provenance.disease)}).</p>
    </details>
    ${b.assim.length ? `<h3>Field data used</h3><table class="t"><tbody>${b.assim.map((o) => `<tr><td>${esc(o.date)}</td><td>${esc(o.variable)}</td><td class="num">${o.value.toFixed(3)}</td><td class="muted">${esc(o.source)}${o.n > 1 ? ` (${o.n} pts)` : ''}</td></tr>`).join('')}</tbody></table><p class="note">Observations nudge the twin on their date (season ${[...new Set(b.assim.map((o) => o.date.slice(0, 4)))].join(', ')}).</p>` : ''}
  `;
  const host = $('#blkCharts', el);
  charts = [];
  const band = r.band;
  const dates = S.ens.dates;
  const i0 = Math.max(0, daysBetween(dates[0], `${dates[0].slice(0, 4)}-${(b.mgmt.plantingDate || b.crop.plantMD)}`) - 10);
  const range = [Math.min(i0, dates.length - 30), dates.length - 1];
  const mk = (title, unit, data, opts) => {
    const d = document.createElement('div');
    host.appendChild(d);
    const c = new BandChart(d, { title, unit, ...opts });
    c.setData(dates, data, S.day, range);
    charts.push(c);
  };
  mk('Harvestable yield', `${b.crop.yield.unit}`, band.yieldDM, { scale: unitK, fmt: f1 });
  mk('Soil water', '% of capacity', band.wfrac, { scale: 100, fmt: (v) => v.toFixed(0), yMin: 0 });
  mk('Light captured by healthy canopy', '%', band.fsolar, { scale: 100, fmt: (v) => v.toFixed(0), yMin: 0 });
  mk(`Disease: ${b.crop.disease.name}`, '% of canopy', band.sev, { scale: 100, fmt: (v) => v.toFixed(0), yMin: 0 });
  if (!b.crop.legume && b.crop.ncrit) mk('Nitrogen nutrition index', 'NNI, 1 = sufficient', band.nni, { fmt: (v) => v.toFixed(2), yMin: 0 });

  const rerun = () => {
    S.baselineEns = null;
    scheduleRun();
  };
  $('#mPlant', el).addEventListener('change', (e) => {
    if (/^\d{2}-\d{2}$/.test(e.target.value)) {
      b.mgmt = { ...b.mgmt, plantingDate: e.target.value };
      rerun();
    }
  });
  $('#mN', el).addEventListener('change', (e) => {
    b.mgmt = { ...b.mgmt, nRate: Math.max(0, Number(e.target.value)) * 1.12085 };
    rerun();
  });
  $('#mIrr', el).addEventListener('change', (e) => {
    const mm = Math.max(0, Number(e.target.value)) * 25.4;
    b.mgmt = { ...b.mgmt, autoIrrigation: mm > 0 ? { allowanceMm: mm, triggerFrac: 0.5, amountMm: 25 } : null };
    b.irrigable = mm > 0 || b.irrigable;
    rerun();
  });
  $('#mSpr', el).addEventListener('change', (e) => {
    const n = Math.max(0, Math.round(Number(e.target.value)));
    b.mgmt = { ...b.mgmt, autoFungicide: n ? { sprays: n, riskThreshold: 3 } : null };
    rerun();
  });
  $$('.pCrop', el).forEach((inp) =>
    inp.addEventListener('change', () => {
      const v = Number(inp.value);
      if (Number.isFinite(v)) {
        b.crop = { ...b.crop, [inp.dataset.k]: v };
        rerun();
      }
    }),
  );
  $('#pAwc', el).addEventListener('change', (e) => {
    b.soil = { ...b.soil, awc: Math.min(0.35, Math.max(0.02, Number(e.target.value))) };
    rerun();
  });
  $('#pCn', el).addEventListener('change', (e) => {
    b.soil = { ...b.soil, cn: Math.min(98, Math.max(30, Number(e.target.value))) };
    rerun();
  });
}

// ---- Data tab ---------------------------------------------------------------------------
function renderDataTab() {
  const el = $('#tab-data');
  if (!S.twin) return;
  const connected = S.client && S.client.token;
  el.innerHTML = `
    <h2>Data for training models</h2>
    <p class="note">Every simulated day becomes a training row: weather and actions in, state today and tomorrow out. Train a neural net on these rows to learn corrections to the equations (see <code>python/digifarm/hybrid.py</code> and <code>docs/ML_ROADMAP.md</code>). When every.farm has years of real observations, the same schema holds measured states instead.</p>
    <div class="field"><label>Weather draws</label><input type="number" id="dxN" min="1" max="40" value="5"></div>
    <div class="row"><button class="btn primary" id="dxCsv">Make CSV</button><button class="btn" id="dxJsonl">Make JSONL</button></div>
    <div id="dxOut"></div>

    <h3>Send forecast back to every.farm</h3>
    <p class="note">Creates a dataset of block polygons coloured by forecast yield, and writes yearly "digi.farm yield P10 / P50 / P90" block values. Needs a token with the <i>write</i> scope.</p>
    <div class="row"><button class="btn" id="wbGo" ${connected && S.twin.farm.source === 'every.farm' ? '' : 'disabled'}>Write ${esc(String(S.seasonYear))} forecast</button><span class="note">${connected ? '' : 'Connect on the Farm tab first.'}</span></div>
    <div class="log" id="wbLog" hidden></div>

    <h3>Snapshots</h3>
    <div class="row"><button class="btn small" id="dxGeo">Forecast GeoJSON</button><button class="btn small" id="dxBundle">Farm bundle</button><button class="btn small" id="dxMap">Header map</button></div>
  `;
  const show = (name, text, note = '') => {
    $('#dxOut').innerHTML = `<p class="note">${note}</p><textarea readonly>${esc(text.length > 60000 ? text.slice(0, 60000) + '\n... (truncated preview; Copy and Download include everything)' : text)}</textarea>
      <div class="row"><button class="btn small" id="dxCopy">Copy</button><button class="btn small" id="dxDl">Download ${esc(name)}</button><span class="note" id="dxMsg"></span></div>`;
    $('#dxCopy').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(text);
        $('#dxMsg').textContent = 'Copied.';
      } catch {
        $('#dxMsg').textContent = 'Clipboard blocked: select the text and copy.';
      }
    });
    $('#dxDl').addEventListener('click', async () => {
      // Inside Claude the page saves through the artifact "downloads" capability.
      if (window.claude && window.claude.use) {
        try {
          const dl = await window.claude.use('downloads');
          if (dl) {
            await dl.save({ filename: name, data: text });
            $('#dxMsg').textContent = 'Saved.';
            return;
          }
        } catch (e) {
          $('#dxMsg').textContent = `Download not completed (${e.message || 'declined'}). Use Copy.`;
          return;
        }
      }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      $('#dxMsg').textContent = 'If nothing downloaded, this host blocks downloads: use Copy.';
    });
  };
  const make = (fmt) => {
    const n = Math.max(1, Math.min(40, Number($('#dxN').value) || 5));
    const rows = trainingRows(S.twin, S.scen, { scenario: scenarioLabel(), maxMembers: n });
    const text = fmt === 'csv' ? toCSV(rows) : toJSONL(rows);
    show(`digifarm-training.${fmt}`, text, `${rows.length.toLocaleString()} rows, ${Object.keys(rows[0] || {}).length} columns. Scenario: ${esc(scenarioLabel())}.`);
  };
  $('#dxCsv', el).addEventListener('click', () => make('csv'));
  $('#dxJsonl', el).addEventListener('click', () => make('jsonl'));
  $('#dxGeo', el).addEventListener('click', () => show('digifarm-forecast.geojson', JSON.stringify(resultsGeoJSON(S.twin, S.ens, { scenarioLabel: scenarioLabel(), seasonYear: S.seasonYear }), null, 1), 'Block polygons with forecast properties (RFC 7946, EPSG:4326).'));
  $('#dxBundle', el).addEventListener('click', () => show('farm.bundle.json', JSON.stringify(S.bundle, null, 1), 'The exact input snapshot this twin was built from. Keep it with any results for reproducibility.'));
  $('#dxMap', el).addEventListener('click', () => show('digifarm.config.json', JSON.stringify({ headerMap: HEADER_MAP }, null, 2), 'Header labels the plug-in recognises. Extend it for your farm\'s own labels.'));
  $('#wbGo', el).addEventListener('click', async () => {
    const log = $('#wbLog');
    log.hidden = false;
    try {
      const res = await writeBack(S.client, S.twin, S.ens, { scenarioLabel: scenarioLabel(), seasonYear: S.seasonYear, onLog: (m) => (log.textContent += `${m}\n`) });
      log.textContent += `Done. Dataset ${res.dataset && (res.dataset.datasetId || res.dataset.id || '')}\n`;
    } catch (e) {
      log.textContent += `Error: ${e.message}\n`;
    }
  });
}

// ---- Model tab --------------------------------------------------------------------------
function renderModelTab() {
  const el = $('#tab-model');
  el.innerHTML = `
    <h2>How the twin works</h2>
    <p>Each block (and each soil class inside it) is a set of coupled daily equations driven by weather. The core is the published <b>SIMPLE</b> crop model; digi.farm adds nitrogen, disease and event modules so it can answer management questions.</p>
    <h3>Growth (SIMPLE)</h3>
    <div class="eq">dB/dt = RUE &middot; f_solar &middot; R_s &middot; f(CO2) &middot; f(T) &middot; min(f(heat), f(water)) &middot; f(N)
f_solar = min( fmax / (1+e^(-0.01(TT-I50A))), fmax / (1+e^(0.01(TT-(Tsum-I50B)))) )
yield = B &middot; HI</div>
    <h3>Water</h3>
    <div class="eq">dW/dt = P - Q_SCS(P,CN) + I - D - T
T = min(0.096 &middot; W, Kc(cover) &middot; ET0)      ARID = 1 - T / (Kc &middot; ET0)
f(water) = 1 - Swater &middot; ARID      ET0: Hargreaves (FAO-56 eq. 52)</div>
    <h3>Nitrogen</h3>
    <div class="eq">N_crit(W) = a &middot; W^(-b)   (% of dry matter, W in t/ha)
NNI = N_plant / (N_crit &middot; W)      f(N) = clamp(1.25 NNI - 0.125)</div>
    <h3>Disease</h3>
    <div class="eq">dS/dt = r &middot; wet &middot; beta(T) &middot; (S + inoculum)(1 - S)(1 - protection), delayed by the latent period
light captured = f_solar &middot; (1 - S) &middot; (1 - canopy loss)</div>
    <h3>Uncertainty and decisions</h3>
    <p>Weather comes from a Richardson-type generator calibrated to climate normals (or Daymet for the farm's own pixel), run as an ensemble. Budget advice compares actions on the same weather draws, so differences are signal, not noise.</p>
    <h3>Accuracy</h3>
    <p class="note">Corn, soybean and wheat cultivar parameters are calibrated so a normal Geneva, NY season lands within 20% of typical regional yields (checked by the test suite), and blocks with yield history are calibrated to themselves. Grape and disease parameters are indicative and need local calibration with every.farm observations. Treat outputs as decision support, not guarantees.</p>
    <h3>Sources</h3>
    <p class="note">Zhao et al. (2019) A SIMPLE crop model, Eur. J. Agron. 104:97-106 &middot; Allen et al. (1998) FAO Irrigation and Drainage Paper 56 &middot; Woli et al. (2012) ARID drought index &middot; USDA NRCS TR-55 curve numbers &middot; Plenet &amp; Lemaire (1999), Justes et al. (1994) critical N curves &middot; Yin et al. (1995) beta temperature function &middot; Richardson (1981) weather generation &middot; Myneni &amp; Williams (1994) NDVI-fAPAR &middot; USDA WASDE Nov 2026 prices.</p>`;
}
