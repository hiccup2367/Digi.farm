// Ensemble band chart: median line with a P10-P90 band, a marker for the current day,
// and a crosshair tooltip. One series per chart; the title names it.

import { prettyDate } from '../engine/dates.js';

const INK = '#3b2a1a';
const INK2 = '#6e5639';
const GRID = 'rgba(80,55,30,0.14)';
const SERIES = '#2a78d6';
const BAND = 'rgba(42,120,214,0.20)';
const NOW = '#c0791a';

export class BandChart {
  constructor(host, { title, unit = '', fmt = (v) => v.toFixed(1), yMin = null, yMax = null, scale = 1 }) {
    this.host = host;
    this.opts = { title, unit, fmt, yMin, yMax, scale };
    host.classList.add('chart');
    host.innerHTML = `<div class="chart-title">${title}${unit ? ` <span class="chart-unit">(${unit})</span>` : ''}</div><div class="chart-body"><canvas></canvas><div class="chart-tip" hidden></div></div>`;
    this.canvas = host.querySelector('canvas');
    this.tip = host.querySelector('.chart-tip');
    this.canvas.addEventListener('mousemove', (e) => this._hover(e));
    this.canvas.addEventListener('mouseleave', () => {
      this.hoverIdx = null;
      this.tip.hidden = true;
      this.draw();
    });
    this.hoverIdx = null;
  }

  setData(dates, band, cursor, range = null) {
    this.dates = dates;
    this.band = band;
    this.cursor = cursor;
    this.range = range; // [i0, i1] visible window
    this.draw();
  }

  setCursor(i) {
    this.cursor = i;
    this.draw();
  }

  _geom() {
    const dpr = window.devicePixelRatio || 1;
    const w = this.canvas.clientWidth || 300;
    const h = this.canvas.clientHeight || 120;
    if (this.canvas.width !== Math.round(w * dpr)) {
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
    }
    return { w, h, dpr, pl: 40, pr: 8, pt: 6, pb: 18 };
  }

  draw() {
    if (!this.band) return;
    const { w, h, dpr, pl, pr, pt, pb } = this._geom();
    const ctx = this.canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const [i0, i1] = this.range || [0, this.dates.length - 1];
    const sc = this.opts.scale;
    let lo = this.opts.yMin, hi = this.opts.yMax;
    if (lo == null || hi == null) {
      let mn = Infinity, mx = -Infinity;
      for (let i = i0; i <= i1; i++) {
        mn = Math.min(mn, this.band.p10[i] * sc);
        mx = Math.max(mx, this.band.p90[i] * sc);
      }
      if (lo == null) lo = Math.min(0, mn);
      if (hi == null) hi = mx > lo ? mx : lo + 1;
    }
    // "nice" ticks: steps of 1, 2 or 5 x 10^k
    const raw = (hi - lo) / 3;
    const mag = Math.pow(10, Math.floor(Math.log10(raw || 1)));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((v) => v >= raw) || 10 * mag;
    hi = Math.max(hi, Math.ceil((hi - 1e-9) / step) * step);
    lo = Math.floor(lo / step) * step;
    const dec = step >= 1 ? 0 : Math.min(3, Math.ceil(-Math.log10(step)));
    const tickFmt = (v) => v.toFixed(dec);
    const X = (i) => pl + ((i - i0) / Math.max(1, i1 - i0)) * (w - pl - pr);
    const Y = (v) => pt + (1 - (v - lo) / (hi - lo)) * (h - pt - pb);

    ctx.font = "13px 'VT323', monospace";
    ctx.fillStyle = INK2;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let v = lo; v <= hi + step * 1e-6; v += step) {
      const y = Math.round(Y(v)) + 0.5;
      ctx.strokeStyle = GRID;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pl, y);
      ctx.lineTo(w - pr, y);
      ctx.stroke();
      ctx.fillText(tickFmt(v), pl - 4, y);
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let i = i0; i <= i1; i++) {
      const d = this.dates[i];
      if (d.slice(8) === '01') {
        const x = Math.round(X(i)) + 0.5;
        ctx.fillText(prettyDate(d).split(' ')[0], x, h - pb + 3);
      }
    }
    // band
    ctx.fillStyle = BAND;
    ctx.beginPath();
    for (let i = i0; i <= i1; i++) ctx.lineTo(X(i), Y(this.band.p90[i] * sc));
    for (let i = i1; i >= i0; i--) ctx.lineTo(X(i), Y(this.band.p10[i] * sc));
    ctx.closePath();
    ctx.fill();
    // median
    ctx.strokeStyle = SERIES;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (let i = i0; i <= i1; i++) ctx.lineTo(X(i), Y(this.band.p50[i] * sc));
    ctx.stroke();
    // current day
    if (this.cursor != null && this.cursor >= i0 && this.cursor <= i1) {
      const x = Math.round(X(this.cursor)) + 0.5;
      ctx.strokeStyle = NOW;
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, pt);
      ctx.lineTo(x, h - pb);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    // hover crosshair
    if (this.hoverIdx != null) {
      const i = this.hoverIdx;
      const x = Math.round(X(i)) + 0.5;
      ctx.strokeStyle = INK2;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, pt);
      ctx.lineTo(x, h - pb);
      ctx.stroke();
      ctx.fillStyle = SERIES;
      ctx.strokeStyle = '#f6ecd2';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, Y(this.band.p50[i] * sc), 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    this._X = X;
    this._i0 = i0;
    this._i1 = i1;
  }

  _hover(e) {
    if (!this.band || !this._X) return;
    const r = this.canvas.getBoundingClientRect();
    const x = e.clientX - r.left;
    const { w, pl, pr } = this._geom();
    const f = Math.max(0, Math.min(1, (x - pl) / (w - pl - pr)));
    const i = Math.round(this._i0 + f * (this._i1 - this._i0));
    this.hoverIdx = i;
    const sc = this.opts.scale;
    const fm = this.opts.fmt;
    this.tip.hidden = false;
    this.tip.innerHTML = `<b>${prettyDate(this.dates[i])}</b><br>median ${fm(this.band.p50[i] * sc)}<br><span class="muted">P10 ${fm(this.band.p10[i] * sc)} &middot; P90 ${fm(this.band.p90[i] * sc)}</span>`;
    const left = Math.min(Math.max(0, x + 10), r.width - 130);
    this.tip.style.left = `${left}px`;
    this.draw();
  }
}
