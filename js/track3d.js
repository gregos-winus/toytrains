// Track in 3D: ballast, rails, sleepers, turnouts with moving blades,
// bridges, tunnels and track-side equipment.

import * as THREE from 'three';
import { pieceGeometry, isSwitchable, GAUGE } from './catalog/tracks.js';
import { worldEndpoints, tunnelPortals, VAULT_HEIGHT, VAULT_HALF_WIDTH } from './model.js';
import { portalWalls } from './carve.js';
import { buildPortal, buildLantern, bake, mat, tm } from './models3d.js';
import * as TX from './textures.js';

const BALLAST_Z = 3;       // top of ballast above track base height
export const RAIL_TOP = 6; // running surface above track base height
const RAIL_BASE = 3.8;     // bottom of rail
const BRIDGE_GAP = 20;     // track this far above the ground stands on a bridge
const BLADE = 52;          // length of the moving blades of a turnout
const BLADE_GAP = 2.8;     // opening of the blade that is not in use

const DOUBLE = THREE.DoubleSide;
const M = {
  ballast: () => tm({ map: TX.gravel(), roughness: 1, side: DOUBLE, bumpMap: TX.gravel(), bumpScale: 0.6, vertexColors: true }),
  railTop: () => tm({ color: '#d7d9dc', metalness: 0.9, roughness: 0.22, side: DOUBLE, vertexColors: true }),
  railDull: () => tm({ color: '#7d6a5c', metalness: 0.5, roughness: 0.6, side: DOUBLE, vertexColors: true }),
  railSide: () => tm({ color: '#6b4a34', metalness: 0.3, roughness: 0.75, side: DOUBLE, vertexColors: true }),
  vault: () => tm({ map: TX.stone('#8a847a'), color: '#4a4642', roughness: 1, envMapIntensity: 0, side: DOUBLE }),
  girder: () => tm({ color: '#56646e', metalness: 0.5, roughness: 0.55, side: DOUBLE }),
  sleeper: () => tm({ map: TX.sleeperWood(), roughness: 0.9 }),
  pier: () => tm({ map: TX.stone('#a39c90'), roughness: 0.95 }),
  ribbon: () => ribbonMat,
};
const ribbonMat = new THREE.MeshBasicMaterial({ color: '#38e07b', transparent: true, opacity: 0.75, side: DOUBLE, depthWrite: false });

// Point beside a track sample: `off` to the left, `dz` above the track base.
const V = (p, off, dz) => [p.x - Math.sin(p.a) * off, p.z + dz, -(p.y + Math.cos(p.a) * off)];

// Triangle soup with optional texture coordinates.
class Soup {
  constructor() { this.p = []; this.uv = []; this.c = []; this.between(null, null); }
  // The next quads run from sample `a` to sample `b`, whose shade they take.
  between(a, b) { this.sa = a?.shade ?? 1; this.sb = b?.shade ?? 1; }
  quad(a, b, c, d, u0 = 0, u1 = 0, v0 = 0, v1 = 0) {
    const { sa, sb } = this;
    this.p.push(...a, ...b, ...c, ...a, ...c, ...d);
    for (const s of [sa, sb, sb, sa, sb, sa]) this.c.push(s, s, s);
    this.uv.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1);
  }
  mesh(material, cast = false) {
    if (!this.p.length) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (material.vertexColors) geo.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, material);
    m.receiveShadow = true;
    m.castShadow = cast;
    return m;
  }
}

// One rail between two samples, `oa` and `ob` being its offsets at each end.
function rail(top, side, a, b, oa, ob, lower = 0) {
  const t = RAIL_TOP - lower;
  top.between(a, b);
  side.between(a, b);
  top.quad(V(a, oa + 0.55, t), V(b, ob + 0.55, t), V(b, ob - 0.55, t), V(a, oa - 0.55, t));
  side.quad(V(a, oa + 0.7, RAIL_BASE), V(b, ob + 0.7, RAIL_BASE), V(b, ob + 0.55, t), V(a, oa + 0.55, t));
  side.quad(V(a, oa - 0.55, t), V(b, ob - 0.55, t), V(b, ob - 0.7, RAIL_BASE), V(a, oa - 0.7, RAIL_BASE));
}

// Builds everything that does not move. Returns {group, ballast}.
export function buildTrack(layout, samples, groundAt) {
  const g = new THREE.Group();
  const ballast = new Soup(), top = new Soup(), side = new Soup(), vault = new Soup(), girders = new Soup();
  const sleepers = [], piers = [];
  const props = new THREE.Group();

  const trackBelow = belowFinder(samples);
  shadeTunnels(samples);
  const walls = portalWalls(samples, groundAt);
  const behindWall = (p) => walls.some((w) => {
    const dx = p.x - w.x, dy = p.y - w.y;
    const along = dx * Math.cos(w.a) + dy * Math.sin(w.a);
    const lat = -dx * Math.sin(w.a) + dy * Math.cos(w.a);
    return along < 8 && along > -140 && Math.abs(lat) < w.width / 2 && Math.abs(p.z - w.z) < 20;
  });
  const profile = vaultProfile();
  const byPiece = Map.groupBy ? Map.groupBy(samples, (r) => r.pid) : groupByPid(samples);

  for (const piece of layout.pieces) {
    const geo = pieceGeometry(piece);
    if (!geo) continue;
    const routes = byPiece.get(piece.id) || [];
    const switchable = isSwitchable(geo);
    for (const { pts } of routes) {
      let dist = 0;
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1];
        const u0 = dist / 40;
        dist += Math.hypot(b.x - a.x, b.y - a.y);
        const u1 = dist / 40;
        ballast.between(a, b);
        ballast.quad(V(a, 19, 0), V(b, 19, 0), V(b, 14.5, BALLAST_Z), V(a, 14.5, BALLAST_Z), u0, u1, 0, 0.12);
        ballast.quad(V(a, 14.5, BALLAST_Z), V(b, 14.5, BALLAST_Z), V(b, -14.5, BALLAST_Z), V(a, -14.5, BALLAST_Z), u0, u1, 0.12, 0.85);
        ballast.quad(V(a, -14.5, BALLAST_Z), V(b, -14.5, BALLAST_Z), V(b, -19, 0), V(a, -19, 0), u0, u1, 0.85, 0.97);
        if (!switchable) for (const off of [GAUGE / 2, -GAUGE / 2]) rail(top, side, a, b, off, off);
        if ((a.tunnel || behindWall(a)) && (b.tunnel || behindWall(b))) {
          for (let k = 0; k < profile.length - 1; k++) {
            const [o0, h0] = profile[k], [o1, h1] = profile[k + 1];
            vault.quad(V(a, o0, h0), V(b, o0, h0), V(b, o1, h1), V(a, o1, h1), u0, u1, h0 / 40, h1 / 40);
          }
        }
        const high = (p) => p.z - p.ground > BRIDGE_GAP && !p.tunnel;
        if (high(a) && high(b)) {
          for (const off of [20.5, -20.5]) girders.quad(V(a, off, -16), V(b, off, -16), V(b, off, 6), V(a, off, 6));
          girders.quad(V(a, 20.5, -16), V(b, 20.5, -16), V(b, -20.5, -16), V(a, -20.5, -16));
        }
      }
      for (let i = 0; i < pts.length; i += 19) { // a pier every 150 mm
        const p = pts[i];
        if (p.tunnel || p.z - p.ground <= BRIDGE_GAP || trackBelow(p)) continue;
        piers.push({ x: p.x, y: p.y, a: p.a, top: p.z - 16, bottom: Math.min(p.ground, groundAt(p.x, p.y)) - 4 });
      }
    }
    addSleepers(sleepers, geo, routes);
    if (geo.electric && geo.kind !== 'uncoupler') props.add(motorBox(piece, geo));
    if (geo.kind === 'uncoupler') props.add(uncouplerRamp(routes[0].pts));
    if (geo.kind === 'buffer') props.add(bufferStop(worldEndpoints(piece).find((x) => x.buffer)));
  }

  for (const w of walls) {
    // no wing wall where the hill would bury it
    const wings = [-1, 1].filter((s) => {
      const along = 32, z = s * (w.width / 2 + 16);
      const x = w.x + along * Math.cos(w.a) + z * Math.sin(w.a), y = w.y + along * Math.sin(w.a) - z * Math.cos(w.a);
      return groundAt(x, y) < w.z + w.height * 0.5;
    });
    const portal = buildPortal(w.height, 0, w.width, w.offs, wings);
    portal.position.set(w.x, w.z - 1, -w.y);
    portal.rotation.y = w.a;
    props.add(portal);
  }
  if (props.children.length) g.add(bake(props));

  const bed = ballast.mesh(M.ballast(), true);
  for (const m of [bed, top.mesh(M.railTop()), side.mesh(M.railSide()), vault.mesh(M.vault(), true), girders.mesh(M.girder(), true)]) {
    if (m) g.add(m);
  }
  if (sleepers.length) {
    g.add(instances(new THREE.BoxGeometry(2.6, 1, 1), M.sleeper(), sleepers.map((p) => ({
      pos: [p.x, p.z + BALLAST_Z + 0.4, -p.y], rot: p.a, scale: [1, 1, p.w], shade: p.shade,
    })), false));
  }
  if (piers.length) {
    g.add(instances(new THREE.BoxGeometry(18, 1, 42), M.pier(), piers.map((p) => {
      const h = Math.max(1, p.top - p.bottom);
      return { pos: [p.x, p.bottom + h / 2, -p.y], rot: p.a, scale: [1, h, 1] };
    }), true));
  }
  return { group: g, ballast: bed };
}

// Rails, blades and lantern of a turnout or slip in its current position.
export function buildSwitch(piece, routes) {
  const geo = pieceGeometry(piece);
  const state = piece.state || 0;
  const active = geo.states[state] || geo.states[0];
  const bright = new Soup(), dull = new Soup(), side = new Soup(), ribbon = new Soup();
  // routes sorted from left to right as seen from the points
  const common = geo.routes.every((r) => r.from === geo.routes[0].from);
  const lateral = (r) => {
    const a = r.pts[0], b = r.pts[r.pts.length - 1];
    return -(b.x - a.x) * Math.sin(a.a) + (b.y - a.y) * Math.cos(a.a);
  };
  const sorted = [...routes].sort((p, q) => lateral(q) - lateral(p));
  sorted.forEach((r, order) => {
    const on = active.includes(r.ri);
    const blades = { left: common && order > 0, right: common && order < sorted.length - 1 };
    const shift = (s) => (on ? 0 : BLADE_GAP * Math.max(0, 1 - s / BLADE));
    for (let i = 0; i < r.pts.length - 1; i++) {
      const a = r.pts[i], b = r.pts[i + 1];
      for (const [name, off, sign] of [['left', GAUGE / 2, -1], ['right', -GAUGE / 2, 1]]) {
        const move = blades[name] ? sign : 0;
        rail(on ? bright : dull, side, a, b, off + move * shift(a.s), off + move * shift(b.s), on ? 0 : 0.2);
      }
      if (on) ribbon.quad(V(a, 5, RAIL_TOP + 1.5), V(b, 5, RAIL_TOP + 1.5), V(b, -5, RAIL_TOP + 1.5), V(a, -5, RAIL_TOP + 1.5));
    }
  });
  const g = new THREE.Group();
  for (const m of [bright.mesh(M.railTop()), dull.mesh(M.railDull()), side.mesh(M.railSide())]) if (m) g.add(m);
  const turn = state === 0 ? 0 : geo.hand ?? (state === 1 ? 1 : -1);
  const lantern = buildLantern(turn);
  const { x, y, z, a } = besidePoints(piece, geo, 6, 25);
  lantern.position.set(x, z, -y);
  lantern.rotation.y = a;
  g.add(lantern);
  const r = ribbon.mesh(M.ribbon());
  r.receiveShadow = false;
  r.visible = false;
  g.add(r);
  g.userData.ribbon = r;
  return g;
}

// Position next to the points, on the side away from the diverging route.
function besidePoints(piece, geo, along, off) {
  const e = worldEndpoints(piece)[0];
  const a = e.a + Math.PI;
  const side = geo.hand && geo.hand < 0 ? 1 : -1;
  return {
    x: e.x + Math.cos(a) * along - Math.sin(a) * off * side,
    y: e.y + Math.sin(a) * along + Math.cos(a) * off * side, z: e.z, a,
  };
}

function motorBox(piece, geo) {
  const { x, y, z, a } = besidePoints(piece, geo, 34, 27);
  const m = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(34, 9, 15), mat('#3c3c3c', { roughness: 0.5 }));
  const cover = new THREE.Mesh(new THREE.BoxGeometry(30, 2, 12), mat('#5a5a5a'));
  cover.position.y = 5;
  m.add(body, cover);
  m.position.set(x, z + 4.5, -y);
  m.rotation.y = a;
  m.traverse((o) => { o.castShadow = true; });
  return m;
}

function bufferStop(e) {
  const m = new THREE.Group();
  const add = (w, h, d, color, x, y, z, rz = 0) => {
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(color));
    b.position.set(x, y, z);
    b.rotation.z = rz;
    b.castShadow = true;
    m.add(b);
  };
  add(4, 8, 30, '#c0392b', -4, 14, 0);
  add(1, 5, 26, '#f2f2f2', -6.4, 14, 0);
  for (const s of [-1, 1]) add(20, 2.5, 2.5, '#4a4a4a', -11, 9, s * 8.25, -0.55);
  m.position.set(e.x, e.z, -e.y);
  m.rotation.y = e.a;
  return m;
}

// The lifting ramp in the middle of an uncoupling track.
function uncouplerRamp(pts) {
  const p = pts[Math.floor(pts.length / 2)];
  const m = new THREE.Mesh(new THREE.BoxGeometry(62, 1.2, 6), mat('#b4892f', { metalness: 0.4, roughness: 0.4 }));
  m.position.set(p.x, p.z + 5, -p.y);
  m.rotation.y = p.a;
  return m;
}

// Sleepers of a piece. On a turnout they get longer until the two tracks
// are far enough apart to have their own.
function addSleepers(out, geo, routes) {
  const at = (r, s) => {
    const k = Math.min(1, s / r.pts[r.pts.length - 1].s) * (r.pts.length - 1);
    const a = r.pts[Math.floor(k)], b = r.pts[Math.min(r.pts.length - 1, Math.floor(k) + 1)], f = k - Math.floor(k);
    return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, z: a.z + (b.z - a.z) * f, a: a.a, shade: a.shade };
  };
  const W = 27;
  const fan = ['turnout', 'threeway', 'curvedturnout'].includes(geo.kind);
  if (!fan) {
    for (const r of routes) {
      const len = r.pts[r.pts.length - 1].s;
      const n = Math.max(1, Math.round(len / 7.2));
      for (let i = 0; i < n; i++) out.push({ ...at(r, ((i + 0.5) / n) * len), w: W });
    }
    return;
  }
  const len = Math.max(...routes.map((r) => r.pts[r.pts.length - 1].s));
  const n = Math.round(len / 7.2);
  for (let i = 0; i < n; i++) {
    const s = ((i + 0.5) / n) * len;
    const ps = routes.map((r) => at(r, s));
    const o = ps[0];
    const lat = ps.map((p) => -(p.x - o.x) * Math.sin(o.a) + (p.y - o.y) * Math.cos(o.a));
    const order = lat.map((l, k) => k).sort((p, q) => lat[p] - lat[q]);
    let run = [order[0]];
    const flush = () => {
      const lo = lat[run[0]], hi = lat[run[run.length - 1]], mid = (lo + hi) / 2;
      const p = ps[run[0]], q = ps[run[run.length - 1]];
      if (p === q) { out.push({ ...p, w: W }); return; }
      const a = p.a + Math.atan2(Math.sin(q.a - p.a), Math.cos(q.a - p.a)) / 2;
      out.push({ x: o.x - Math.sin(o.a) * mid, y: o.y + Math.cos(o.a) * mid, z: o.z, a, w: hi - lo + W });
    };
    for (let k = 1; k < order.length; k++) {
      if (lat[order[k]] - lat[order[k - 1]] < 25) run.push(order[k]);
      else { flush(); run = [order[k]]; }
    }
    flush();
  }
}

export function instances(geometry, material, items, cast) {
  const im = new THREE.InstancedMesh(geometry, material, items.length);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), s = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0), grey = new THREE.Color();
  items.forEach((it, i) => {
    q.setFromAxisAngle(up, it.rot);
    m4.compose(v.set(...it.pos), q, s.set(...it.scale));
    im.setMatrixAt(i, m4);
    if (it.shade != null) im.setColorAt(i, grey.setScalar(it.shade));
  });
  im.castShadow = cast;
  im.receiveShadow = true;
  return im;
}

function groupByPid(samples) {
  const m = new Map();
  for (const r of samples) m.set(r.pid, [...(m.get(r.pid) || []), r]);
  return m;
}

// Tells whether a lower track passes under a point (no pier can stand there).
function belowFinder(samples) {
  const grid = new Map();
  const key = (x, y) => `${Math.floor(x / 50)},${Math.floor(y / 50)}`;
  for (const r of samples) for (const p of r.pts) {
    const k = key(p.x, p.y);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(p);
  }
  return (p) => {
    for (let dy = -50; dy <= 50; dy += 50) for (let dx = -50; dx <= 50; dx += 50) {
      for (const q of grid.get(key(p.x + dx, p.y + dy)) || []) {
        if (q.z < p.z - 30 && Math.hypot(q.x - p.x, q.y - p.y) < 34) return true;
      }
    }
    return false;
  };
}

// Cross-section of a single-track vault: [lateral offset, height].
function vaultProfile() {
  const hw = VAULT_HALF_WIDTH, H = VAULT_HEIGHT;
  const pts = [[hw, -1], [hw, H - hw]];
  for (let i = 1; i < 10; i++) {
    const t = (i / 10) * Math.PI;
    pts.push([Math.cos(t) * hw, H - hw + Math.sin(t) * hw]);
  }
  pts.push([-hw, H - hw], [-hw, -1], [hw, -1]);
  return pts;
}

// Daylight fades along the track inside tunnels.
function shadeTunnels(samples) {
  const mouths = tunnelPortals(samples);
  for (const { pts } of samples) {
    for (const p of pts) {
      const depth = p.tunnel ? Math.min(...mouths.map((m) => Math.hypot(m.x - p.x, m.y - p.y))) : 0;
      p.shade = Math.max(0.12, Math.exp(-depth / 55));
    }
  }
}
