import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLayout, touch, worldEndpoints, serialize, deserialize, pruneTrackRefs } from '../js/model.js';
import { Builder } from '../js/layouts/builder.js';
import {
  stepTrains, signalBlock, uncouple, coupleTouching, touching, runningOrder, trainLength,
  carPoses, placeTrain, reverseTrain, poseBehind,
} from '../js/sim.js';
import { biarc, pathEnd, pathLength, minRadius, splitSegs } from '../js/geom.js';

const DT = 1 / 60;
const run = (L, s, each) => {
  const all = [];
  for (let i = 0; i < s / DT; i++) {
    const ev = stepTrains(L, DT);
    all.push(...ev);
    if (each) each(ev, i * DT);
  }
  return all;
};
function oval(straights = 6) {
  const L = createLayout({ width: 3000, depth: 1200 });
  const b = new Builder(L);
  const c = b.at(600, 150, 0);
  c.straight(straights).left('6125', 5).straight(straights).left('6125', 5);
  return { L, b, c, p: c.pieces };
}
const signal = (L, piece, s, extra = {}) => {
  const sig = { id: L.nextId++, pid: piece.id, ri: 0, s, dir: 1, kind: 'block', mode: 'auto', ...extra };
  L.signals.push(sig);
  return sig;
};

test('a train stops before a red signal and leaves when it turns green', () => {
  const { L, b, p } = oval();
  const sig = signal(L, p[5], 150, { mode: 'red' });
  const t = b.train('A', ['4234', '5125'], p[2], 50, 1, 0.8);
  run(L, 20);
  assert.equal(t.speed, 0);
  assert.equal(t.waiting, 'signal');
  assert.equal(t.head.pid, p[5].id);
  assert.ok(Math.abs(t.head.s - 138) < 2, `stopped at ${t.head.s}`);
  sig.mode = 'green';
  run(L, 3);
  assert.ok(t.speed > 100);
});

test('signals only apply to their own direction', () => {
  const { L, b, p } = oval();
  signal(L, p[5], 150, { mode: 'red', dir: -1 });
  const t = b.train('A', ['4234'], p[2], 50, 1, 0.8);
  run(L, 12);
  assert.ok(t.speed > 0);
});

test('one train circulates on a loop with a single automatic signal', () => {
  const { L, b, p } = oval();
  signal(L, p[5], 150);
  const t = b.train('A', ['4234', '5125'], p[2], 50, 1, 1);
  run(L, 60);
  assert.ok(t.speed > 0 && t.odo > 10000, `odo ${t.odo}`);
});

test('three trains share a loop safely with block signals', () => {
  const { L, b, p } = oval(8);
  for (const k of [3, 9, 15, 22]) signal(L, p[k], 40);
  const ts = [
    b.train('fast', ['4375', '5161'], p[2], 150, 1, 1),
    b.train('slow', ['4225', '5205'], p[12], 50, 1, 0.5),
    b.train('mid', ['4064', '5205'], p[20], 50, 1, 0.6),
  ];
  let held = 0;
  const ev = run(L, 240, () => { if (ts[0].waiting === 'signal') held++; });
  assert.deepEqual([...new Set(ev.map((e) => e.type))].filter((x) => ['collision', 'touch', 'coupled'].includes(x)), []);
  assert.ok(held > 60, 'the fast train had to wait');
  for (const t of ts) assert.ok(t.odo > 8000, `${t.name} ${t.odo}`);
});

test('without signals the faster train runs into the slower one', () => {
  const { L, b, p } = oval(8);
  b.train('fast', ['4375', '5161'], p[2], 150, 1, 1);
  b.train('slow', ['4225', '5205'], p[12], 50, 1, 0.3);
  const ev = run(L, 90);
  assert.ok(ev.some((e) => e.type === 'collision'));
  assert.equal(L.trains.length, 2);
});

test('two trains waiting for the same junction are let in one at a time', () => {
  for (const [ka, kb] of [[0.5, 0.5], [0.9, 0.3], [0.3, 0.9]]) {
    const L = createLayout({ width: 4000, depth: 600 });
    const b = new Builder(L);
    const main = b.at(100, 200, 0).straight(5);
    const x = main.place('6171', 1, 0); // trailing turnout, siding above the main line
    main.straight(8);
    const side = b.from(x, 2).left('6138').straight(4);
    assert.ok(Math.abs(worldEndpoints(side.pieces[3])[1].y - 263.3) < 0.2, 'parallel siding');
    signal(L, main.pieces[4], 100);
    signal(L, side.pieces[1], 100, { dir: -1 }); // the siding was laid away from the turnout
    const t1 = b.train('A', ['4234', '5125'], main.pieces[3], 150, 1, ka);
    const t2 = b.train('B', ['4064', '5205'], side.pieces[2], 40, -1, kb);
    assert.ok(t1 && t2);
    let closest = Infinity;
    const ev = run(L, 12, () => {
      const [p, q] = [poseBehind(L, t1, 0), poseBehind(L, t2, 0)];
      closest = Math.min(closest, Math.hypot(p.x - q.x, p.y - q.y));
    });
    const types = ev.map((e) => e.type);
    assert.ok(!types.includes('collision') && !types.includes('touch'), `${ka}/${kb}: ${types}`);
    assert.ok(Math.max(t1.odo || 0, t2.odo || 0) > 900, 'one of them went through');
    assert.ok(Math.min(t1.odo || 0, t2.odo || 0) < 260, 'the other one waited');
    assert.ok(closest > 26);
  }
});

test('a block ends at the next signal in the same direction', () => {
  const { L, p } = oval();
  const a = signal(L, p[1], 0), c = signal(L, p[4], 0);
  signal(L, p[3], 0, { dir: -1 });
  const block = signalBlock(L, a);
  const len = block.reduce((s, x) => s + x.b - x.a, 0);
  assert.ok(Math.abs(len - 600) < 0.01, `block ${len}`);
  assert.ok(signalBlock(L, c).length > 10, 'wraps around to the first signal');
});

test('passenger trains call at station stops, freight trains run through', () => {
  const { L, b, p } = oval();
  signal(L, p[4], 100, { kind: 'stop', dwell: 5 });
  const t = b.train('passenger', ['4234', '5125'], p[2], 50, 1, 0.6);
  const ev = run(L, 60);
  const calls = ev.filter((e) => e.type === 'station').length;
  assert.ok(calls >= 2 && calls <= 6, `${calls} calls`);
  assert.ok(t.odo > 5000);
  L.trains.length = 0;
  b.train('freight', ['4175', '5205'], p[2], 50, 1, 0.8);
  assert.equal(run(L, 60).filter((e) => e.type === 'station').length, 0);
});

test('a loco couples to a rake, pulls it away and sets it back', () => {
  const L = createLayout({ width: 3000, depth: 400 });
  const b = new Builder(L);
  const c = b.at(60, 200, 0).startBuffer().straight(11).buffer();
  const p = c.pieces;
  b.train('rake', ['5205', '5220'], p[9], 100, 1);
  const loco = b.train('V 60', ['4225'], p[2], 100, 1, 0.4);
  const ev = run(L, 60, (e) => { if (e.some((x) => x.type === 'coupled')) loco.done = true; });
  assert.ok(ev.some((e) => e.type === 'coupled'));
  assert.equal(L.trains.length, 1);
  assert.equal(L.trains[0], loco);
  assert.deepEqual(runningOrder(loco).map((x) => x.ref), ['5205', '5220', '4225'], 'the loco pushes');
  assert.ok(Math.abs(trainLength(loco) - (116 + 99 + 120)) < 1e-6);
  // vehicles stay contiguous
  const cars = carPoses(L, loco);
  for (let i = 1; i < cars.length; i++) {
    const a = cars[i - 1].ends[1], d = cars[i].ends[0];
    assert.ok(Math.hypot(a.x - d.x, a.y - d.y) < 0.5);
  }
  // pull back, then drop the wagons
  const before = carPoses(L, loco).map((x) => [x.ref, x.x]);
  reverseTrain(L, loco);
  const after = carPoses(L, loco).map((x) => [x.ref, x.x]).reverse();
  before.forEach(([ref, x], i) => { assert.equal(after[i][0], ref); assert.ok(Math.abs(after[i][1] - x) < 0.6); });
  loco.throttle = 0.4;
  run(L, 4);
  loco.throttle = 0;
  run(L, 3);
  const left = uncouple(L, loco, 1, 500, 'rake 2');
  assert.deepEqual(loco.consist, ['4225']);
  assert.equal(left.consist.length, 2);
  assert.equal(touching(L, loco).train, left);
  const x0 = carPoses(L, left)[0].x;
  loco.throttle = 0.4;
  run(L, 3);
  assert.equal(carPoses(L, left)[0].x, x0, 'the rake stays where it was dropped');
  assert.ok(Math.abs(carPoses(L, loco)[0].x - x0) > 150);
  assert.equal(touching(L, loco), null);
});

test('coupling at speed is a collision', () => {
  const L = createLayout({ width: 3000, depth: 400 });
  const b = new Builder(L);
  const c = b.at(60, 200, 0).startBuffer().straight(12).buffer();
  b.train('rake', ['5205'], c.pieces[11], 100, 1);
  const t = b.train('fast', ['4375'], c.pieces[2], 100, 1, 1);
  const ev = run(L, 20);
  assert.ok(ev.some((e) => e.type === 'collision'));
  assert.equal(L.trains.length, 2);
  // now that it stands against the wagon it can be coupled by hand
  assert.ok(coupleTouching(L, t));
  assert.equal(L.trains.length, 1);
});

test('splitting and joining keeps every vehicle where it stands', () => {
  const { L, b, p } = oval();
  const t = b.train('A', ['4234', '5125', '5205', '5220'], p[8], 100, 1);
  for (const reversed of [false, true]) {
    if (reversed) reverseTrain(L, t);
    const where = () => new Map(L.trains.flatMap((x) => carPoses(L, x)).map((c) => [c.ref, c]));
    const before = where();
    const rest = uncouple(L, t, 2, 900 + reversed, 'rest');
    const mid = where();
    const merged = coupleTouching(L, L.trains.find((x) => x.consist.includes('4234')));
    assert.ok(merged, 'coupled again');
    const end = where();
    for (const [ref, c] of before) for (const m of [mid, end]) {
      assert.ok(Math.hypot(m.get(ref).x - c.x, m.get(ref).y - c.y) < 0.8, `${ref} moved`);
      const facing = (q) => q.a + (q.flip ? Math.PI : 0);
      assert.ok(Math.cos(facing(m.get(ref)) - facing(c)) > 0.999, `${ref} turned round`);
    }
    assert.ok(rest);
    assert.equal(L.trains.length, 1);
    Object.assign(t, L.trains[0]); L.trains[0] = t;
  }
});

test('a long coach crossing another line is caught anywhere along its body', () => {
  const L = createLayout({ width: 2000, depth: 1500 });
  const b = new Builder(L);
  const a = b.at(300, 700, 0).straight(3);
  const x = a.place('6160', 0, 1);
  a.straight(3);
  const d1 = b.from(x, 2).straight(2), d2 = b.from(x, 3).straight(2);
  // a coach stands across the crossing, off-centre by a quarter of its length
  b.train('coach', ['5125'], a.pieces[4], 60, 1);
  const t = b.train('V 60', ['4225'], d1.pieces[1], 60, -1, 0.5);
  const ev = run(L, 30);
  assert.ok(ev.some((e) => e.type === 'collision'), 'collision detected');
  assert.ok(d2.pieces.every((q) => q.id !== t.head.pid));
});

test('trains on track that disappears are removed, also when loading files', () => {
  const { L, b, p } = oval();
  b.train('A', ['4234'], p[2], 100, 1);
  signal(L, p[2], 20);
  const data = JSON.parse(JSON.stringify(serialize(L)));
  data.trains[0].trail[0].pid = 9999;
  data.signals[0].pid = 9999;
  const copy = deserialize(data);
  assert.equal(copy.trains.length, 0);
  assert.equal(copy.signals.length, 0);
  L.pieces = L.pieces.filter((q) => q !== p[2]);
  touch(L);
  assert.equal(pruneTrackRefs(L).length, 1);
  assert.equal(L.signals.length, 0);
});

test('a train longer than its loop cannot be placed', () => {
  const L = createLayout({ width: 1200, depth: 1200 });
  const b = new Builder(L);
  const c = b.at(600, 200, 0).left('6120', 10);
  const t = { consist: Array(9).fill('5161'), trail: [], speed: 0 };
  assert.equal(placeTrain(L, t, { pid: c.pieces[0].id, ri: 0, s: 10, dir: 1 }), false);
});

test('flexible track joins any two ends smoothly', () => {
  const cases = [
    [{ x: 0, y: 0, a: 0 }, { x: 600, y: 63, a: 0 }],
    [{ x: 0, y: 0, a: 0 }, { x: 500, y: 300, a: Math.PI / 2 }],
    [{ x: 10, y: 20, a: 0.3 }, { x: 700, y: -90, a: -0.5 }],
    [{ x: 0, y: 0, a: 0 }, { x: 400, y: 0, a: 0 }],
  ];
  for (const [p0, p1] of cases) {
    const segs = biarc(p0, p1);
    const e = pathEnd(p0, segs);
    assert.ok(Math.hypot(e.x - p1.x, e.y - p1.y) < 1e-6 && Math.abs(Math.sin(e.a - p1.a)) < 1e-6, JSON.stringify(e));
    const parts = splitSegs(segs, 3);
    assert.equal(parts.length, 3);
    const e2 = pathEnd(p0, parts.flat());
    assert.ok(Math.hypot(e2.x - p1.x, e2.y - p1.y) < 1e-6);
    for (const q of parts) assert.ok(Math.abs(pathLength(q) - pathLength(segs) / 3) < 1e-6);
  }
  assert.equal(minRadius(biarc(...cases[3])), Infinity);
});
