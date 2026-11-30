// Deterministic random numbers.
// mulberry32 is tiny, fast and easy to port bit-for-bit (see python/digifarm/rng.py),
// which is what lets the JS and Python engines produce matching weather for a seed.

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Rng {
  constructor(seed = 1) {
    this.u = mulberry32(seed);
  }
  uniform() {
    return this.u();
  }
  // Box-Muller, one draw per call (keeps the draw sequence simple to mirror in Python).
  normal() {
    const u1 = 1 - this.u();
    const u2 = this.u();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  }
  // Marsaglia and Tsang (2000) gamma sampler, scale = 1.
  gamma(k) {
    if (k < 1) {
      const g = this.gamma(k + 1);
      const u = 1 - this.u();
      return g * Math.pow(u, 1 / k);
    }
    const d = k - 1 / 3;
    const c = 1 / Math.sqrt(9 * d);
    for (;;) {
      const x = this.normal();
      let v = 1 + c * x;
      if (v <= 0) continue;
      v = v * v * v;
      const u = 1 - this.u();
      if (u < 1 - 0.0331 * x * x * x * x) return d * v;
      if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
    }
  }
}

// Stable 32-bit hash for strings, used to derive per-block seeds.
export function hashString(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}
