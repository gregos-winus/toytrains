// Layout checks: what would go wrong when building the plan for real.

import { pieceGeometry } from './catalog/tracks.js';
import { sceneryType } from './catalog/scenery.js';
import { connections, openEndpoints, worldEndpoints, findPiece, trackSamples, terrainHeight } from './model.js';
import { toLocal } from './geom.js';

export const GRADE_WARN = 0.04;
export const GRADE_ERROR = 0.06;
export const MIN_CLEARANCE = 78;   // rail to rail where a track passes over another
export const MIN_SPACING = 45;     // between unrelated tracks on the same level
const GAUGE_HALF = 20;             // loading gauge beside the track centre
const PLATFORM_HALF = 17;          // platforms may come closer

// Returns [{level: 'error' | 'warn' | 'info', code, x, y, pids, value}].
export function checkLayout(layout) {
  const issues = [];
  const add = (level, code, x, y, pids, value) => issues.push({ level, code, x, y, pids, value });
  const conn = connections(layout);
  const samples = trackSamples(layout, 12);
  const { w, d } = layout.board;

  for (const p of layout.pieces) {
    const g = pieceGeometry(p);
    // gradients
    let worst = 0;
    for (const r of g.routes) worst = Math.max(worst, Math.abs(p.h[r.to] - p.h[r.from]) / r.len);
    if (worst > GRADE_WARN + 1e-6) add(worst > GRADE_ERROR ? 'error' : 'warn', 'grade', p.x, p.y, [p.id], worst * 100);
    // height steps at the joints
    for (const e of worldEndpoints(p)) {
      const o = conn.get(`${p.id}:${e.i}`);
      if (!o || o.pid < p.id) continue;
      const dz = Math.abs(findPiece(layout, o.pid).h[o.ep] - e.z);
      if (dz > 0.5) add('error', 'step', e.x, e.y, [p.id, o.pid], dz);
    }
  }

  // baseboard edges
  const edge = new Map();
  for (const r of samples) for (const q of r.pts) {
    const m = Math.min(q.x, q.y, w - q.x, d - q.y);
    if (m < 19 && (!edge.has(q.pid) || m < edge.get(q.pid).m)) edge.set(q.pid, { m, q });
  }
  for (const [pid, { m, q }] of edge) add(m < 0 ? 'error' : 'warn', m < 0 ? 'offBoard' : 'edge', q.x, q.y, [pid], m);

  // tracks too close to each other, level or one above the other
  const near = neighbours(layout, conn);
  const grid = new Map();
  const cell = (v) => Math.floor(v / 50);
  for (const r of samples) for (const q of r.pts) {
    const k = `${cell(q.x)},${cell(q.y)}`;
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(q);
  }
  const pairs = new Map();
  for (const r of samples) for (const p of r.pts) {
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      for (const q of grid.get(`${cell(p.x) + i},${cell(p.y) + j}`) || []) {
        if (q.pid <= p.pid) continue;
        const dist = Math.hypot(q.x - p.x, q.y - p.y);
        const dz = Math.abs(q.z - p.z);
        const related = near.get(p.pid).has(q.pid);
        let code = null, value = 0;
        if (dz > 12) {
          if (dist < 24 && dz < MIN_CLEARANCE) { code = 'clearance'; value = dz; }
        } else if (!related && dist < MIN_SPACING) {
          code = dist < 20 ? 'overlap' : 'spacing';
          value = dist;
        }
        if (!code) continue;
        const key = `${p.pid}:${q.pid}`;
        const old = pairs.get(key);
        if (!old || value < old.value) pairs.set(key, { code, value, x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, pids: [p.pid, q.pid] });
      }
    }
  }
  for (const i of pairs.values()) add(i.code === 'spacing' ? 'warn' : 'error', i.code, i.x, i.y, i.pids, i.value);

  // scenery in the way of the trains
  const open = new Set(['road', 'tunnel', 'people', 'fence', 'car', 'bush']);
  for (const s of layout.scenery) {
    const st = sceneryType(s.kind);
    if (!st || open.has(s.kind)) continue;
    const k = s.scale || 1;
    const base = s.z ?? terrainHeight(layout.terrain, s.x, s.y);
    const hw = (st.w / 2) * k, hd = (st.d / 2) * k;
    const shed = s.kind === 'engineshed';
    const margin = s.kind === 'platform' ? PLATFORM_HALF : GAUGE_HALF;
    let hit = null;
    for (const r of samples) for (const q of r.pts) {
      if (Math.hypot(q.x - s.x, q.y - s.y) > hw + hd + 40 || q.tunnel) continue;
      if (base + st.h * k < q.z || base > q.z + 70) continue; // under a viaduct or well above
      const l = toLocal({ x: s.x, y: s.y, rot: s.rot || 0 }, q);
      const dx = Math.max(0, Math.abs(l.x) - hw), dy = Math.max(0, Math.abs(l.y) - hd);
      if (shed && Math.abs(l.y) < 6) continue;              // the track through the shed
      if (st.shape === 'circle' ? Math.hypot(l.x, l.y) - Math.min(hw, 6 + hw * 0.4) >= margin : Math.hypot(dx, dy) >= margin) continue;
      hit = q;
    }
    if (hit) issues.push({ level: 'error', code: 'blocked', x: s.x, y: s.y, pids: [], sid: s.id, kind: s.kind, value: 0 });
  }

  for (const e of openEndpoints(layout)) add('info', 'openEnd', e.x, e.y, [e.pid], 0);
  const rank = { error: 0, warn: 1, info: 2 };
  return issues.sort((a, b) => rank[a.level] - rank[b.level]);
}

// Pieces within three joints of each piece: they are close by construction.
function neighbours(layout, conn) {
  const direct = new Map(layout.pieces.map((p) => [p.id, new Set()]));
  for (const [key, o] of conn) direct.get(+key.split(':')[0])?.add(o.pid);
  const out = new Map();
  for (const p of layout.pieces) {
    const seen = new Set([p.id]);
    let front = [p.id];
    for (let hop = 0; hop < 3; hop++) {
      front = front.flatMap((id) => [...direct.get(id)]).filter((id) => !seen.has(id));
      front.forEach((id) => seen.add(id));
    }
    out.set(p.id, seen);
  }
  return out;
}
