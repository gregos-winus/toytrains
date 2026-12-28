import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LAYOUTS } from '../js/layouts/index.js';
import { openEndpoints, worldEndpoints, trackSamples, tunnelPortals, billOfMaterials } from '../js/model.js';
import { stepTrains, carPoses, reverseTrain, uncouple } from '../js/sim.js';
import { checkLayout } from '../js/check.js';
import { carveTerrain, carvedHeight, portalWalls, terrainIndices, CLASS_CUT, CLASS_TUNNEL } from '../js/carve.js';

for (const def of LAYOUTS) {
  test(`layout "${def.id}" is closed, on the board, and its trains run without collision`, () => {
    const L = def.build();
    assert.equal(openEndpoints(L).length, 0, `open ends: ${JSON.stringify(openEndpoints(L).map((e) => [e.x, e.y]))}`);
    for (const p of L.pieces) {
      for (const e of worldEndpoints(p)) {
        assert.ok(e.x > 0 && e.y > 0 && e.x < L.board.w && e.y < L.board.d, `${def.id}: ${p.ref} off board`);
      }
    }
    assert.deepEqual(checkLayout(L).map((i) => `${i.code} ${i.kind || ''} ${Math.round(i.x)},${Math.round(i.y)}`), []);
    // every train of the definition found room on the track
    assert.equal(L.trains.length, (def.build.toString().match(/b\.train\(/g) || []).length);
    for (const t of L.trains) assert.equal(carPoses(L, t).length, t.consist.length, t.name);
    const moving = L.trains.filter((t) => t.throttle > 0);
    assert.ok(def.manual || moving.length >= 1);
    for (let i = 0; i < 60 * 90; i++) {
      for (const ev of stepTrains(L, 1 / 60)) assert.ok(!['collision', 'touch', 'coupled'].includes(ev.type), `${def.id}: ${ev.type} ${ev.train.name}`);
    }
    for (const t of moving) assert.ok(t.odo > 5000, `${t.name} is stuck (${Math.round(t.odo)} mm)`);
    assert.ok(billOfMaterials(L).length > 2);
  });
}

test('complex layouts are really complex', () => {
  const byId = Object.fromEntries(LAYOUTS.map((d) => [d.id, d.build()]));
  const turnouts = (L) => L.pieces.filter((p) => /^61(5|7)/.test(p.ref)).length;
  assert.ok(byId.mainline.pieces.length > 80 && turnouts(byId.mainline) >= 8);
  const heights = byId.mountain.pieces.flatMap((p) => p.h);
  assert.ok(Math.max(...heights) >= 80, 'mountain line has an upper level');
  assert.ok(byId.hbf.pieces.length > 140 && byId.hbf.trains.length >= 6);
  assert.ok(byId.hbf.pieces.some((p) => p.ref === '6157'), 'three-way turnout in the yard');
  // sizes range from a shelf to a large room layout
  const areas = LAYOUTS.map((d) => byId[d.id].board.w * byId[d.id].board.d);
  assert.ok(Math.min(...areas) < 0.6e6 && Math.max(...areas) > 8e6);
});

test('shuttle trains run back and forth on the branch line', () => {
  const L = LAYOUTS.find((d) => d.id === 'branch').build();
  let reversals = 0;
  for (let i = 0; i < 60 * 180; i++) for (const ev of stepTrains(L, 1 / 60)) if (ev.type === 'shuttle') reversals++;
  assert.ok(reversals >= 4, `${reversals}`);
});

test('the shunting puzzle can be played: fetch a wagon and drop it on another siding', () => {
  const L = LAYOUTS.find((d) => d.id === 'shunting').build();
  const loco = L.trains.find((t) => t.name === 'V 60');
  const turnouts = L.pieces.filter((p) => p.ref === '6170');
  const wagons = L.trains.reduce((n, t) => n + t.consist.length, 0);
  const until = (type, limit = 40) => {
    for (let i = 0; i < 60 * limit; i++) if (stepTrains(L, 1 / 60).some((e) => e.type === type)) return true;
    return false;
  };
  loco.throttle = 0.4;                       // straight on to the first siding
  assert.ok(until('coupled'), 'couples to the two wagons');
  assert.equal(loco.consist.length, 3);
  reverseTrain(L, loco);
  loco.throttle = 0.4;
  assert.ok(until('end'), 'pulls back to the end of the headshunt');
  turnouts[0].state = 1;                     // now towards the second siding
  reverseTrain(L, loco);
  loco.throttle = 0.3;
  assert.ok(until('coupled'), 'reaches the wagons of the second siding');
  assert.equal(loco.consist.length, 5);
  const rest = uncouple(L, loco, 3, 999, 'dropped'); // leave three of them there
  assert.equal(rest === loco ? 0 : loco.consist.length, 2);
  assert.equal(L.trains.reduce((n, t) => n + t.consist.length, 0), wagons);
});

test('tunnels are detected and their mouths are open in the rendered terrain', () => {
  const L = LAYOUTS.find((d) => d.id === 'village').build();
  const routes = trackSamples(L);
  const portals = tunnelPortals(routes);
  assert.equal(portals.length, 2);
  const c = carveTerrain(L, routes);
  let cut = 0, tun = 0;
  for (const v of c.cls) { if (v === CLASS_CUT) cut++; if (v === CLASS_TUNNEL) tun++; }
  assert.ok(cut > 0 && tun > 0);
  // triangles joining a cutting and a tunnel are removed near each portal
  const full = (c.nx - 1) * (c.ny - 1) * 2 * 3;
  assert.ok(terrainIndices(c).length < full);
  // the track is visible (terrain carved down) just outside each portal
  for (const p of portals) {
    const x = p.x + Math.cos(p.a) * 40, y = p.y + Math.sin(p.a) * 40;
    const i = Math.round(x / c.cell), j = Math.round(y / c.cell);
    assert.ok(c.heights[j * c.nx + i] <= p.z + 1, 'cutting in front of the portal');
    const xi = p.x - Math.cos(p.a) * 60, yi = p.y - Math.sin(p.a) * 60;
    const ii = Math.round(xi / c.cell), ji = Math.round(yi / c.cell);
    assert.ok(c.heights[ji * c.nx + ii] > p.z + 80, 'terrain above the vault inside');
  }
});

test('the head walls of the tunnels hide every hole made in the terrain', () => {
  for (const def of LAYOUTS) {
    const L = def.build();
    const routes = trackSamples(L);
    const c = carveTerrain(L, routes);
    const walls = portalWalls(routes, (x, y) => carvedHeight(c, x, y));
    const kept = new Set();
    const idx = terrainIndices(c);
    for (let i = 0; i < idx.length; i += 3) kept.add(`${idx[i]},${idx[i + 1]},${idx[i + 2]}`);
    for (let j = 0; j < c.ny - 1; j++) {
      for (let i = 0; i < c.nx - 1; i++) {
        const a = j * c.nx + i, e = a + c.nx;
        for (const tri of [[a, a + 1, e], [a + 1, e + 1, e]]) {
          if (kept.has(tri.join())) continue;
          const top = Math.max(...tri.map((k) => c.heights[k]));
          const x = c.xs[i] + c.cell / 2, y = c.ys[j] + c.cell / 2;
          const hidden = walls.some((w) => {
            const dx = x - w.x, dy = y - w.y;
            const along = dx * Math.cos(w.a) + dy * Math.sin(w.a), lat = -dx * Math.sin(w.a) + dy * Math.cos(w.a);
            return Math.abs(lat) < w.width / 2 && along > -90 && along < 25 && top <= w.z + w.height + 1;
          });
          assert.ok(hidden, `${def.id}: hole at ${Math.round(x)}, ${Math.round(y)}, ${Math.round(top)} mm high`);
        }
      }
    }
  }
});
