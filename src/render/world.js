// The pixel farm. Draws the twin's blocks as tilled tiles with crops painted from the
// simulated state of each map cell for the selected day and weather draw.

import { TILE, cropSprite, rgb, mix, hash3 } from './sprites.js';

const L = 9; // farmstead width in tiles
const GY0 = 2;

const GRASS_BY_MONTH = [
  [150, 160, 120], [150, 160, 110], [150, 158, 92], [122, 168, 72], [100, 172, 62], [92, 168, 58],
  [96, 166, 58], [104, 162, 60], [112, 160, 64], [150, 150, 72], [146, 128, 82], [150, 150, 120],
];

export class World {
  constructor(canvas, { onHover, onClick } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onHover = onHover || (() => {});
    this.onClick = onClick || (() => {});
    this.twin = null;
    this.real = null;
    this.day = 0;
    this.selected = -1;
    this.hoverTile = null;
    this.bgKey = '';
    this.bg = document.createElement('canvas');
    this.drops = [];
    this.clouds = Array.from({ length: 5 }, (_, i) => ({ x: i * 160, y: 30 + ((i * 53) % 140), r: 30 + ((i * 17) % 25) }));
    this.t0 = performance.now();
    canvas.addEventListener('mousemove', (e) => this._hover(e));
    canvas.addEventListener('mouseleave', () => {
      this.hoverTile = null;
      this.onHover(null);
    });
    canvas.addEventListener('click', (e) => {
      const t = this._tileAt(e);
      if (t && t.block >= 0) this.onClick(t.block);
    });
  }

  setTwin(twin) {
    this.twin = twin;
    const g = twin.grid;
    this.cols = g.cols;
    this.rows = g.rows;
    this.W = (L + 1 + g.cols + 2) * TILE;
    this.H = (GY0 + g.rows + 2) * TILE;
    this.canvas.width = this.W;
    this.canvas.height = this.H;
    this.bg.width = this.W;
    this.bg.height = this.H;
    this.bgKey = '';
    // block label anchor: tile nearest each block's mean tile position
    this.labels = twin.blocks.map((b) => {
      let sx = 0, sy = 0, n = 0;
      for (let k = 0; k < g.cell.length; k++) if (g.cell[k] === b.index) { sx += k % g.cols; sy += Math.floor(k / g.cols); n++; }
      return { x: sx / Math.max(1, n), y: sy / Math.max(1, n), name: b.name };
    });
    this._fit();
  }

  setRealization(real) {
    this.real = real;
  }

  setDay(d) {
    this.day = d;
  }

  select(bi) {
    this.selected = bi;
  }

  _fit() {
    const wrap = this.canvas.parentElement;
    if (!wrap) return;
    const avail = wrap.clientWidth - 12;
    const s = Math.min(avail / this.W, 4);
    // whole-number zoom keeps pixels square; below 2x, fill the width instead
    const scale = s >= 2 ? Math.floor(s) : s;
    this.scale = scale;
    this.canvas.style.width = `${Math.floor(this.W * scale)}px`;
    this.canvas.style.height = `${Math.floor(this.H * scale)}px`;
  }

  resize() {
    if (this.twin) this._fit();
  }

  _tileAt(e) {
    if (!this.twin) return null;
    const r = this.canvas.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * this.W;
    const y = ((e.clientY - r.top) / r.height) * this.H;
    const c = Math.floor(x / TILE) - (L + 1);
    const rr = Math.floor(y / TILE) - GY0;
    if (c < 0 || rr < 0 || c >= this.cols || rr >= this.rows) return { block: -1 };
    const k = rr * this.cols + c;
    return { c, r: rr, k, block: this.twin.grid.cell[k], px: e.clientX - r.left, py: e.clientY - r.top };
  }

  _hover(e) {
    const t = this._tileAt(e);
    this.hoverTile = t && t.block >= 0 ? t : null;
    this.onHover(this.hoverTile);
  }

  // ---- state lookup -----------------------------------------------------------
  cellState(k, day = this.day) {
    const g = this.twin.grid;
    const bi = g.cell[k];
    if (bi < 0 || !this.real) return null;
    const b = this.twin.blocks[bi];
    const res = this.real.blocks[bi] && this.real.blocks[bi][g.cellClass[k]];
    if (!res) return null;
    const D = res.daily;
    const d = Math.min(day, D.stage.length - 1);
    const stress = Math.max(1 - Math.min(D.fwater[d], D.fheat[d]), (1 - D.fn[d]) * 0.6);
    return {
      block: b,
      result: res,
      crop: b.crop.sprite,
      phase: D.phase[d],
      stage: D.stage[d],
      cover: Math.min(1, D.fsolar[d] / Math.max(0.3, b.crop.fsolmax) + (D.canopyLoss[d] > 0 ? D.canopyLoss[d] * 0.5 : 0)),
      fsolar: D.fsolar[d],
      stress: Math.min(1, stress),
      sev: D.sev[d],
      loss: D.canopyLoss[d],
      wfrac: D.wfrac[d],
      irr: D.irr[d],
      spray: D.spray[d],
      yieldDM: D.yieldDM[d],
      finalYieldDM: res.yieldDM,
    };
  }

  // ---- drawing ----------------------------------------------------------------
  _background(month, dryness, snow) {
    const key = `${month}|${Math.round(dryness * 4)}|${snow > 5 ? 1 : 0}`;
    if (key === this.bgKey) return;
    this.bgKey = key;
    const ctx = this.bg.getContext('2d');
    let grass = GRASS_BY_MONTH[month];
    if (month >= 4 && month <= 8) grass = mix(grass, [176, 160, 92], dryness * 0.8);
    const W = this.W / TILE, H = this.H / TILE;
    for (let ty = 0; ty < H; ty++)
      for (let tx = 0; tx < W; tx++) {
        const v = hash3(tx, ty, 1);
        ctx.fillStyle = rgb(mix(grass, [0, 0, 0], 0.04 + v * 0.06));
        ctx.fillRect(tx * TILE, ty * TILE, TILE, TILE);
        for (let k = 0; k < 6; k++) {
          const x = Math.floor(hash3(tx, ty, k + 10) * 16), y = Math.floor(hash3(tx, ty, k + 20) * 16);
          ctx.fillStyle = rgb(mix(grass, k % 2 ? [255, 255, 200] : [20, 60, 20], 0.18));
          ctx.fillRect(tx * TILE + x, ty * TILE + y, 1, 2);
        }
        if (v > 0.93 && month >= 3 && month <= 8) {
          ctx.fillStyle = v > 0.965 ? '#f2e863' : '#f4f1f8';
          ctx.fillRect(tx * TILE + 6, ty * TILE + 7, 2, 2);
        }
      }
    this._path(ctx);
    this._farmstead(ctx, month);
    this._fence(ctx);
    if (snow > 5) {
      ctx.fillStyle = 'rgba(245,248,255,0.78)';
      for (let ty = 0; ty < H; ty++)
        for (let tx = 0; tx < W; tx++) {
          const inField = tx >= L + 1 && tx < L + 1 + this.cols && ty >= GY0 && ty < GY0 + this.rows;
          if (!inField) ctx.fillRect(tx * TILE, ty * TILE, TILE, TILE);
        }
    }
  }

  _path(ctx) {
    const gateY = GY0 + Math.floor(this.rows / 2);
    const sand = [217, 192, 138];
    const tile = (tx, ty) => {
      ctx.fillStyle = rgb(sand);
      ctx.fillRect(tx * TILE, ty * TILE, TILE, TILE);
      for (let k = 0; k < 5; k++) {
        ctx.fillStyle = rgb(mix(sand, [120, 90, 50], 0.3));
        ctx.fillRect(tx * TILE + Math.floor(hash3(tx, ty, k) * 15), ty * TILE + Math.floor(hash3(ty, tx, k) * 15), 2, 1);
      }
    };
    for (let ty = 5; ty <= gateY; ty++) tile(3, ty);
    for (let tx = 3; tx <= L; tx++) tile(tx, gateY);
    this.pathPts = [[3, 5], [3, gateY], [L, gateY], [L + 0.4, gateY], [L, gateY], [3, gateY]];
  }

  _farmstead(ctx, month) {
    const T = TILE;
    // house
    const hx = 1 * T, hy = 1 * T;
    ctx.fillStyle = '#d9b88f'; ctx.fillRect(hx, hy + 22, 5 * T, 42);
    ctx.fillStyle = '#b89568'; for (let y = hy + 26; y < hy + 64; y += 5) ctx.fillRect(hx, y, 5 * T, 1);
    ctx.fillStyle = '#b5452f'; for (let i = 0; i < 12; i++) ctx.fillRect(hx - 4 + i, hy + 22 - i * 2, 5 * T + 8 - i * 2, 2);
    ctx.fillStyle = '#8f3220'; for (let i = 0; i < 12; i += 3) ctx.fillRect(hx - 4 + i, hy + 22 - i * 2, 5 * T + 8 - i * 2, 1);
    ctx.fillStyle = '#6b3e1f'; ctx.fillRect(hx + 34, hy + 44, 12, 20);
    ctx.fillStyle = '#e8c062'; ctx.fillRect(hx + 43, hy + 54, 2, 2);
    for (const wx of [hx + 10, hx + 58]) {
      ctx.fillStyle = '#5a3a1e'; ctx.fillRect(wx - 1, hy + 35, 14, 12);
      ctx.fillStyle = '#8fd0f0'; ctx.fillRect(wx, hy + 36, 12, 10);
      ctx.fillStyle = '#5a3a1e'; ctx.fillRect(wx + 5, hy + 36, 2, 10); ctx.fillRect(wx, hy + 40, 12, 2);
    }
    ctx.fillStyle = '#7a7a7a'; ctx.fillRect(hx + 60, hy - 2, 8, 12);
    // barn
    const by = Math.min(7, Math.max(6, this.rows - 6)) * T;
    ctx.fillStyle = '#a8322a'; ctx.fillRect(T, by + 12, 4 * T, 40);
    ctx.fillStyle = '#7d221c'; for (let x = T; x < 5 * T; x += 6) ctx.fillRect(x, by + 12, 1, 40);
    ctx.fillStyle = '#5b5b5b'; for (let i = 0; i < 10; i++) ctx.fillRect(T - 2 + i * 1, by + 12 - i, 4 * T + 4 - i * 2, 1);
    ctx.fillStyle = '#f2ead8'; ctx.fillRect(T + 20, by + 28, 24, 24);
    ctx.fillStyle = '#a8322a'; ctx.fillRect(T + 22, by + 30, 20, 22);
    ctx.fillStyle = '#f2ead8';
    for (let i = 0; i < 20; i++) { ctx.fillRect(T + 22 + i, by + 30 + i, 2, 2); ctx.fillRect(T + 40 - i, by + 30 + i, 2, 2); }
    // silo
    const sx = 5.5 * T;
    ctx.fillStyle = '#b9bcc0'; ctx.fillRect(sx, by - 6, 20, 58);
    ctx.fillStyle = '#9a9ea3'; for (let y = by - 2; y < by + 52; y += 6) ctx.fillRect(sx, y, 20, 1);
    ctx.fillStyle = '#d8dadc'; ctx.fillRect(sx + 3, by - 6, 3, 58);
    ctx.fillStyle = '#7b8086'; ctx.beginPath(); ctx.arc(sx + 10, by - 6, 10, Math.PI, 0); ctx.fill();
    // pond
    const py = (GY0 + this.rows - 2) * T;
    if (py > by + 60) {
      ctx.fillStyle = '#7a6a48';
      ctx.beginPath(); ctx.ellipse(3.5 * T, py, 44, 18, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#3d7fd6';
      ctx.beginPath(); ctx.ellipse(3.5 * T, py, 41, 15, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#6fa8ec'; ctx.fillRect(3.5 * T - 20, py - 6, 14, 1); ctx.fillRect(3.5 * T + 6, py + 3, 10, 1);
      ctx.fillStyle = '#4f9a3c'; ctx.fillRect(3.5 * T + 18, py - 4, 4, 3); ctx.fillRect(3.5 * T - 26, py + 4, 4, 3);
      this.pond = { x: 3.5 * T, y: py };
    } else this.pond = null;
    // trees
    const fallCols = [[214, 140, 52], [190, 80, 40], [222, 186, 70]];
    const spots = [[7.2, 1.2], [0.2, 5.4], [7.6, 5.2], [6.8, (GY0 + this.rows) - 0.6], [0.3, (GY0 + this.rows) - 0.4]];
    spots.forEach(([tx, ty], i) => {
      const x = tx * T, y = ty * T;
      if (y > this.H - 8) return;
      ctx.fillStyle = '#6b4423'; ctx.fillRect(x + 6, y + 8, 4, 10);
      let leaf = [52, 120, 48];
      if (month === 9) leaf = fallCols[i % 3];
      if (month === 10) leaf = mix(fallCols[i % 3], [120, 90, 60], 0.5);
      if (month <= 2) leaf = [110, 120, 80];
      ctx.fillStyle = rgb(leaf); ctx.beginPath(); ctx.arc(x + 8, y + 4, 9, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = rgb(mix(leaf, [255, 255, 255], 0.2)); ctx.fillRect(x + 3, y - 1, 4, 3);
      ctx.fillStyle = rgb(mix(leaf, [0, 0, 0], 0.25)); ctx.fillRect(x + 9, y + 7, 6, 3);
    });
    // weather station
    const wx = 7 * T + 8, wy = 3 * T;
    ctx.fillStyle = '#d8d8d8'; ctx.fillRect(wx, wy, 2, 20);
    ctx.fillStyle = '#f4f4f4'; ctx.fillRect(wx - 5, wy + 6, 12, 7);
    ctx.fillStyle = '#9a9a9a'; ctx.fillRect(wx - 5, wy + 8, 12, 1); ctx.fillRect(wx - 5, wy + 10, 12, 1);
    this.station = { x: wx, y: wy };
  }

  _fence(ctx) {
    const x0 = L * TILE + 8, y0 = (GY0 - 1) * TILE + 8;
    const x1 = (L + 1 + this.cols) * TILE + 8, y1 = (GY0 + this.rows) * TILE + 8;
    const gateY = (GY0 + Math.floor(this.rows / 2)) * TILE;
    ctx.fillStyle = '#9b6b3e';
    ctx.fillRect(x0, y0, x1 - x0, 2);
    ctx.fillRect(x0, y1, x1 - x0, 2);
    ctx.fillRect(x1, y0, 2, y1 - y0 + 2);
    ctx.fillRect(x0, y0, 2, gateY - y0 - 4);
    ctx.fillRect(x0, gateY + TILE + 4, 2, y1 - gateY - TILE - 2);
    ctx.fillStyle = '#6b4423';
    for (let x = x0; x <= x1; x += TILE) { ctx.fillRect(x - 1, y0 - 3, 3, 7); ctx.fillRect(x - 1, y1 - 3, 3, 7); }
    for (let y = y0; y <= y1; y += TILE) {
      ctx.fillRect(x1 - 1, y - 3, 3, 7);
      if (y < gateY - 4 || y > gateY + TILE + 4) ctx.fillRect(x0 - 1, y - 3, 3, 7);
    }
  }

  _soil(ctx, x, y, wfrac, k) {
    const dry = [176, 136, 88], mid = [138, 92, 52], wet = [94, 60, 34];
    const col = wfrac < 0.5 ? mix(dry, mid, Math.max(0, wfrac) / 0.5) : mix(mid, wet, Math.min(1, (wfrac - 0.5) / 0.5));
    ctx.fillStyle = rgb(col);
    ctx.fillRect(x, y, TILE, TILE);
    ctx.fillStyle = rgb(mix(col, [0, 0, 0], 0.18));
    for (let ry = 3; ry < 16; ry += 5) ctx.fillRect(x, y + ry, TILE, 1);
    if (wfrac < 0.22) {
      ctx.fillStyle = rgb(mix(col, [70, 40, 20], 0.5));
      const a = Math.floor(hash3(k, 1, 2) * 10);
      ctx.fillRect(x + a, y + 4, 1, 4); ctx.fillRect(x + a + 1, y + 7, 3, 1); ctx.fillRect(x + a + 4, y + 8, 1, 3);
    }
    if (wfrac > 1.08) {
      ctx.fillStyle = 'rgba(80,140,210,0.75)';
      ctx.fillRect(x + 3, y + 9, 8, 3);
      ctx.fillStyle = 'rgba(180,215,250,0.8)';
      ctx.fillRect(x + 5, y + 9, 3, 1);
    }
  }

  draw(now = performance.now()) {
    if (!this.twin) return;
    const ctx = this.ctx;
    const t = (now - this.t0) / 1000;
    const wx = this.real ? this.real.weather[Math.min(this.day, this.real.weather.length - 1)] : null;
    const month = wx ? Number(wx.date.slice(5, 7)) - 1 : 6;
    const snow = this.real ? this.real.snow[this.day] || 0 : 0;
    const dryness = this.real ? Math.max(0, Math.min(1, 1 - this.real.farmWfrac[this.day] / 0.6)) : 0;
    this._background(month, dryness, snow);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.bg, 0, 0);

    const g = this.twin.grid;
    const frame = Math.sin(t * 2.2) > 0.3 ? 1 : 0;
    const irrigating = new Set();
    const spraying = new Set();
    for (let r = 0; r < this.rows; r++)
      for (let c = 0; c < this.cols; c++) {
        const k = r * this.cols + c;
        if (g.cell[k] < 0) continue;
        const x = (L + 1 + c) * TILE, y = (GY0 + r) * TILE;
        const st = this.cellState(k);
        this._soil(ctx, x, y, st ? st.wfrac : 0.7, k);
        if (snow > 5 && (!st || st.phase !== 1)) {
          ctx.fillStyle = 'rgba(245,248,255,0.85)';
          ctx.fillRect(x, y, TILE, TILE);
          continue;
        }
        if (!st) continue;
        if (st.irr > 0) irrigating.add(k);
        if (st.spray) spraying.add(k);
        const localFrame = (frame + ((c + r) % 3 === 0 ? 1 : 0)) % 2;
        const spr = cropSprite({ crop: st.crop, phase: st.phase, stage: st.stage, cover: st.cover, stress: st.stress, sev: st.sev, loss: st.loss, frame: localFrame, variant: (c * 7 + r * 3) % 3 });
        ctx.drawImage(spr, x, y);
      }

    this._outlines(ctx, t);
    this._labels(ctx);
    this._actors(ctx, t, irrigating, spraying);
    if (wx) this._weatherFx(ctx, t, wx);
    if (this.hoverTile) {
      const x = (L + 1 + this.hoverTile.c) * TILE, y = (GY0 + this.hoverTile.r) * TILE;
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y + 0.5, TILE - 1, TILE - 1);
    }
  }

  _outlines(ctx, t) {
    const g = this.twin.grid;
    const at = (c, r) => (c < 0 || r < 0 || c >= this.cols || r >= this.rows ? -1 : g.cell[r * this.cols + c]);
    for (let r = 0; r < this.rows; r++)
      for (let c = 0; c < this.cols; c++) {
        const b = at(c, r);
        if (b < 0) continue;
        const x = (L + 1 + c) * TILE, y = (GY0 + r) * TILE;
        const sel = b === this.selected;
        const dash = sel ? (Math.floor(t * 6) + c + r) % 2 === 0 : true;
        ctx.fillStyle = sel ? (dash ? '#ffe45c' : '#c0791a') : 'rgba(60,35,15,0.55)';
        const w = sel ? 2 : 1;
        if (at(c, r - 1) !== b) ctx.fillRect(x, y, TILE, w);
        if (at(c, r + 1) !== b) ctx.fillRect(x, y + TILE - w, TILE, w);
        if (at(c - 1, r) !== b) ctx.fillRect(x, y, w, TILE);
        if (at(c + 1, r) !== b) ctx.fillRect(x + TILE - w, y, w, TILE);
      }
  }

  _labels(ctx) {
    ctx.font = "8px 'Silkscreen', monospace";
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    this.labels.forEach((l, i) => {
      const x = Math.round((L + 1 + l.x + 0.5) * TILE);
      const y = Math.round((GY0 + l.y + 0.5) * TILE);
      const text = l.name.toUpperCase();
      const w = Math.ceil(ctx.measureText(text).width) + 6;
      ctx.fillStyle = i === this.selected ? 'rgba(255,228,92,0.92)' : 'rgba(40,24,12,0.72)';
      ctx.fillRect(x - w / 2, y - 6, w, 11);
      ctx.fillStyle = i === this.selected ? '#3b2412' : '#f8ecd0';
      ctx.fillText(text, x, y);
    });
  }

  _actors(ctx, t, irrigating, spraying) {
    // farmer walking the lane
    if (this.pathPts) {
      const pts = this.pathPts;
      const segs = [];
      let total = 0;
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        segs.push({ a, b, len });
        total += len;
      }
      let d = (t * 1.2) % total;
      let pos = pts[0];
      let dir = 1;
      for (const s of segs) {
        if (d <= s.len) {
          const f = s.len ? d / s.len : 0;
          pos = [s.a[0] + (s.b[0] - s.a[0]) * f, s.a[1] + (s.b[1] - s.a[1]) * f];
          dir = s.b[0] >= s.a[0] ? 1 : -1;
          break;
        }
        d -= s.len;
      }
      const fx = Math.round(pos[0] * TILE + 4), fy = Math.round(pos[1] * TILE - 4);
      const step = Math.floor(t * 6) % 2;
      ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(fx + 1, fy + 15, 7, 2);
      ctx.fillStyle = '#e6c35c'; ctx.fillRect(fx, fy + 1, 9, 2); ctx.fillRect(fx + 2, fy - 1, 5, 2);
      ctx.fillStyle = '#f1c7a1'; ctx.fillRect(fx + 2, fy + 3, 5, 3);
      ctx.fillStyle = '#3b2412'; ctx.fillRect(fx + (dir > 0 ? 5 : 3), fy + 4, 1, 1);
      ctx.fillStyle = '#c94b3a'; ctx.fillRect(fx + 2, fy + 6, 5, 3);
      ctx.fillStyle = '#3a5fa8'; ctx.fillRect(fx + 2, fy + 9, 5, 3);
      ctx.fillRect(fx + 2, fy + 12, 2, 2 + step); ctx.fillRect(fx + 5, fy + 12, 2, 3 - step);
    }
    // irrigation: water arcs; spraying: drifting mist
    for (const k of irrigating) {
      const c = k % this.cols, r = Math.floor(k / this.cols);
      if ((c + r) % 2) continue;
      const x = (L + 1 + c) * TILE, y = (GY0 + r) * TILE;
      for (let i = 0; i < 4; i++) {
        const ph = (t * 2 + i / 4 + c * 0.1) % 1;
        ctx.fillStyle = 'rgba(150,200,255,0.85)';
        ctx.fillRect(x + 8 + Math.round(Math.cos(i * 1.6) * ph * 8), y + 8 - Math.round(Math.sin(ph * Math.PI) * 6), 1, 1);
      }
    }
    for (const k of spraying) {
      const c = k % this.cols, r = Math.floor(k / this.cols);
      const x = (L + 1 + c) * TILE, y = (GY0 + r) * TILE;
      ctx.fillStyle = 'rgba(235,245,255,0.45)';
      ctx.fillRect(x + ((t * 20 + c * 5) % 12), y + 2 + ((r * 3) % 8), 4, 2);
    }
  }

  _weatherFx(ctx, t, w) {
    const cloudiness = w.ra ? Math.max(0, Math.min(1, 1 - w.srad / (0.75 * w.ra))) : 0.3;
    // cloud shadows
    ctx.fillStyle = `rgba(30,40,60,${0.05 + cloudiness * 0.12})`;
    const n = Math.round(1 + cloudiness * 4);
    for (let i = 0; i < n; i++) {
      const cl = this.clouds[i];
      const x = ((cl.x + t * 12) % (this.W + 200)) - 100;
      for (let j = -cl.r; j < cl.r; j += 4) {
        const h = Math.sqrt(cl.r * cl.r - j * j) * 0.5;
        ctx.fillRect(Math.round(x + j), Math.round(cl.y - h), 4, Math.round(h * 2));
      }
    }
    const tmean = (w.tmax + w.tmin) / 2;
    if (w.prcp > 0.5) {
      ctx.fillStyle = `rgba(30,40,70,${Math.min(0.28, 0.08 + w.prcp / 120)})`;
      ctx.fillRect(0, 0, this.W, this.H);
      const count = Math.min(420, 50 + w.prcp * 10);
      const snowing = tmean < 0.5;
      for (let i = 0; i < count; i++) {
        const sx = hash3(i, 3, 3) * this.W;
        const sp = snowing ? 18 : 160;
        const y = (hash3(i, 4, 4) * this.H + t * sp) % this.H;
        const x = (sx + (snowing ? Math.sin(t + i) * 4 : -y * 0.25)) % this.W;
        if (snowing) {
          ctx.fillStyle = 'rgba(255,255,255,0.9)';
          ctx.fillRect(x, y, 2, 2);
        } else {
          ctx.fillStyle = 'rgba(190,215,255,0.75)';
          ctx.fillRect(x, y, 1, 4);
        }
      }
    } else if (w.tmax >= 31) {
      ctx.fillStyle = `rgba(255,150,40,${Math.min(0.16, (w.tmax - 30) * 0.025)})`;
      ctx.fillRect(0, 0, this.W, this.H);
      ctx.fillStyle = 'rgba(255,240,200,0.12)';
      for (let y = 0; y < this.H; y += 6) ctx.fillRect(Math.sin(t * 3 + y) * 2, y, this.W, 1);
    }
    if (w.tmin <= 0 && w.prcp <= 0.5) {
      ctx.fillStyle = 'rgba(220,235,255,0.35)';
      for (let i = 0; i < 500; i++) ctx.fillRect(hash3(i, 9, 1) * this.W, hash3(i, 9, 2) * this.H, 1, 1);
    }
    if (this.real && this.real.hailDays && this.real.hailDays.has(this.day)) {
      ctx.fillStyle = '#ffffff';
      for (let i = 0; i < 160; i++) {
        const y = (hash3(i, 5, 5) * this.H + t * 220) % this.H;
        ctx.fillRect(hash3(i, 6, 6) * this.W, y, 2, 2);
      }
    }
  }
}

export const LAYOUT = { L, GY0, TILE };
