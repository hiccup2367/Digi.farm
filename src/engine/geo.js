// Geometry helpers: GeoJSON (EPSG:4326, [lng, lat]) to a pixel tile grid.

export function polygonsOf(geom) {
  if (!geom) return [];
  if (geom.type === 'Feature') return polygonsOf(geom.geometry);
  if (geom.type === 'FeatureCollection') return geom.features.flatMap((f) => polygonsOf(f.geometry));
  if (geom.type === 'Polygon') return [geom.coordinates];
  if (geom.type === 'MultiPolygon') return geom.coordinates;
  return [];
}

export function bboxOf(polys) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const poly of polys)
    for (const ring of poly)
      for (const [x, y] of ring) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
  return [minX, minY, maxX, maxY];
}

function inRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-300) + xi) inside = !inside;
  }
  return inside;
}

export function pointInPolygons(x, y, polys) {
  for (const poly of polys) {
    if (!poly.length || !inRing(x, y, poly[0])) continue;
    let hole = false;
    for (let h = 1; h < poly.length; h++) if (inRing(x, y, poly[h])) hole = true;
    if (!hole) return true;
  }
  return false;
}

// Spherical polygon area in m2 (good to <0.5% for field-sized polygons).
export function areaM2(polys) {
  const R = 6378137;
  let total = 0;
  for (const poly of polys) {
    poly.forEach((ring, k) => {
      let a = 0;
      for (let i = 0; i < ring.length - 1; i++) {
        const [x1, y1] = ring[i];
        const [x2, y2] = ring[i + 1];
        a += ((x2 - x1) * Math.PI) / 180 * (2 + Math.sin((y1 * Math.PI) / 180) + Math.sin((y2 * Math.PI) / 180));
      }
      a = Math.abs((a * R * R) / 2);
      total += k === 0 ? a : -a;
    });
  }
  return total;
}

export function centroidOf(polys) {
  const [a, b, c, d] = bboxOf(polys);
  return [(a + c) / 2, (b + d) / 2];
}

/**
 * Rasterize blocks into a cols x rows grid that preserves aspect ratio.
 * Returns {cols, rows, cell: Int16Array (block index or -1), toTile(lng,lat), bbox}.
 */
export function rasterizeBlocks(blocks, maxCols, maxRows) {
  const all = blocks.flatMap((b) => b.polys);
  const [x0, y0, x1, y1] = bboxOf(all);
  const latMid = (y0 + y1) / 2;
  const kx = Math.cos((latMid * Math.PI) / 180);
  const wM = (x1 - x0) * kx;
  const hM = y1 - y0;
  const aspect = wM / Math.max(1e-12, hM);
  let cols = maxCols;
  let rows = Math.round(cols / aspect);
  if (rows > maxRows) {
    rows = maxRows;
    cols = Math.max(4, Math.round(rows * aspect));
  }
  rows = Math.max(4, rows);
  const pad = 0.02;
  const X0 = x0 - (x1 - x0) * pad, X1 = x1 + (x1 - x0) * pad;
  const Y0 = y0 - (y1 - y0) * pad, Y1 = y1 + (y1 - y0) * pad;
  const cell = new Int16Array(cols * rows).fill(-1);
  const toLngLat = (c, r) => [X0 + ((c + 0.5) / cols) * (X1 - X0), Y1 - ((r + 0.5) / rows) * (Y1 - Y0)];
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const [x, y] = toLngLat(c, r);
      for (let bi = 0; bi < blocks.length; bi++) {
        if (pointInPolygons(x, y, blocks[bi].polys)) {
          cell[r * cols + c] = bi;
          break;
        }
      }
    }
  // tiny blocks still get one tile at their centroid
  blocks.forEach((b, bi) => {
    if (cell.includes(bi)) return;
    const [cx, cy] = centroidOf(b.polys);
    const c = Math.min(cols - 1, Math.max(0, Math.floor(((cx - X0) / (X1 - X0)) * cols)));
    const r = Math.min(rows - 1, Math.max(0, Math.floor(((Y1 - cy) / (Y1 - Y0)) * rows)));
    cell[r * cols + c] = bi;
  });
  return { cols, rows, cell, toLngLat, bbox: [X0, Y0, X1, Y1], metersPerTile: wM / cols };
}

// Inverse-distance weighting of point values onto arbitrary locations.
export function idw(points, x, y, power = 2, kx = 1) {
  let num = 0;
  let den = 0;
  for (const p of points) {
    const dx = (p.x - x) * kx;
    const dy = p.y - y;
    const d2 = dx * dx + dy * dy;
    if (d2 < 1e-16) return p.v;
    const w = 1 / Math.pow(d2, power / 2);
    num += w * p.v;
    den += w;
  }
  return den > 0 ? num / den : NaN;
}

// Smooth deterministic value noise in [-1, 1] for within-block variability when no
// spatial data has been loaded.
export function valueNoise(x, y, seed) {
  const h = (i, j) => {
    let n = (i * 374761393 + j * 668265263 + seed * 2147483647) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
  };
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const s = (t) => t * t * (3 - 2 * t);
  const a = h(xi, yi), b = h(xi + 1, yi), c = h(xi, yi + 1), d = h(xi + 1, yi + 1);
  const v = a + (b - a) * s(xf) + (c - a) * s(yf) + (a - b - c + d) * s(xf) * s(yf);
  return v * 2 - 1;
}
