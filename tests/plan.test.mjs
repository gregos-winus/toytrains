import { test } from 'node:test';
import assert from 'node:assert/strict';
import { App } from '../js/app.js';
import { createLayout, touch, openEndpoints, connections, billOfMaterials, serialize, terrainHeight, applyBrush } from '../js/model.js';
import { Builder } from '../js/layouts/builder.js';
import { LAYOUTS } from '../js/layouts/index.js';
import { checkLayout } from '../js/check.js';
import { encodeLayout, decodeLayout } from '../js/share.js';
import {
  chainAdd, flipLast, removeLast, joinEnds, flexShape, copySelection, paste, pieceChain, applyRamp, raisePieces,
  addSignal, deleteSelection, toggleSwitch, uncoupleTrain, coupleTrain,
} from '../js/editor.js';

function app(width = 3000, depth = 1500) {
  const a = new App();
  a.scheduleSave = () => {};
  a.setLayout(createLayout({ width, depth }));
  a.b = new Builder(a.layout);
  return a;
}
const codes = (L) => checkLayout(L).map((i) => i.code);

test('chaining stops when the loop is closed instead of stacking pieces', () => {
  const a = app();
  const p = a.b.at(1000, 200, 0).straight(1).pieces[0];
  a.anchor = { pid: p.id, ep: 1 };
  for (let i = 0; i < 5; i++) assert.ok(chainAdd(a, '6125'));
  assert.ok(chainAdd(a, '6101'));
  for (let i = 0; i < 5; i++) assert.ok(chainAdd(a, '6125'));
  assert.equal(openEndpoints(a.layout).length, 0);
  assert.equal(a.anchor, null);
  assert.equal(chainAdd(a, '6101'), false);
  assert.equal(a.layout.pieces.length, 12);
});

test('flipping and removing the last piece', () => {
  const a = app();
  const p = a.b.at(1000, 700, 0).straight(1).pieces[0];
  a.anchor = { pid: p.id, ep: 1 };
  chainAdd(a, '6125');
  const up = openEndpoints(a.layout).find((e) => e.pid !== p.id).y;
  flipLast(a);
  const down = openEndpoints(a.layout).find((e) => e.pid !== p.id).y;
  assert.ok(up > 750 && down < 650);
  removeLast(a);
  assert.equal(a.layout.pieces.length, 1);
  assert.deepEqual(a.anchor, { pid: p.id, ep: 1 });
});

test('a flexible track joins two open ends, in several pieces when needed', () => {
  const a = app();
  const p = a.b.at(200, 300, 0).straight(1).pieces[0];
  const q = a.b.at(1900, 700, 0, 24).straight(1).pieces[0];
  const laid = joinEnds(a, { pid: p.id, ep: 1 }, { pid: q.id, ep: 0 });
  assert.equal(laid.length, 2);
  assert.equal(connections(a.layout).get(`${laid[0].id}:0`).pid, p.id);
  assert.equal(connections(a.layout).get(`${laid[1].id}:1`).pid, q.id);
  assert.deepEqual([laid[0].h[0], laid[0].h[1], laid[1].h[1]], [0, 12, 24]);
  assert.deepEqual(billOfMaterials(a.layout), [{ ref: '6101', count: 2 }, { ref: '6106', count: 2 }]);
  // survives saving
  assert.equal(JSON.parse(JSON.stringify(serialize(a.layout))).pieces.filter((x) => x.segs).length, 2);
});

test('flexible track refuses curves tighter than R1', () => {
  const shape = flexShape({ x: 0, y: 0, a: 0 }, { x: 150, y: 150, a: -Math.PI / 2 });
  assert.equal(shape.error, 'joinTight');
  assert.equal(flexShape({ x: 0, y: 0, a: 0 }, { x: 600, y: 0, a: Math.PI }).error, null);
});

test('copy and paste keeps connections and signals, with new identities', () => {
  const a = app();
  const c = a.b.at(300, 300, 0).straight(2).left('6125', 2);
  addSignal(a, 'block', { pid: c.pieces[1].id, ri: 0, s: 50, dir: 1 });
  a.layout.scenery.push({ id: a.layout.nextId++, kind: 'house', x: 500, y: 500, rot: 0, scale: 1 });
  a.select([...a.layout.pieces.map((p) => `p:${p.id}`), ...a.layout.scenery.map((s) => `s:${s.id}`)]);
  assert.ok(copySelection(a));
  assert.ok(paste(a, 1800, 900));
  const L = a.layout;
  assert.deepEqual([L.pieces.length, L.scenery.length, L.signals.length], [8, 2, 2]);
  assert.equal(new Set([...L.pieces, ...L.scenery, ...L.signals].map((x) => x.id)).size, 12);
  assert.equal(openEndpoints(L).length, 4);
  assert.ok(L.pieces.some((p) => p.id === L.signals[1].pid) && L.signals[1].pid !== L.signals[0].pid);
  a.undo();
  assert.equal(a.layout.pieces.length, 4);
});

test('a continuous ramp has the same gradient on every piece', () => {
  const a = app();
  const c = a.b.at(200, 300, 0).straight(3).left('6125', 2);
  c.turnout('6170');
  c.straight(1);
  const before = a.b.from(c.pieces[0], 0).straight(1).pieces[0];
  const chain = pieceChain(a.layout, [...c.pieces].reverse());
  assert.equal(chain.length, 7);
  applyRamp(a, chain, 0, 60);
  const total = chain.reduce((s, x) => s + x.len, 0);
  for (const x of chain) assert.ok(Math.abs((x.piece.h[x.outEp] - x.piece.h[x.inEp]) / x.len - 60 / total) < 1e-9);
  assert.equal(before.h[0], 0);
  assert.ok(!codes(a.layout).includes('step'));
  // raising part of a line keeps its joints level
  raisePieces(a, [c.pieces[1]], 5);
  assert.ok(!codes(a.layout).includes('step'));
  assert.equal(pieceChain(a.layout, [c.pieces[0], c.pieces[5]]), null, 'not contiguous');
});

test('the checks find what cannot be built', () => {
  const a = app();
  const L = a.layout;
  const line = a.b.at(300, 600, 0).straight(6).pieces;
  assert.deepEqual(codes(L).filter((c) => c !== 'openEnd'), []);
  // another line across, on the same level, too low, then high enough
  const over = a.b.at(900, 200, 90).straight(4).pieces;
  const z = (h) => { for (const p of over) p.h = [h, h]; touch(L); return codes(L).filter((c) => c !== 'openEnd'); };
  assert.ok(z(0).includes('overlap'));
  assert.ok(z(45).every((c) => c === 'clearance') && z(45).length > 0);
  assert.deepEqual(z(85), []);
  // gradient, step, edge, obstacle
  line[2].h = [0, 14];
  touch(L);
  assert.ok(codes(L).includes('grade') && codes(L).includes('step'));
  line[2].h = [0, 0];
  a.b.at(2900, 1450, 0).straight(1);
  assert.ok(codes(L).includes('offBoard'));
  a.b.scenery('house', 420, 640);
  assert.ok(checkLayout(L).some((i) => i.code === 'blocked' && i.kind === 'house'));
});

test('a turnout cannot be thrown under a train', () => {
  const a = app();
  const c = a.b.at(200, 300, 0).straight(2);
  c.turnout('6170');
  c.straight(2);
  const t = c.pieces[2];
  a.b.train('A', ['4225'], t, 150, 1);
  assert.equal(toggleSwitch(a, t.id), false);
  assert.equal(t.state, 0);
  a.layout.trains.length = 0;
  assert.equal(toggleSwitch(a, t.id), true);
  assert.equal(t.state, 1);
});

test('uncoupling and coupling from the cab', () => {
  const a = app();
  const c = a.b.at(200, 300, 0).straight(6);
  const t = a.b.train('A', ['4225', '5205', '5220'], c.pieces[3], 100, 1);
  const rake = uncoupleTrain(a, t, 1);
  assert.deepEqual([t.consist.length, rake.consist.length, a.layout.trains.length], [1, 2, 2]);
  assert.ok(rake.name.length > 0 && rake.id !== t.id);
  assert.equal(coupleTrain(a, rake).consist.length, 3);
  assert.equal(a.layout.trains.length, 1);
  assert.equal(a.layout.trains[0].name, 'A', 'the part with the locomotive keeps its name');
});

test('deleting track also removes the trains and signals on it, undo brings the track back', () => {
  const a = app();
  const c = a.b.at(200, 300, 0).straight(6);
  a.commit();
  a.b.train('A', ['4225'], c.pieces[3], 100, 1);
  addSignal(a, 'block', { pid: c.pieces[3].id, ri: 0, s: 50, dir: 1 });
  a.select([`p:${c.pieces[3].id}`]);
  deleteSelection(a);
  assert.deepEqual([a.layout.pieces.length, a.layout.trains.length, a.layout.signals.length], [5, 0, 0]);
  a.undo();
  assert.deepEqual([a.layout.pieces.length, a.layout.signals.length], [6, 1]);
});

test('every layout fits in a link and comes back identical', async () => {
  for (const def of LAYOUTS) {
    const L = def.build();
    const code = await encodeLayout(L);
    assert.ok(code.length < 16000 && /^[\w-]+$/.test(code), `${def.id}: ${code.length}`);
    const back = await decodeLayout(code);
    assert.equal(openEndpoints(back).length, 0);
    assert.deepEqual(serialize(back).terrain, serialize(L).terrain);
    assert.deepEqual(back.trains.map((t) => t.consist), L.trains.map((t) => t.consist));
    assert.equal(back.signals.length, L.signals.length);
  }
  const L = createLayout({ width: 600, depth: 500 });
  applyBrush(L.terrain, 300, 250, { radius: 200, strength: 600, mode: 'raise' });
  applyBrush(L.terrain, 100, 100, { radius: 90, strength: 150, mode: 'lower' });
  const back = await decodeLayout(await encodeLayout(L));
  for (const [x, y] of [[300, 250], [100, 100], [500, 400]]) {
    assert.ok(Math.abs(terrainHeight(back.terrain, x, y) - terrainHeight(L.terrain, x, y)) < 0.2);
  }
  await assert.rejects(decodeLayout('not-a-layout'));
});
