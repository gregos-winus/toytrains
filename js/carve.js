// Terrain as rendered in 3D: the stored height map is resampled at a finer
// resolution, then cuttings are dug along open track and the terrain above
// tunnels is kept clear of the vault. Triangles between a cutting and a
// tunnel are dropped so the tunnel mouth is really open (the portal wall
// covers the seam).

import { terrainHeight, tunnelPortals, VAULT_HEIGHT } from './model.js';

export const RENDER_CELL = 10;       // mm between rendered terrain vertices
const INFLUENCE = 72;                // mm around the track centre line
const CORRIDOR = 36;                 // half width of the track corridor
const CUT_FLAT = 24;                 // flat bottom half width of a cutting

const LEVELS = 40;                   // height between tracks on two levels
const ABUTMENT = 3;                  // slope of the ground beside a lower track

export const CLASS_NONE = 0;
export const CLASS_CUT = 1;
export const CLASS_TUNNEL = 2;

export function carveTerrain(layout, routes, cell = RENDER_CELL) {
  const { w, d } = layout.board;
  const nx = Math.ceil(w / cell) + 1;
  const ny = Math.ceil(d / cell) + 1;
  const N = nx * ny;
  const heights = new Float32Array(N);
  const xs = new Float32Array(nx), ys = new Float32Array(ny);
  for (let i = 0; i < nx; i++) xs[i] = Math.min(i * cell, w);
  for (let j = 0; j < ny; j++) ys[j] = Math.min(j * cell, d);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) heights[j * nx + i] = terrainHeight(layout.terrain, xs[i], ys[j]);
  }

  // nearest track sample for every vertex in the influence zone
  const nearD = new Float32Array(N).fill(Infinity);
  const near = new Array(N);
  for (const r of routes) {
    for (const p of r.pts) {
      const i0 = Math.max(0, Math.floor((p.x - INFLUENCE) / cell));
      const i1 = Math.min(nx - 1, Math.ceil((p.x + INFLUENCE) / cell));
      const j0 = Math.max(0, Math.floor((p.y - INFLUENCE) / cell));
      const j1 = Math.min(ny - 1, Math.ceil((p.y + INFLUENCE) / cell));
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const k = j * nx + i;
          const dd = Math.hypot(xs[i] - p.x, ys[j] - p.y);
          // prefer the lowest track when two levels overlap
          if (dd < nearD[k] - 0.01 || (Math.abs(dd - nearD[k]) < 4 && near[k] && p.z < near[k].z)) {
            nearD[k] = dd;
            near[k] = p;
          }
        }
      }
    }
  }

  const cls = new Uint8Array(N);
  for (let k = 0; k < N; k++) {
    const p = near[k];
    if (!p) continue;
    const dd = nearD[k];
    if (dd > INFLUENCE) continue;
    if (p.tunnel) {
      if (dd < CORRIDOR + 4) {
        heights[k] = Math.max(heights[k], p.z + VAULT_HEIGHT + 10);
        cls[k] = CLASS_TUNNEL;
      }
    } else {
      const target = p.z - 0.6 + Math.max(0, dd - CUT_FLAT) * 1.1;
      if (heights[k] > target) heights[k] = target;
      if (dd < CORRIDOR + 4) cls[k] = CLASS_CUT;
    }
  }
  // Where a track passes over another one, the embankment of the upper track
  // also has to stay clear of the lower track.
  for (const r of routes) {
    for (const p of r.pts) {
      if (p.tunnel) continue;
      const i0 = Math.max(0, Math.floor((p.x - INFLUENCE) / cell));
      const i1 = Math.min(nx - 1, Math.ceil((p.x + INFLUENCE) / cell));
      const j0 = Math.max(0, Math.floor((p.y - INFLUENCE) / cell));
      const j1 = Math.min(ny - 1, Math.ceil((p.y + INFLUENCE) / cell));
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const k = j * nx + i;
          if (!near[k] || near[k].tunnel || near[k].z - p.z < LEVELS) continue;
          const dd = Math.hypot(xs[i] - p.x, ys[j] - p.y);
          if (dd > INFLUENCE) continue;
          const cap = p.z - 0.6 + Math.max(0, dd - CORRIDOR) * ABUTMENT;
          if (heights[k] > cap) heights[k] = cap;
        }
      }
    }
  }
  return { nx, ny, cell, xs, ys, heights, cls, nearD };
}

// Triangle index list, skipping triangles that join a cutting to a tunnel.
export function terrainIndices(c) {
  const { nx, ny, cls } = c;
  const idx = [];
  const bad = (a, b, e) => {
    const s = (1 << cls[a]) | (1 << cls[b]) | (1 << cls[e]);
    return (s & (1 << CLASS_CUT)) && (s & (1 << CLASS_TUNNEL));
  };
  for (let j = 0; j < ny - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i, b = a + 1, e = a + nx, f = e + 1;
      if (!bad(a, b, e)) idx.push(a, b, e);
      if (!bad(b, f, e)) idx.push(b, f, e);
    }
  }
  return idx;
}

// Height of the carved terrain at any point.
export function carvedHeight(c, x, y) {
  const fx = Math.min(Math.max(x / c.cell, 0), c.nx - 1.001), fy = Math.min(Math.max(y / c.cell, 0), c.ny - 1.001);
  const i = Math.floor(fx), j = Math.floor(fy), tx = fx - i, ty = fy - j;
  const H = c.heights, n = c.nx;
  const a = H[j * n + i] * (1 - tx) + H[j * n + i + 1] * tx;
  const b = H[(j + 1) * n + i] * (1 - tx) + H[(j + 1) * n + i + 1] * tx;
  return a * (1 - ty) + b * ty;
}

// The head wall hides the edge of the hill all along the mouths, also where
// the slope runs across the track.
function wallHeight(w, groundAt) {
  let top = w.height;
  const lo = Math.min(...w.offs) - 45, hi = Math.max(...w.offs) + 45;
  for (let lat = lo; lat <= hi; lat += 5) {
    for (let along = -30; along <= 0; along += 5) {
      const x = w.x + along * Math.cos(w.a) - lat * Math.sin(w.a), y = w.y + along * Math.sin(w.a) + lat * Math.cos(w.a);
      top = Math.max(top, groundAt(x, y) - w.z + 6);
    }
  }
  return Math.min(320, top);
}

// Tunnel mouths; neighbouring parallel mouths share one head wall.
export function portalWalls(samples, groundAt) {
  const portals = tunnelPortals(samples);
  const used = new Set();
  const walls = [];
  for (let i = 0; i < portals.length; i++) {
    if (used.has(i)) continue;
    const group = [portals[i]];
    used.add(i);
    for (let j = i + 1; j < portals.length; j++) {
      const q = portals[j];
      if (used.has(j)) continue;
      const da = Math.abs(Math.atan2(Math.sin(q.a - portals[i].a), Math.cos(q.a - portals[i].a)));
      if (da < 0.35 && Math.hypot(q.x - portals[i].x, q.y - portals[i].y) < 120 && Math.abs(q.z - portals[i].z) < 10) {
        group.push(q);
        used.add(j);
      }
    }
    const a = portals[i].a;
    // the wall stands at the outermost mouth
    let cx = group.reduce((s, p) => s + p.x, 0) / group.length;
    let cy = group.reduce((s, p) => s + p.y, 0) / group.length;
    const along = group.map((p) => (p.x - cx) * Math.cos(a) + (p.y - cy) * Math.sin(a));
    const shift = Math.max(...along);
    cx += Math.cos(a) * shift;
    cy += Math.sin(a) * shift;
    const z = Math.min(...group.map((p) => p.z));
    const top = Math.max(...group.map((p) => p.top));
    const offs = group.map((p) => -(p.x - cx) * Math.sin(a) + (p.y - cy) * Math.cos(a));
    const span = Math.max(...offs) - Math.min(...offs);
    const wall = { x: cx, y: cy, z, a, offs, width: 160 + span, height: Math.max(105, Math.min(320, top - z + 20)) };
    wall.height = wallHeight(wall, groundAt);
    walls.push(wall);
  }
  return walls;
}
