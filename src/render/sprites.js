// Procedural 16x16 pixel sprites. Nothing is loaded from disk: every tile is painted from
// the simulated state (growth stage, canopy cover, stress, disease, canopy loss), so the
// picture is a faithful readout of the model, not decoration.

export const TILE = 16;

const C = {
  leaf: [79, 168, 61], leafDark: [47, 122, 43], leafHi: [127, 207, 79],
  stress: [201, 181, 68], stressDark: [160, 138, 46],
  dead: [139, 106, 58], deadDark: [107, 79, 42],
  stalk: [96, 150, 58], tassel: [232, 211, 106], husk: [190, 210, 120], silk: [140, 80, 40],
  gold: [217, 180, 74], goldDark: [176, 140, 52], tan: [200, 169, 106],
  pod: [120, 140, 70], flowerW: [245, 245, 235], flowerL: [190, 160, 230],
  tomGreen: [120, 170, 70], tomRed: [214, 64, 47], tomOrange: [230, 140, 50],
  wood: [122, 82, 48], woodDark: [86, 56, 32], wire: [150, 150, 150],
  grapeG: [150, 190, 90], grapeP: [91, 42, 110], grapeP2: [120, 66, 140],
  spot: [107, 63, 30], mildew: [222, 222, 205], stubble: [196, 170, 110],
};

const rgb = (c) => `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`;
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

// health 0 = vigorous, 1 = dead
function leafColor(stress, dark = false) {
  const base = dark ? C.leafDark : C.leaf;
  if (stress <= 0.5) return mix(base, dark ? C.stressDark : C.stress, stress / 0.5);
  return mix(dark ? C.stressDark : C.stress, dark ? C.deadDark : C.dead, (stress - 0.5) / 0.5);
}

function hash3(a, b, c) {
  let h = (a * 73856093) ^ (b * 19349663) ^ (c * 83492791);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

class Painter {
  constructor(ctx, seed, loss) {
    this.ctx = ctx;
    this.seed = seed;
    this.loss = loss;
    this.leafPx = [];
  }
  px(x, y, col) {
    if (x < 0 || y < 0 || x > 15 || y > 15) return;
    this.ctx.fillStyle = rgb(col);
    this.ctx.fillRect(x, y, 1, 1);
  }
  leaf(x, y, col) {
    if (x < 0 || y < 0 || x > 15 || y > 15) return;
    // hail / frost: knock out a deterministic share of leaf pixels
    if (this.loss > 0 && hash3(x, y, this.seed) < this.loss * 0.85) {
      if (hash3(y, x, this.seed + 1) < 0.35) this.px(x, y, C.dead);
      return;
    }
    this.px(x, y, col);
    this.leafPx.push([x, y]);
  }
  spots(sev, mildew) {
    const n = Math.round(sev * this.leafPx.length * 0.7);
    for (let i = 0; i < n; i++) {
      const p = this.leafPx[Math.floor(hash3(i, this.seed, 7) * this.leafPx.length)];
      if (p) this.px(p[0], p[1], mildew && i % 2 ? C.mildew : C.spot);
    }
  }
}

const DRAW = {
  corn(p, s) {
    const g = Math.min(1, s.stage / 0.55);
    const dry = Math.max(0, (s.stage - 0.85) / 0.15);
    for (const [x0, phase] of [[4, 0], [11, 1]]) {
      const h = Math.round(2 + 12 * g);
      const top = 15 - h;
      const stalkCol = mix(C.stalk, C.tan, dry);
      for (let y = 15; y > top; y--) p.px(x0, y, stalkCol);
      const leafLen = Math.max(1, Math.round(1 + 4 * s.cover));
      for (let k = 0, y = 14; y > top + 1; y -= 2.5, k++) {
        const yy = Math.round(y);
        const dir = (k + phase) % 2 ? 1 : -1;
        const len = Math.max(1, leafLen - (yy < top + 4 ? 2 : 0));
        const col = mix(leafColor(s.stress, false), C.tan, dry);
        const dark = mix(leafColor(s.stress, true), C.tan, dry);
        const sway = s.frame && yy < 9 ? dir : 0;
        for (let i = 1; i <= len; i++) {
          const lift = i <= 2 ? -i + 1 : i - 3; // rises then droops
          p.leaf(x0 + dir * i + sway, yy - 1 + lift, col);
          if (i < len) p.leaf(x0 + dir * i + sway, yy + lift, dark);
        }
      }
      if (s.stage > 0.5) {
        p.px(x0, top, C.tassel);
        p.px(x0, top - 1 < 0 ? 0 : top - 1, C.tassel);
        p.px(x0 - 1, top + 1, C.tassel);
        p.px(x0 + 1, top + 1, C.tassel);
      }
      if (s.stage > 0.6) {
        const ey = 15 - Math.round(h * 0.5);
        const ex = x0 + (phase ? -1 : 1);
        const huskCol = mix(C.husk, C.tan, dry);
        p.px(ex, ey, huskCol);
        p.px(ex, ey + 1, huskCol);
        p.px(ex, ey + 2, mix(huskCol, [0, 0, 0], 0.15));
        p.px(ex, ey - 1, C.silk);
      }
    }
  },
  soybean(p, s) {
    const sen = Math.max(0, (s.stage - 0.85) / 0.15);
    for (const [cx, cy0] of [[4, 0], [11, 1]]) {
      const r = 1 + 3.4 * s.cover;
      const cy = 15 - r + cy0 * 0.5;
      for (let y = Math.floor(cy - r); y <= 15; y++)
        for (let x = Math.floor(cx - r - 1); x <= cx + r + 1; x++) {
          const d = ((x - cx) / (r + 0.6)) ** 2 + ((y - cy) / (r + 0.2)) ** 2;
          if (d > 1) continue;
          const dark = d > 0.55 || y > cy + r * 0.4;
          let col = leafColor(Math.max(s.stress, sen * 0.7), dark);
          if (sen > 0.6) col = mix(col, C.dead, sen - 0.6);
          if (d < 0.2 && y < cy) col = mix(col, C.leafHi, 0.5 * (1 - s.stress));
          if (sen > 0.8 && hash3(x, y, 3) < sen - 0.6) continue; // leaf drop
          p.leaf(x + (s.frame && y < cy ? 1 : 0), y, col);
        }
      if (s.stage > 0.6) for (let k = 0; k < 4; k++) p.px(cx - 2 + k, Math.round(cy + 1 + (k % 2)), sen > 0.3 ? C.goldDark : C.pod);
    }
  },
  wheat(p, s) {
    const g = Math.min(1, (s.stage + 0.25) / 0.6);
    const ripe = Math.max(0, (s.stage - 0.65) / 0.3);
    for (const x0 of [1, 4, 7, 10, 13]) {
      const h = Math.round(2 + 10 * g * (0.8 + 0.2 * hash3(x0, 1, p.seed)));
      const col = mix(leafColor(s.stress, x0 % 2 === 1), C.gold, ripe);
      const sway = s.frame && h > 6 ? 1 : 0;
      for (let y = 15; y > 15 - h; y--) p.leaf(x0 + (y < 15 - h / 2 ? sway : 0), y, col);
      p.leaf(x0 + 1, 15 - Math.round(h * 0.4), col);
      if (s.stage > 0.45) {
        const hc = mix(C.husk, C.gold, ripe);
        for (let k = 0; k < 3; k++) p.px(x0 + sway, 15 - h - k, hc);
        p.px(x0 + sway + 1, 15 - h - 1, mix(hc, C.goldDark, 0.4));
      }
    }
  },
  potato(p, s) {
    const sen = Math.max(0, (s.stage - 0.85) / 0.15);
    // hilled rows
    for (let x = 0; x < 16; x++) p.px(x, 14, [110, 74, 44]);
    const r = 1.5 + 3.6 * s.cover;
    for (const cx of [4, 12]) {
      const cy = 14 - r * 0.7;
      for (let y = Math.floor(cy - r); y <= 14; y++)
        for (let x = Math.floor(cx - r - 1); x <= cx + r + 1; x++) {
          const d = ((x - cx) / (r + 1)) ** 2 + ((y - cy) / (r * 0.8)) ** 2;
          if (d > 1) continue;
          if (sen > 0.5 && hash3(x, y, 9) < sen - 0.3) continue;
          let col = leafColor(Math.max(s.stress, sen * 0.8), d > 0.5);
          p.leaf(x, y, col);
        }
      if (s.stage > 0.38 && s.stage < 0.62) {
        p.px(cx - 1, Math.round(cy - r + 1), C.flowerW);
        p.px(cx + 1, Math.round(cy - r + 2), C.flowerL);
      }
    }
  },
  tomato(p, s) {
    const g = Math.min(1, (s.stage + 0.1) / 0.6);
    const h = Math.round(4 + 9 * g);
    for (let y = 2; y <= 15; y++) p.px(8, y, C.wood);
    for (let y = 15; y > 15 - h; y--) {
      const w = Math.round((1 + 2.6 * s.cover) * (0.6 + 0.4 * Math.sin((y / h) * Math.PI)));
      for (let x = 8 - w; x <= 8 + w; x++) if (x !== 8 || y % 3 === 0) p.leaf(x + (s.frame && y < 8 ? 1 : 0), y, leafColor(s.stress, (x + y) % 3 === 0));
    }
    if (s.stage > 0.55) {
      const ripe = Math.min(1, (s.stage - 0.7) / 0.2);
      const spots = [[6, 9], [10, 11], [7, 12], [9, 7], [11, 9]];
      spots.forEach(([x, y], k) => {
        const col = ripe > 0 && k <= ripe * 5 ? (k % 2 ? C.tomRed : C.tomOrange) : C.tomGreen;
        p.px(x, y, col);
        p.px(x + 1, y, col);
      });
    }
  },
  grape(p, s) {
    // trellis: wire runs across every tile so rows read as continuous
    for (let x = 0; x < 16; x++) p.px(x, 8, C.wire);
    if (s.variant === 0) for (let y = 3; y <= 15; y++) p.px(1, y, C.woodDark);
    for (let y = 7; y <= 15; y++) p.px(9, y, C.wood); // trunk
    const fall = s.phase >= 2 ? 1 : Math.max(0, (s.stage - 0.95) / 0.1);
    const cover = Math.max(s.cover, s.phase >= 2 ? 0.6 : 0);
    // vertically shoot-positioned hedge: a band of foliage above the fruiting wire
    for (let y = 0; y <= 9; y++)
      for (let x = 0; x < 16; x++) {
        const edge = y < 2 || y > 8 ? 0.35 : 0;
        if (hash3(x, y, p.seed) > 0.12 + 0.95 * cover - edge) continue;
        let col = leafColor(s.stress, hash3(x, y, p.seed + 5) < 0.3 || y > 7);
        if (y < 3 && (x + y) % 3 === 0) col = mix(col, C.leafHi, 0.4 * (1 - s.stress));
        if (fall) col = mix(col, (x + y) % 2 ? [214, 170, 60] : [190, 110, 50], fall);
        p.leaf(x + (s.frame && y < 3 ? 1 : 0), y, col);
      }
    if (s.stage > 0.45 && s.phase < 3) {
      const ver = Math.min(1, Math.max(0, (s.stage - 0.65) / 0.15));
      const col = mix(C.grapeG, C.grapeP, ver);
      const col2 = mix(C.grapeG, C.grapeP2, ver);
      for (const cx of [4, 12]) {
        p.px(cx, 9, col); p.px(cx + 1, 9, col2); p.px(cx - 1, 9, col2);
        p.px(cx, 10, col2); p.px(cx + 1, 10, col);
        p.px(cx, 11, col);
      }
    }
  },
};

const cache = new Map();

/**
 * Get a cached sprite canvas for a cell state.
 * st = {crop, stage, cover, stress, sev, loss, phase, frame, variant}
 */
export function cropSprite(st) {
  const q = (v, n) => Math.max(0, Math.min(n, Math.round(v * n)));
  const key = `${st.crop}|${st.phase}|${q(st.stage, 24)}|${q(st.cover, 8)}|${q(st.stress, 6)}|${q(st.sev, 8)}|${q(st.loss, 4)}|${st.frame}|${st.variant}`;
  let c = cache.get(key);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = TILE;
  c.height = TILE;
  const ctx = c.getContext('2d');
  const seed = st.variant * 31 + 7;
  const p = new Painter(ctx, seed, st.loss);
  const s = { ...st, stage: q(st.stage, 24) / 24, cover: q(st.cover, 8) / 8, stress: q(st.stress, 6) / 6, sev: q(st.sev, 8) / 8 };
  if (st.phase === 3 && st.crop !== 'grape') {
    for (let k = 0; k < 10; k++) p.px(Math.floor(hash3(k, 4, seed) * 16), 9 + Math.floor(hash3(k, 5, seed) * 7), C.stubble);
  } else if (st.phase >= 1 || st.crop === 'grape') {
    (DRAW[st.crop] || DRAW.corn)(p, s);
    p.spots(s.sev, st.crop === 'grape' || st.crop === 'potato');
  }
  if (cache.size > 6000) cache.clear();
  cache.set(key, c);
  return c;
}

export function clearSpriteCache() {
  cache.clear();
}

export { rgb, mix, hash3, C as COLORS };
