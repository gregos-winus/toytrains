// 3D view (three.js): terrain, scenery, trains, lights and cameras. The track
// itself is built in track3d.js.
// Plan coordinates (x, y, height z) map to three.js (x, z, -y).

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { pieceGeometry, isSwitchable } from './catalog/tracks.js';
import { sceneryType } from './catalog/scenery.js';
import { stock } from './catalog/rolling-stock.js';
import {
  findPiece, routePose, terrainHeight, trackSamples, PAINTS, WATER_LEVEL, TUNNEL_CLEARANCE,
} from './model.js';
import { carPoses, nearestTrackPoint, pathAhead } from './sim.js';
import { toggleSwitch, cycleSignal, SIGNAL_OFFSET } from './editor.js';
import { carveTerrain, carvedHeight, terrainIndices, CLASS_NONE } from './carve.js';
import {
  buildScenery, buildStock, buildSignal, setSignalAspect, animateStock, setNight, mat, tm,
} from './models3d.js';
import { buildTrack, buildSwitch, instances, RAIL_TOP } from './track3d.js';
import * as TX from './textures.js';

const BOARD_BOTTOM = -180;
const FLOOR = -760;        // the baseboard stands 76 cm high
const BEAMS = 3;           // spot lights shared by the locomotives
const FLASH = 1.6;         // s, how long a turnout shows its new route

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export class View3D {
  constructor(app, container) {
    this.app = app;
    this.container = container;
    this.visible = true;
    this.camMode = 'orbit';
    this.night = 0;

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    this.pixelRatio = Math.min(2, window.devicePixelRatio || 1);
    renderer.setPixelRatio(this.pixelRatio);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.shadowMap.autoUpdate = false; // only redrawn when something moved
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.95;
    container.appendChild(renderer.domElement);
    this.renderer = renderer;

    const scene = new THREE.Scene();
    this.scene = scene;
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

    this.camera = new THREE.PerspectiveCamera(42, 1, 5, 60000);
    this.controls = new OrbitControls(this.camera, renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.screenSpacePanning = true;
    this.controls.addEventListener('start', () => { this.userView = true; });

    this.hemi = new THREE.HemisphereLight('#e4f0ff', '#6b5a44', 1.1);
    const sun = new THREE.DirectionalLight('#fff1dc', 2.6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(4096, 4096);
    sun.shadow.bias = -0.0003;
    sun.shadow.normalBias = 0.6;
    this.sun = sun;
    scene.add(this.hemi, sun, sun.target);

    // the room: parquet floor and a painted backdrop all around
    const parquet = TX.parquet();
    parquet.repeat.set(60, 60);
    this.floor = new THREE.Mesh(new THREE.CircleGeometry(1, 64), tm({ map: parquet, roughness: 0.55 }));
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.receiveShadow = true;
    this.backdropMat = new THREE.MeshBasicMaterial({ map: TX.backdrop(), side: THREE.BackSide, toneMapped: false });
    this.backdrop = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 64, 1, true), this.backdropMat);
    scene.add(this.floor, this.backdrop);

    // spot lights are expensive: a few are shared by all the locomotives
    this.beams = [];
    for (let i = 0; i < BEAMS; i++) {
      const spot = new THREE.SpotLight('#fff1d2', 0, 1300, 0.5, 0.6, 0.7);
      scene.add(spot, spot.target);
      this.beams.push(spot);
    }

    this.groundMat = new THREE.MeshStandardMaterial({
      vertexColors: true, map: TX.groundDetail(), normalMap: TX.groundNormal(), normalScale: new THREE.Vector2(0.6, 0.6),
      roughness: 0.97, side: THREE.DoubleSide,
    });
    this.waterMat = new THREE.MeshStandardMaterial({
      color: '#2d5f7e', transparent: true, opacity: 0.82, roughness: 0.06, metalness: 0.15,
      normalMap: TX.waterNormal(), normalScale: new THREE.Vector2(0.35, 0.35),
    });
    const glow = { map: TX.glowTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending };
    this.haloMat = new THREE.PointsMaterial({ ...glow, color: '#ffdf9e', size: 46, opacity: 0 });
    this.poolMat = new THREE.MeshBasicMaterial({ ...glow, color: '#ffcf80', opacity: 0, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });

    for (const name of ['board', 'track', 'switch', 'signal', 'scenery', 'train', 'fx']) {
      this[`${name}Group`] = new THREE.Group();
      scene.add(this[`${name}Group`]);
    }
    this.vehicles = new Map();   // key -> 3D vehicle in use
    this.spare = new Map();      // reference -> vehicles ready to be reused
    this.switches = new Map();   // piece id -> rails and lantern
    this.signals = new Map();    // signal id -> 3D signal
    this.flashes = new Map();    // piece id -> seconds left
    this.odo = new Map();
    this.tunnelK = new Map();
    this.puffs = [];

    this.dirtyStatic = true;
    this.lastLive = 0;
    const live = () => { this.liveDirty = true; };
    const changed = () => { this.dirtyStatic = true; };
    app.on('layout', changed);
    app.on('terrain', changed);
    app.on('layout-live', live);
    app.on('terrain-live', live);
    app.on('signals', () => { this.dirtySignals = true; });
    app.on('tool', () => { this.shadowDirty = true; });
    app.on('switch', (piece) => {
      if (piece && this.switches.has(piece.id)) this.updateSwitch(piece, true);
      else this.dirtyStatic = true;
    });

    this.raycaster = new THREE.Raycaster();
    renderer.domElement.addEventListener('pointerdown', (e) => { this.downAt = { x: e.clientX, y: e.clientY }; });
    renderer.domElement.addEventListener('pointerup', (e) => this.onClick(e));

    this.setTime(app.time);
    app.on('time', () => this.setTime(app.time));
    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
    this.resetCamera();
  }

  resize() {
    const r = this.container.getBoundingClientRect();
    this.w = Math.max(10, r.width);
    this.h = Math.max(10, r.height);
    this.renderer.setSize(this.w, this.h);
    this.camera.aspect = this.w / this.h;
    this.camera.updateProjectionMatrix();
    if (!this.userView && this.camMode === 'orbit') this.resetCamera();
    // resizing clears the picture, and the next frame comes too late
    if (this.terrainMesh && this.visible) this.renderer.render(this.scene, this.camera);
  }

  // Frame the whole baseboard.
  resetCamera() {
    const b = this.app.layout.board;
    const cx = b.w / 2, cz = -b.d / 2;
    const vfov = (this.camera.fov * Math.PI) / 180;
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * this.camera.aspect);
    const dist = Math.max((b.w * 0.55) / Math.tan(hfov / 2), (b.d * 1.1) / Math.tan(vfov / 2)) * 0.95;
    const elev = 0.78; // radians above the horizon
    this.camera.position.set(cx, Math.sin(elev) * dist, cz + Math.cos(elev) * dist);
    this.controls.target.set(cx, 0, cz);
    this.controls.update();
    this.userView = false;
    this.placeRoom();
  }

  placeRoom() {
    const b = this.app.layout.board;
    const span = Math.max(b.w, b.d);
    const cx = b.w / 2, cz = -b.d / 2;
    const radius = Math.max(5200, span * 1.5), height = radius * 0.62;
    this.floor.scale.setScalar(radius);
    this.floor.position.set(cx, FLOOR, cz);
    this.floor.material.map.repeat.setScalar(radius / 340);
    this.backdrop.scale.set(radius, height, radius);
    this.backdrop.position.set(cx, FLOOR + height / 2, cz);
    const cam = this.sun.shadow.camera;
    cam.left = -span * 0.75; cam.right = span * 0.75; cam.top = span * 0.75; cam.bottom = -span * 0.75;
    cam.near = 10; cam.far = span * 4;
    cam.updateProjectionMatrix();
    this.setTime(this.app.time);
  }

  // Lighting for a time of day in hours (sunrise at 6, sunset at 20).
  setTime(hours) {
    const b = this.app.layout.board;
    const span = Math.max(b.w, b.d);
    const cx = b.w / 2, cz = -b.d / 2;
    const arc = ((hours - 6) / 14) * Math.PI;
    const up = hours > 6 && hours < 20 ? Math.sin(arc) : 0;
    const day = smooth(0, 0.42, up);
    const low = 1 - smooth(0.05, 0.6, up); // golden hour
    this.night = 1 - day;
    // the sun runs from east to west; at night a faint moon takes over
    const h = Math.max(0.28, up);
    const side = day > 0.02 ? Math.cos(arc) : 0.5;
    this.sun.position.set(cx + span * 1.1 * side - span * 0.25, span * 1.25 * h, cz + span * 0.6);
    this.sun.target.position.set(cx, 0, cz);
    this.sun.color.set('#fff3e0').lerp(new THREE.Color('#ff9a4a'), low * 0.75).lerp(new THREE.Color('#8fb0ff'), this.night);
    this.sun.intensity = 0.32 + 2.4 * day;
    this.hemi.color.set('#e4f0ff').lerp(new THREE.Color('#3a5088'), this.night);
    this.hemi.groundColor.set('#6b5a44').lerp(new THREE.Color('#0d1020'), this.night);
    this.hemi.intensity = 0.32 + 0.8 * day;
    this.scene.environmentIntensity = 0.03 + 0.32 * day;
    this.backdropMat.color.set('#ffffff').lerp(new THREE.Color('#ffc79a'), low * day * 0.8).lerp(new THREE.Color('#0b1328'), this.night);
    this.scene.background = this.backdropMat.color.clone().multiplyScalar(0.72);
    this.haloMat.opacity = 0.75 * this.night;
    this.poolMat.opacity = 0.5 * this.night;
    setNight(this.night);
    this.shadowDirty = true;
  }

  setCamMode(mode) {
    this.camMode = mode;
    this.userView = true;
    this.controls.enabled = mode === 'orbit';
    if (mode === 'orbit') {
      const dir = new THREE.Vector3();
      this.camera.getWorldDirection(dir);
      this.controls.target.copy(this.camera.position).addScaledVector(dir, 600);
      this.controls.update();
    }
    this.app.emit('cammode', mode);
  }

  clear(group) {
    for (const c of [...group.children]) {
      group.remove(c);
      c.traverse((o) => { if (o.geometry && !o.userData.shared) o.geometry.dispose(); o.dispose?.(); });
    }
  }

  // ================================================================ static
  rebuildStatic() {
    const L = this.app.layout;
    this.samples = trackSamples(L, 8);
    this.carve = carveTerrain(L, this.samples);
    this.buildTerrain();
    this.clear(this.trackGroup);
    const { group, ballast } = buildTrack(L, this.samples, (x, y) => this.groundAt(x, y));
    this.trackGroup.add(group);
    this.ballastMesh = ballast;
    this.clear(this.switchGroup);
    this.switches.clear();
    for (const p of L.pieces) if (isSwitchable(pieceGeometry(p))) this.updateSwitch(p);
    this.buildScenery();
    this.buildSignals();
    this.shadowDirty = true;
  }

  updateSwitch(piece, flash = false) {
    const old = this.switches.get(piece.id);
    if (old) {
      this.switchGroup.remove(old);
      old.traverse((o) => o.geometry?.dispose());
    }
    const obj = buildSwitch(piece, this.samples.filter((r) => r.pid === piece.id));
    this.switchGroup.add(obj);
    this.switches.set(piece.id, obj);
    if (flash) this.flashes.set(piece.id, FLASH);
    this.shadowDirty = true;
  }

  // Height of the rendered (carved) terrain.
  groundAt(x, y) {
    return this.carve ? carvedHeight(this.carve, x, y) : 0;
  }

  buildTerrain() {
    const g = this.boardGroup;
    this.clear(g);
    const L = this.app.layout;
    const T = L.terrain;
    const c = this.carve;
    const { nx, ny, xs, ys, heights } = c;
    const N = nx * ny;
    const pos = new Float32Array(N * 3), col = new Float32Array(N * 3), uv = new Float32Array(N * 2);
    const rock = PAINTS[3].color;
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        const x = xs[i], y = ys[j], h = heights[k];
        pos[k * 3] = x; pos[k * 3 + 1] = h; pos[k * 3 + 2] = -y;
        uv[k * 2] = x / 160; uv[k * 2 + 1] = y / 160;
        // paint from the stored grid (nearest cell)
        const ti = Math.min(T.nx - 1, Math.round(x / T.cell)), tj = Math.min(T.ny - 1, Math.round(y / T.cell));
        let pc = PAINTS[T.paint[tj * T.nx + ti]]?.color || PAINTS[0].color;
        // steep slopes show rock
        const hx = heights[j * nx + Math.min(nx - 1, i + 1)] - heights[j * nx + Math.max(0, i - 1)];
        const hy = heights[Math.min(ny - 1, j + 1) * nx + i] - heights[Math.max(0, j - 1) * nx + i];
        const slope = Math.hypot(hx, hy) / (2 * c.cell);
        const r = Math.min(1, Math.max(0, (slope - 0.7) * 1.4));
        const mix = (a, b) => a + (b - a) * r;
        pc = [mix(pc[0], rock[0]), mix(pc[1], rock[1]), mix(pc[2], rock[2])];
        const lift = 1.08 * (1 + Math.max(-0.15, Math.min(0.08, h / 900)));
        col[k * 3] = Math.pow(Math.min(1, (pc[0] / 255) * lift), 2.2);
        col[k * 3 + 1] = Math.pow(Math.min(1, (pc[1] / 255) * lift), 2.2);
        col[k * 3 + 2] = Math.pow(Math.min(1, (pc[2] / 255) * lift), 2.2);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(terrainIndices(c));
    geo.computeVertexNormals();
    const terrain = new THREE.Mesh(geo, this.groundMat);
    terrain.receiveShadow = true;
    terrain.castShadow = true;
    g.add(terrain);
    this.terrainMesh = terrain;

    // board sides (plywood) and frame
    const side = [], sideUV = [];
    const P = (i, j) => ({ x: xs[i], h: heights[j * nx + i], z: -ys[j] });
    const edge = (pts) => {
      let u = 0;
      for (let n = 0; n < pts.length - 1; n++) {
        const [a, b] = [pts[n], pts[n + 1]];
        const du = Math.hypot(b.x - a.x, b.z - a.z) / 200;
        side.push(a.x, a.h, a.z, a.x, BOARD_BOTTOM, a.z, b.x, b.h, b.z);
        side.push(b.x, b.h, b.z, a.x, BOARD_BOTTOM, a.z, b.x, BOARD_BOTTOM, b.z);
        sideUV.push(u, a.h / 200, u, BOARD_BOTTOM / 200, u + du, b.h / 200, u + du, b.h / 200, u, BOARD_BOTTOM / 200, u + du, BOARD_BOTTOM / 200);
        u += du;
      }
    };
    const south = [], north = [], west = [], east = [];
    for (let i = 0; i < nx; i++) { south.push(P(i, 0)); north.push(P(nx - 1 - i, ny - 1)); }
    for (let j = 0; j < ny; j++) { east.push(P(nx - 1, j)); west.push(P(0, ny - 1 - j)); }
    edge(south); edge(east); edge(north); edge(west);
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(side), 3));
    sg.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(sideUV), 2));
    sg.computeVertexNormals();
    const plywood = TX.planks('#8a6a48', 19);
    const sides = new THREE.Mesh(sg, tm({ map: plywood, roughness: 0.75, side: THREE.DoubleSide }));
    sides.castShadow = true;
    sides.receiveShadow = true;
    g.add(sides);
    const legMat = mat('#5d4430', { roughness: 0.6 });
    const lx = [60, L.board.w - 60], lz = [-60, -L.board.d + 60];
    if (L.board.w > 2600) lx.splice(1, 0, L.board.w / 2);
    for (const x of lx) for (const z of lz) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(50, 580, 50), legMat);
      leg.position.set(x, BOARD_BOTTOM - 290, z);
      leg.castShadow = true;
      g.add(leg);
    }
    // water
    let minH = Infinity;
    for (const h of heights) minH = Math.min(minH, h);
    this.water = null;
    if (minH < WATER_LEVEL) {
      this.waterMat.normalMap.repeat.set(L.board.w / 300, L.board.d / 300);
      const water = new THREE.Mesh(new THREE.PlaneGeometry(L.board.w, L.board.d), this.waterMat);
      water.rotation.x = -Math.PI / 2;
      water.position.set(L.board.w / 2, WATER_LEVEL, -L.board.d / 2);
      water.receiveShadow = true;
      g.add(water);
      this.water = water;
    }
    this.buildTufts();
  }

  // Grass tufts scattered on grass and meadow areas.
  buildTufts() {
    const L = this.app.layout;
    const c = this.carve;
    const T = L.terrain;
    const R = TX.rng(1234);
    const count = Math.min(9000, Math.round((L.board.w * L.board.d) / 380));
    const blockers = L.scenery.filter((s) => !['tree', 'conifer', 'bush', 'rock', 'people', 'lamp', 'signal', 'fence'].includes(s.kind)).map((s) => {
      const st = sceneryType(s.kind);
      return st ? { x: s.x, y: s.y, r: Math.hypot(st.w, st.d) * 0.5 * (s.scale || 1) } : null;
    }).filter(Boolean);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), s = new THREE.Vector3();
    const list = [];
    for (let n = 0; n < count * 3 && list.length < count; n++) {
      const x = R() * L.board.w, y = R() * L.board.d;
      const ti = Math.min(T.nx - 1, Math.round(x / T.cell)), tj = Math.min(T.ny - 1, Math.round(y / T.cell));
      const paint = T.paint[tj * T.nx + ti];
      if (paint > 1) continue;
      const ci = Math.round(x / c.cell), cj = Math.round(y / c.cell);
      const k = cj * c.nx + ci;
      if (c.nearD[k] < 34 || c.cls[k] !== CLASS_NONE) continue;
      const h = this.groundAt(x, y);
      if (h < WATER_LEVEL + 1) continue;
      if (blockers.some((b) => Math.hypot(b.x - x, b.y - y) < b.r)) continue;
      list.push({ x, y, h, rot: R() * Math.PI, sc: 0.6 + R() * 0.8 });
    }
    if (!list.length) return;
    const geo = new THREE.BufferGeometry();
    // two crossed quads, 10 mm wide, 8 mm high
    const p = [], uv = [], idx = [];
    for (let k = 0; k < 2; k++) {
      const a = k * Math.PI / 2, dx = Math.cos(a) * 3.5, dz = Math.sin(a) * 3.5, b = k * 4;
      p.push(-dx, 0, -dz, dx, 0, dz, dx, 5, dz, -dx, 5, -dz);
      uv.push(0, 0, 1, 0, 1, 1, 0, 1);
      idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
    geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const matT = tm({ map: TX.tuftTexture(), alphaTest: 0.45, side: THREE.DoubleSide, roughness: 1 });
    const im = new THREE.InstancedMesh(geo, matT, list.length);
    const up = new THREE.Vector3(0, 1, 0);
    list.forEach((t, i) => {
      q.setFromAxisAngle(up, t.rot);
      v.set(t.x, t.h - 0.3, -t.y);
      s.set(t.sc, t.sc, t.sc);
      m4.compose(v, q, s);
      im.setMatrixAt(i, m4);
    });
    im.receiveShadow = true;
    this.boardGroup.add(im);
  }

  // ================================================================ scenery
  buildScenery() {
    const g = this.sceneryGroup;
    this.clear(g);
    const L = this.app.layout;
    const byKind = new Map();
    const lamps = [];
    for (const s of L.scenery) {
      const st = sceneryType(s.kind);
      if (!st) continue;
      const k = s.scale || 1, rot = s.rot || 0;
      const c = Math.cos(rot), sn = Math.sin(rot);
      // models stand on the lowest point of their footprint
      let z = Infinity;
      for (const [dx, dy] of [[0, 0], [-0.45, -0.45], [0.45, -0.45], [-0.45, 0.45], [0.45, 0.45]]) {
        const lx = dx * st.w * k, ly = dy * st.d * k;
        z = Math.min(z, this.groundAt(s.x + lx * c - ly * sn, s.y + lx * sn + ly * c));
      }
      if (s.z != null) z = s.z;
      if (!byKind.has(s.kind)) byKind.set(s.kind, []);
      byKind.get(s.kind).push({ pos: [s.x, z, -s.y], rot, scale: [k, k, k] });
      for (const [gx, gy, gz] of prototype(st).glows) {
        const x = s.x + (gx * c + gz * sn) * k, y = s.y + (gx * sn - gz * c) * k;
        lamps.push([x, z + gy * k, -y, this.groundAt(x, y)]);
      }
    }
    for (const [kind, items] of byKind) {
      for (const part of prototype(sceneryType(kind)).parts) {
        const im = instances(part.geometry, part.material, items, part.cast);
        im.userData.shared = true;
        g.add(im);
      }
    }
    if (lamps.length) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(lamps.flatMap(([x, y, z]) => [x, y, z]), 3));
      g.add(new THREE.Points(geo, this.haloMat));
      const pool = new THREE.CircleGeometry(95, 24);
      pool.rotateX(-Math.PI / 2);
      const pools = instances(pool, this.poolMat, lamps.map(([x, , z, ground]) => ({ pos: [x, ground + 7, z], rot: 0, scale: [1, 1, 1] })), false);
      pools.receiveShadow = false;
      g.add(pools);
    }
  }

  // ================================================================ signals
  buildSignals() {
    this.clear(this.signalGroup);
    this.signals.clear();
    const L = this.app.layout;
    for (const sig of L.signals) {
      const p = findPiece(L, sig.pid);
      const g = p && pieceGeometry(p);
      if (!g) continue;
      const q = routePose(p, g, g.routes[sig.ri], sig.s);
      const a = q.a + (sig.dir < 0 ? Math.PI : 0);
      const x = q.x + Math.sin(a) * SIGNAL_OFFSET, y = q.y - Math.cos(a) * SIGNAL_OFFSET;
      const obj = buildSignal(sig.kind);
      obj.position.set(x, Math.min(q.z, Math.max(q.z - 14, this.groundAt(x, y))), -y);
      obj.rotation.y = a;
      this.signalGroup.add(obj);
      this.signals.set(sig.id, obj);
    }
    this.dirtySignals = false;
    this.shadowDirty = true;
  }

  // ================================================================ trains
  vehicle(key, ref) {
    let obj = this.vehicles.get(key);
    if (obj) return obj;
    obj = this.spare.get(ref)?.pop() || buildStock(stock(ref));
    obj.userData.ref = ref;
    obj.rotation.order = 'YZX';
    this.vehicles.set(key, obj);
    this.trainGroup.add(obj);
    this.shadowDirty = true;
    return obj;
  }

  updateTrains(dt) {
    const L = this.app.layout;
    const seen = new Set();
    const beams = [];
    for (const train of L.trains) {
      const cars = carPoses(L, train);
      // lamps and interior lights come on at night and in tunnels
      const inTunnel = cars.some((c) => terrainHeight(L.terrain, c.x, c.y) > c.z + TUNNEL_CLEARANCE);
      const k0 = this.tunnelK.get(train.id) || 0;
      const k = k0 + ((inTunnel ? 1 : 0) - k0) * Math.min(1, dt * 5);
      this.tunnelK.set(train.id, k);
      const dark = Math.max(k, this.night);
      const odo = train.odo || 0;
      const moved = odo - (this.odo.get(train.id) ?? odo);
      this.odo.set(train.id, odo);
      if (moved) this.shadowDirty = true;
      const powered = cars.some((c) => c.st?.kind === 'loco');
      cars.forEach((car, i) => {
        const key = `${train.id}:${car.index}:${car.ref}`;
        seen.add(key);
        const obj = this.vehicle(key, car.ref);
        const dir = car.flip ? -1 : 1;
        obj.position.set(car.x, car.z + RAIL_TOP, -car.y);
        obj.rotation.y = car.a + (car.flip ? Math.PI : 0);
        obj.rotation.z = dir * car.pitch;
        const role = i === 0 ? 'head' : i === cars.length - 1 ? 'tail' : 'mid';
        animateStock(obj, moved * dir, dir, powered, dark, role);
        const ud = obj.userData;
        if (ud.bodyLen && role === 'head' && dark > 0.02) {
          beams.push({ obj, dir, dark, rank: (train.id === this.app.activeTrain ? 2 : 0) + k });
        }
        if (ud.chimney && train.speed > 1) this.steam(ud, train, dt);
      });
    }
    for (const [key, obj] of this.vehicles) {
      if (seen.has(key)) continue;
      this.vehicles.delete(key);
      this.trainGroup.remove(obj);
      const ref = obj.userData.ref;
      if (!this.spare.has(ref)) this.spare.set(ref, []);
      this.spare.get(ref).push(obj);
      this.shadowDirty = true;
    }
    beams.sort((p, q) => q.rank - p.rank);
    this.beams.forEach((spot, i) => {
      const b = beams[i];
      if (!b) { spot.intensity = 0; return; }
      const { bodyLen, lampY } = b.obj.userData;
      b.obj.updateMatrixWorld();
      spot.position.set(b.dir * (bodyLen / 2 + 3), lampY, 0).applyMatrix4(b.obj.matrixWorld);
      spot.target.position.set(b.dir * (bodyLen / 2 + 500), -10, 0).applyMatrix4(b.obj.matrixWorld);
      spot.target.updateMatrixWorld();
      spot.intensity = 620 * b.dark;
    });
  }

  steam(ud, train, dt) {
    ud.smokeClock = (ud.smokeClock || 0) + dt;
    if (ud.smokeClock < Math.max(0.07, 0.45 - train.speed / 900)) return;
    ud.smokeClock = 0;
    const p = new THREE.Vector3();
    ud.chimney.getWorldPosition(p);
    this.emitPuff(p);
  }

  emitPuff(pos) {
    let s = this.puffs.find((p) => !p.visible);
    if (!s) {
      if (this.puffs.length > 120) return;
      s = new THREE.Sprite(new THREE.SpriteMaterial({ map: TX.smokeTexture(), transparent: true, depthWrite: false, opacity: 0.8 }));
      this.puffs.push(s);
      this.fxGroup.add(s);
    }
    s.visible = true;
    s.position.copy(pos);
    s.userData.age = 0;
    s.userData.vx = (Math.random() - 0.5) * 8;
    s.userData.vz = (Math.random() - 0.5) * 8;
    s.scale.setScalar(10);
  }

  updatePuffs(dt) {
    for (const s of this.puffs) {
      if (!s.visible) continue;
      const u = s.userData;
      u.age += dt;
      if (u.age > 2.6) { s.visible = false; continue; }
      s.position.y += dt * 38;
      s.position.x += u.vx * dt;
      s.position.z += u.vz * dt;
      s.scale.setScalar(10 + u.age * 26);
      s.material.opacity = 0.75 * (1 - u.age / 2.6);
    }
  }

  updateCamera(dt) {
    const L = this.app.layout;
    if (this.camMode === 'orbit') {
      this.controls.update();
      return;
    }
    const train = L.trains.find((t) => t.id === this.app.activeTrain) || L.trains[0];
    const front = train && carPoses(L, train)[0];
    if (!front) return;
    const dir = new THREE.Vector3(Math.cos(front.a), 0, -Math.sin(front.a));
    const base = new THREE.Vector3(front.x, front.z + 10, -front.y);
    if (this.camMode === 'cab') {
      const pos = base.clone().addScaledVector(dir, front.length / 2 + 4);
      pos.y += 30;
      // look at the track ahead rather than straight on in curves
      const look = this.trackAhead(train, 260) || pos.clone().addScaledVector(dir, 400);
      look.y += 22;
      this._cab = this._cab && this._cabId === train.id ? this._cab.lerp(look, 1 - Math.exp(-dt * 6)) : look;
      this._cabId = train.id;
      this.camera.position.copy(pos);
      this.camera.lookAt(this._cab);
      return;
    }
    const want = base.clone().addScaledVector(dir, -380);
    want.y = Math.max(want.y + 170, this.groundAt(want.x, -want.z) + 60);
    const k = 1 - Math.exp(-dt * 3);
    this.camera.position.lerp(want, k);
    const look = base.clone().addScaledVector(dir, 150);
    this._look = this._look ? this._look.lerp(look, k) : look;
    this.camera.lookAt(this._look);
  }

  trackAhead(train, dist) {
    const path = pathAhead(this.app.layout, train.head, dist);
    const seg = path[path.length - 1];
    if (!seg) return null;
    const p = findPiece(this.app.layout, seg.pid);
    const g = pieceGeometry(p);
    const q = routePose(p, g, g.routes[seg.ri], seg.s + seg.dir * Math.min(seg.len, dist - seg.d));
    return new THREE.Vector3(q.x, q.z, -q.y);
  }

  // ============================================================ interaction
  onClick(e) {
    if (!this.downAt || Math.hypot(e.clientX - this.downAt.x, e.clientY - this.downAt.y) > 5) return;
    const r = this.renderer.domElement.getBoundingClientRect();
    const px = e.clientX - r.left, py = e.clientY - r.top;
    // signals: nearest head on screen
    const v = new THREE.Vector3();
    for (const sig of this.app.layout.signals) {
      const obj = this.signals.get(sig.id);
      if (!obj) continue;
      v.set(0, sig.kind === 'stop' ? 38 : 52, 0).applyMatrix4(obj.matrixWorld).project(this.camera);
      if (v.z > 1) continue;
      if (Math.hypot((v.x * 0.5 + 0.5) * r.width - px, (0.5 - v.y * 0.5) * r.height - py) < 14) {
        cycleSignal(this.app, sig);
        return;
      }
    }
    this.raycaster.setFromCamera(new THREE.Vector2((px / r.width) * 2 - 1, 1 - (py / r.height) * 2), this.camera);
    const hit = this.raycaster.intersectObjects([this.terrainMesh, this.ballastMesh].filter(Boolean), false)[0];
    if (!hit) return;
    const tp = nearestTrackPoint(this.app.layout, hit.point.x, -hit.point.z, 40);
    const piece = tp && findPiece(this.app.layout, tp.pid);
    if (piece && isSwitchable(pieceGeometry(piece))) toggleSwitch(this.app, piece.id);
  }

  // PNG picture of the current view.
  snapshot() {
    this.renderer.render(this.scene, this.camera);
    return new Promise((done) => { this.renderer.domElement.toBlob(done, 'image/png'); });
  }

  // Lower the resolution on slow machines, raise it back when possible.
  adaptResolution(dt) {
    this.frameTime = (this.frameTime ?? 1 / 60) * 0.95 + dt * 0.05;
    this.sinceAdapt = (this.sinceAdapt || 0) + dt;
    if (this.sinceAdapt < 3) return;
    const max = Math.min(2, window.devicePixelRatio || 1);
    let next = this.pixelRatio;
    if (this.frameTime > 1 / 26) next = Math.max(0.6, this.pixelRatio * 0.8);
    else if (this.frameTime < 1 / 55) next = Math.min(max, this.pixelRatio * 1.15);
    if (Math.abs(next - this.pixelRatio) > 0.02) {
      this.pixelRatio = next;
      this.renderer.setPixelRatio(next);
    }
    this.sinceAdapt = 0;
  }

  frame(dt) {
    if (!this.visible) return;
    const now = performance.now();
    if (this.liveDirty && now - this.lastLive > 180) {
      this.liveDirty = false;
      this.lastLive = now;
      this.dirtyStatic = true;
    }
    if (this.dirtyStatic) { this.dirtyStatic = false; this.rebuildStatic(); }
    if (this.dirtySignals) this.buildSignals();
    for (const sig of this.app.layout.signals) {
      const obj = this.signals.get(sig.id);
      if (obj && obj.userData.aspect !== sig.aspect) {
        obj.userData.aspect = sig.aspect;
        setSignalAspect(obj, sig.aspect);
      }
    }
    const operate = this.app.tool === 'operate';
    for (const [pid, obj] of this.switches) {
      const left = this.flashes.get(pid) || 0;
      if (left > 0) this.flashes.set(pid, left - dt); else this.flashes.delete(pid);
      obj.userData.ribbon.visible = operate || left > 0;
    }
    if (this.water) {
      const { offset } = this.waterMat.normalMap;
      offset.set((offset.x + dt * 0.01) % 1, (offset.y + dt * 0.006) % 1);
    }
    this.updateTrains(dt);
    this.updatePuffs(dt);
    this.updateCamera(dt);
    this.renderer.shadowMap.needsUpdate = this.shadowDirty;
    this.shadowDirty = false;
    this.adaptResolution(dt); // before drawing: it clears the picture
    this.renderer.render(this.scene, this.camera);
  }
}

// Scenery models are built once and drawn as many times as needed.
const prototypes = new Map();
function prototype(st) {
  let p = prototypes.get(st.id);
  if (!p) {
    const g = buildScenery(st);
    p = {
      glows: g.userData.glows,
      parts: g.children.map((m) => ({ geometry: m.geometry, material: m.material, cast: m.castShadow })),
    };
    prototypes.set(st.id, p);
  }
  return p;
}
