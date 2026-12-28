// Train movement along the track graph.
//
// A cursor is a position on a piece route: {pid, ri, s, dir}, where s is
// the distance from the route's `from` endpoint and dir = +1 when moving
// towards `to`, -1 when moving towards `from`.
//
// A train keeps its `head` cursor plus a `trail` of the route traversals
// it has occupied (oldest first, the last one is the head's route). Cars
// are laid out by walking back along the trail, so they follow exactly the
// path the locomotive took even if a turnout is thrown behind it.
//
// `consist` lists the vehicles from the original front to the rear and
// `flips` (optional, same order) marks vehicles turned end for end.
// `reversed` is true when the train currently runs rear end first.
//
// Track-side signals live in layout.signals: {id, pid, ri, s, dir, kind}.
//   kind 'block': stops trains running in `dir` while the block ahead (up to
//                 the next block signal) is occupied; mode auto | red | green
//   kind 'stop' : station stop, trains halt there for `dwell` seconds

import { pieceGeometry, isSwitchable } from './catalog/tracks.js';
import { stock } from './catalog/rolling-stock.js';
import { connections, findPiece, routePose } from './model.js';
import { distToSegment } from './geom.js';

export const HO_SCALE = 87;
export const kmhToMms = (kmh) => (kmh / 3.6) * 1000 / HO_SCALE;
export const mmsToKmh = (mms) => (mms * HO_SCALE * 3.6) / 1000;

const ACCEL = 90;   // mm/s² (model scale)
const BRAKE = 160;  // mm/s²
const SIGNAL_GAP = 12;          // trains stop this far before a red signal
const BLOCK_MAX = 30000;        // longest block looked at, mm
const RESERVE = 700;            // a train reserves the next block from this far, mm
const TURNROUND = 3;            // pause of shuttle trains at the end, s
const BODY_CLEARANCE = 26;      // bodies closer than this collide, mm
export const COUPLE_KMH = 40;   // fastest coupling speed (scale km/h)

export function trainLength(train) {
  return train.consist.reduce((s, ref) => s + (stock(ref)?.length || 100), 0);
}

export function trainVmax(train) {
  const locos = train.consist.map(stock).filter((s) => s && s.kind === 'loco');
  if (!locos.length) return 0;
  return Math.min(...locos.map((l) => l.vmax));
}

// Choose the route to take when entering piece `pid` through endpoint `ep`.
// Returns {ri, dir, thrown} or null. Prefers routes active in the current
// switch state; otherwise (trailing through a switch set against us) the
// switch is thrown if autoThrow is set.
export function enterPiece(layout, pid, ep, autoThrow = true) {
  const piece = findPiece(layout, pid);
  if (!piece) return null;
  const g = pieceGeometry(piece);
  const active = g.states[piece.state || 0] || g.states[0];
  let r = g.routes.find((rt) => active.includes(rt.idx) && (rt.from === ep || rt.to === ep));
  let thrown = false;
  if (!r) {
    r = g.routes.find((rt) => rt.from === ep || rt.to === ep);
    if (!r) return null;
    if (isSwitchable(g) && autoThrow) {
      const st = g.states.findIndex((s) => s.includes(r.idx));
      if (st >= 0) { piece.state = st; thrown = true; }
    }
  }
  return { ri: r.idx, dir: r.from === ep ? 1 : -1, thrown };
}

// Move cursor forward by ds (>= 0). Returns {cur, entered, blocked, rest, thrown}
export function advance(layout, cur, ds, autoThrow = true) {
  const conn = connections(layout);
  cur = { ...cur };
  const entered = [];
  const thrown = [];
  for (let guard = 0; guard < 1000; guard++) {
    const piece = findPiece(layout, cur.pid);
    if (!piece) return { cur, entered, blocked: true, rest: ds, thrown };
    const g = pieceGeometry(piece);
    const route = g.routes[cur.ri];
    const room = cur.dir > 0 ? route.len - cur.s : cur.s;
    if (ds <= room) {
      cur.s += cur.dir * ds;
      return { cur, entered, blocked: false, rest: 0, thrown };
    }
    ds -= room;
    cur.s = cur.dir > 0 ? route.len : 0;
    const exitEp = cur.dir > 0 ? route.to : route.from;
    const nb = conn.get(`${cur.pid}:${exitEp}`);
    if (!nb) return { cur, entered, blocked: true, rest: ds, thrown };
    const next = enterPiece(layout, nb.pid, nb.ep, autoThrow);
    if (!next) return { cur, entered, blocked: true, rest: ds, thrown };
    if (next.thrown) thrown.push(nb.pid);
    const ng = pieceGeometry(findPiece(layout, nb.pid));
    cur = { pid: nb.pid, ri: next.ri, dir: next.dir, s: next.dir > 0 ? 0 : ng.routes[next.ri].len };
    entered.push({ pid: cur.pid, ri: cur.ri, dir: cur.dir });
  }
  return { cur, entered, blocked: true, rest: ds, thrown };
}

function routeOf(layout, e) {
  const piece = findPiece(layout, e.pid);
  if (!piece) return null;
  const g = pieceGeometry(piece);
  const route = g.routes[e.ri];
  return route ? { piece, g, route } : null;
}

// Pose at distance `back` behind the head, walking the trail.
export function poseBehind(layout, train, back) {
  const tr = train.trail;
  const h = train.head;
  let d = back;
  for (let i = tr.length - 1; i >= 0; i--) {
    const e = tr[i];
    const r = routeOf(layout, e);
    if (!r) return null;
    const L = r.route.len;
    // position (s) of the exit side of this traversal
    const sExit = i === tr.length - 1 ? h.s : (e.dir > 0 ? L : 0);
    const avail = e.dir > 0 ? sExit : L - sExit;
    if (d <= avail || i === 0) {
      const s = sExit - e.dir * Math.min(d, avail);
      const pose = routePose(r.piece, r.g, r.route, s);
      if (e.dir < 0) pose.a += Math.PI;
      return pose;
    }
    d -= avail;
  }
  return null;
}

// Length of track covered by the trail.
function trailLength(layout, train) {
  let L = 0;
  const tr = train.trail;
  for (let i = 0; i < tr.length; i++) {
    const r = routeOf(layout, tr[i]);
    if (!r) continue;
    if (i === tr.length - 1) L += tr[i].dir > 0 ? train.head.s : r.route.len - train.head.s;
    else L += r.route.len;
  }
  return L;
}

function trimTrail(layout, train) {
  const need = trainLength(train) + 30;
  while (train.trail.length > 1) {
    const r = routeOf(layout, train.trail[0]);
    const L = r ? r.route.len : 0;
    if (trailLength(layout, train) - L >= need) train.trail.shift();
    else break;
  }
}

// Place a train with its head at a cursor. The train extends backwards from
// the head. If there is not enough track behind, the head is pushed forward.
// Returns true on success.
export function placeTrain(layout, train, cursor) {
  const len = trainLength(train) + 2;
  // walk backwards from the head
  const back = advance(layout, { ...cursor, dir: -cursor.dir }, len, false);
  let head = { ...cursor };
  if (back.blocked) {
    // not enough room behind: move head forward by the deficit
    const fwd = advance(layout, cursor, back.rest, false);
    if (fwd.blocked) return false;
    head = fwd.cur;
  }
  // a train longer than its loop would overlap itself
  const seen = new Set();
  // rebuild from the tail: walk from the tail forwards to the head
  const tailWalk = advance(layout, { ...head, dir: -head.dir }, len, false);
  if (tailWalk.blocked) return false;
  const tailCur = { ...tailWalk.cur, dir: -tailWalk.cur.dir };
  const fwd = advance(layout, tailCur, len, false);
  const trail = [{ pid: tailCur.pid, ri: tailCur.ri, dir: tailCur.dir }, ...fwd.entered];
  for (const e of trail) {
    const k = `${e.pid}:${e.ri}`;
    if (seen.has(k)) return false;
    seen.add(k);
  }
  train.trail = trail;
  train.head = fwd.cur;
  train.speed = 0;
  trimTrail(layout, train);
  return true;
}

// Reverse the running direction: the tail becomes the head.
export function reverseTrain(layout, train) {
  const len = trainLength(train);
  const tail = poseCursorBehind(layout, train, len);
  if (!tail) return false;
  const newTrail = [];
  // traversals from tail to head, reversed
  for (let i = train.trail.length - 1; i >= tail.index; i--) {
    const e = train.trail[i];
    newTrail.push({ pid: e.pid, ri: e.ri, dir: -e.dir });
  }
  train.trail = newTrail;
  train.head = { pid: tail.pid, ri: tail.ri, s: tail.s, dir: -tail.dir };
  train.reversed = !train.reversed;
  train.speed = 0;
  trimTrail(layout, train);
  return true;
}

// Cursor located `back` mm behind the head, with trail index.
function poseCursorBehind(layout, train, back) {
  const tr = train.trail;
  let d = back;
  for (let i = tr.length - 1; i >= 0; i--) {
    const e = tr[i];
    const r = routeOf(layout, e);
    if (!r) return null;
    const L = r.route.len;
    const sExit = i === tr.length - 1 ? train.head.s : (e.dir > 0 ? L : 0);
    const avail = e.dir > 0 ? sExit : L - sExit;
    if (d <= avail || i === 0) {
      return { pid: e.pid, ri: e.ri, dir: e.dir, s: sExit - e.dir * Math.min(d, avail), index: i };
    }
    d -= avail;
  }
  return null;
}

// Vehicles from the running front to the rear: [{ref, flip, index}], where
// flip is true when the vehicle runs rear end first.
export function runningOrder(train) {
  const out = train.consist.map((ref, index) => ({
    ref, index, flip: !!train.reversed !== !!train.flips?.[index],
  }));
  return train.reversed ? out.reverse() : out;
}

// Car placements: [{ref, x, y, z, a, pitch, length, flip, ends}]
export function carPoses(layout, train) {
  const out = [];
  let off = 0;
  for (const { ref, flip, index } of runningOrder(train)) {
    const st = stock(ref);
    const L = st?.length || 100;
    const inset = Math.min(L * 0.2, 45);
    const f = poseBehind(layout, train, off + inset);
    const r = poseBehind(layout, train, off + L - inset);
    if (f && r) {
      const a = Math.atan2(f.y - r.y, f.x - r.x);
      out.push({
        ref, st, index, length: L,
        x: (f.x + r.x) / 2, y: (f.y + r.y) / 2, z: (f.z + r.z) / 2,
        a, pitch: Math.atan2(f.z - r.z, Math.hypot(f.x - r.x, f.y - r.y)),
        flip,
        ends: [poseBehind(layout, train, off), poseBehind(layout, train, off + L)],
      });
    }
    off += L;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Looking ahead: track occupancy, blocks and signals
// ---------------------------------------------------------------------------

// Track occupied by a train: [{pid, ri, a, b}] with a <= b along the route.
export function occupancy(layout, train) {
  const out = [];
  let left = trainLength(train);
  for (let i = train.trail.length - 1; i >= 0 && left > 0; i--) {
    const e = train.trail[i];
    const r = routeOf(layout, e);
    if (!r) break;
    const exit = i === train.trail.length - 1 ? train.head.s : (e.dir > 0 ? r.route.len : 0);
    const avail = e.dir > 0 ? exit : r.route.len - exit;
    const d = Math.min(left, avail);
    const other = exit - e.dir * d;
    out.push({ pid: e.pid, ri: e.ri, a: Math.min(exit, other), b: Math.max(exit, other) });
    left -= d;
  }
  return out;
}

// Route traversals ahead of a cursor, following the turnouts as they are
// set: [{pid, ri, dir, s, d, len}], entered at `s`, `d` mm from the cursor.
// Stops early on the piece where `found(seg)` is true.
export function pathAhead(layout, cur, dist, found = null) {
  const conn = connections(layout);
  const out = [];
  let { pid, ri, dir, s } = cur;
  let d = 0;
  for (let guard = 0; guard < 2000 && d <= dist; guard++) {
    const r = routeOf(layout, { pid, ri });
    if (!r) break;
    const len = dir > 0 ? r.route.len - s : s;
    out.push({ pid, ri, dir, s, d, len });
    if (found && found(out[out.length - 1])) break;
    d += len;
    const nb = conn.get(`${pid}:${dir > 0 ? r.route.to : r.route.from}`);
    if (!nb) break;
    const next = enterPiece(layout, nb.pid, nb.ep, false);
    if (!next) break;
    pid = nb.pid; ri = next.ri; dir = next.dir;
    s = dir > 0 ? 0 : routeOf(layout, { pid, ri }).route.len;
  }
  return out;
}

// Free track between the cursor and the next train: {gap, train} or null.
function trainAhead(path, occ, self) {
  let best = null;
  for (const seg of path) {
    if (best && best.gap <= seg.d) break;
    for (const [tr, list] of occ) {
      if (tr === self) continue;
      for (const o of list) {
        if (o.pid !== seg.pid || o.ri !== seg.ri) continue;
        const near = seg.dir > 0 ? o.a - seg.s : seg.s - o.b;
        const far = seg.dir > 0 ? o.b - seg.s : seg.s - o.a;
        if (far <= 0.01) continue; // already behind
        const gap = seg.d + Math.max(0, near);
        if (!best || gap < best.gap) best = { gap, train: tr };
      }
    }
  }
  return best;
}

// Signals met along a path, nearest first: [{sig, d}]
function signalsOn(layout, path, kind = null) {
  const out = [];
  if (!layout.signals?.length) return out;
  for (const seg of path) {
    for (const sig of layout.signals) {
      if (sig.pid !== seg.pid || sig.ri !== seg.ri || sig.dir !== seg.dir) continue;
      if (kind && sig.kind !== kind) continue;
      const d = (sig.s - seg.s) * seg.dir;
      if (d >= -0.01) out.push({ sig, d: seg.d + Math.max(0, d) });
    }
  }
  return out.sort((a, b) => a.d - b.d);
}

// Track protected by a block signal, up to the next block signal.
export function signalBlock(layout, sig) {
  const path = pathAhead(layout, sig, BLOCK_MAX, (seg) => signalsOn(layout, [seg], 'block').some((x) => x.sig !== sig || x.d > 1));
  const next = signalsOn(layout, path, 'block').find((x) => x.sig !== sig || x.d > 1);
  return stretch(path, next ? next.d : Infinity);
}

// Intervals of route covered by a path up to `end` mm: [{pid, ri, a, b}]
function stretch(path, end) {
  const out = [];
  const seen = new Set();
  for (const seg of path) {
    if (seg.d >= end) break;
    const k = `${seg.pid}:${seg.ri}`;
    if (seen.has(k) && seg.d > 0) break; // looped back on itself
    seen.add(k);
    const len = Math.min(seg.len, end - seg.d);
    const e = seg.s + seg.dir * len;
    out.push({ pid: seg.pid, ri: seg.ri, a: Math.min(seg.s, e), b: Math.max(seg.s, e) });
  }
  return out;
}

function overlaps(block, occ) {
  for (const b of block) for (const o of occ) {
    if (b.pid !== o.pid) continue;
    if (b.ri !== o.ri) return true;           // other route of the same turnout or crossing
    if (o.a < b.b - 0.5 && o.b > b.a + 0.5) return true;
  }
  return false;
}

// Set `sig.aspect` ('red' | 'green') on every block signal.
// - The train about to pass a signal does not hold itself up, which lets a
//   single train circulate on a loop with one signal.
// - A running train holds its way up to its next signal, and has the block
//   beyond reserved when it gets close to a signal at green. Two trains are
//   thus never let into the same junction or single line together.
export function updateSignals(layout, occ = occupancyMap(layout)) {
  const blocks = (layout.signals || []).filter((x) => x.kind === 'block');
  if (!blocks.length) return;
  const approach = new Map();
  const reserved = [];
  for (const [train] of occ) {
    const path = pathAhead(layout, train.head, BLOCK_MAX, (seg) => signalsOn(layout, [seg], 'block').length > 0);
    const first = signalsOn(layout, path, 'block')[0];
    if (first && !(approach.get(first.sig)?.d < first.d)) approach.set(first.sig, { train, d: first.d });
    if (train.throttle > 0 || train.speed > 0) reserved.push({ train, block: stretch(path, first ? first.d : Infinity) });
  }
  const list = blocks.map((sig) => {
    const next = approach.get(sig);
    const wants = !!next && next.train.throttle > 0 && next.d < RESERVE;
    const kept = wants && sig.aspect === 'green' && sig.reserved === next.train.id;
    return { sig, train: next?.train, d: next?.d ?? Infinity, wants, kept };
  });
  // reservations are kept, then given to the nearest train
  list.sort((a, b) => b.kept - a.kept || b.wants - a.wants || a.d - b.d || a.sig.id - b.sig.id);
  for (const { sig, train, wants } of list) {
    const block = signalBlock(layout, sig);
    const busy = [...occ].some(([t, o]) => t !== train && overlaps(block, o))
      || reserved.some((r) => r.train !== train && overlaps(block, r.block));
    sig.aspect = sig.mode === 'red' || sig.mode === 'green' ? sig.mode : busy ? 'red' : 'green';
    sig.reserved = null;
    if (wants && sig.aspect === 'green') {
      sig.reserved = train.id;
      reserved.push({ train, block });
    }
  }
}

function occupancyMap(layout) {
  return new Map(layout.trains.filter((t) => t.head).map((t) => [t, occupancy(layout, t)]));
}

// True when a vehicle stands on the piece.
export function isOccupied(layout, pid) {
  for (const [, list] of occupancyMap(layout)) if (list.some((o) => o.pid === pid)) return true;
  return false;
}

// ---------------------------------------------------------------------------
// Coupling
// ---------------------------------------------------------------------------

export const hasLoco = (train) => train.consist.some((r) => stock(r)?.kind === 'loco');
export const hasCoach = (train) => train.consist.some((r) => stock(r)?.kind === 'coach');

// Couple train `b`, which `a` has just run up to, in front of `a`.
function couple(layout, a, b) {
  // make b run away from a: its rear end must be the one that is touched
  const tailPose = poseBehind(layout, b, trainLength(b));
  const headPose = poseBehind(layout, b, 0);
  const at = poseBehind(layout, a, 0);
  const dist = (p) => Math.hypot(p.x - at.x, p.y - at.y);
  if (dist(headPose) < dist(tailPose)) reverseTrain(layout, b);
  const tail = poseCursorBehind(layout, b, trainLength(b));
  const last = a.trail[a.trail.length - 1];
  let rest = b.trail.slice(tail.index);
  if (rest[0].pid === last.pid && rest[0].ri === last.ri) rest = rest.slice(1);
  const order = [...runningOrder(b), ...runningOrder(a)];
  const keep = hasLoco(a) || !hasLoco(b) ? a : b;
  const gone = keep === a ? b : a;
  const merged = {
    trail: [...a.trail, ...rest], head: { ...b.head },
    consist: order.map((c) => c.ref), flips: order.map((c) => c.flip),
    reversed: false, speed: 0, throttle: 0,
  };
  Object.assign(keep, merged);
  layout.trains = layout.trains.filter((t) => t !== gone);
  trimTrail(layout, keep);
  return { train: keep, gone };
}

// Train standing against either end of `train`: {train, end} or null.
export function touching(layout, train) {
  const occ = occupancyMap(layout);
  const tail = poseCursorBehind(layout, train, trainLength(train));
  for (const [end, cur] of [['front', train.head], ['rear', tail && { ...tail, dir: -tail.dir }]]) {
    if (!cur) continue;
    const hit = trainAhead(pathAhead(layout, cur, 10), occ, train);
    if (hit && hit.gap < 3) return { train: hit.train, end };
  }
  return null;
}

// Couple `train` to whatever stands against it. Returns the merged train.
export function coupleTouching(layout, train) {
  const t = touching(layout, train);
  if (!t) return null;
  if (t.end === 'rear') reverseTrain(layout, train);
  const { train: merged } = couple(layout, train, t.train);
  return merged;
}

// Uncouple after the n-th vehicle counted from the running front. The part
// with a locomotive keeps the identity of the train; returns the new train.
export function uncouple(layout, train, n, id, name) {
  const order = runningOrder(train);
  if (n < 1 || n >= order.length || train.speed > 0) return null;
  const frontLen = order.slice(0, n).reduce((s, c) => s + (stock(c.ref)?.length || 100), 0);
  const cut = poseCursorBehind(layout, train, frontLen);
  if (!cut) return null;
  const part = (cars) => ({
    consist: cars.map((c) => c.ref), flips: cars.map((c) => c.flip),
    reversed: false, speed: 0, throttle: 0,
  });
  const front = { ...part(order.slice(0, n)), trail: train.trail.map((e) => ({ ...e })), head: { ...train.head } };
  const rear = {
    ...part(order.slice(n)), trail: train.trail.slice(0, cut.index + 1).map((e) => ({ ...e })),
    head: { pid: cut.pid, ri: cut.ri, s: cut.s, dir: cut.dir },
  };
  const frontKeeps = hasLoco(front) || !hasLoco(rear);
  Object.assign(train, frontKeeps ? front : rear);
  const other = { id, name, shuttle: false, ...(frontKeeps ? rear : front) };
  layout.trains.push(other);
  trimTrail(layout, train);
  trimTrail(layout, other);
  return other;
}

// ---------------------------------------------------------------------------
// Time step
// ---------------------------------------------------------------------------

// Advance the simulation by dt seconds. Returns a list of events.
export function stepTrains(layout, dt) {
  const events = [];
  const occ = occupancyMap(layout);
  updateSignals(layout, occ);
  const followed = new Set();
  for (const train of [...layout.trains]) {
    if (!train.head || !layout.trains.includes(train)) continue;
    train.waiting = null;
    if (train.dwell > 0) {
      train.dwell -= dt;
      train.waiting = 'station';
      train.speed = 0;
      continue;
    }
    const vmax = kmhToMms(trainVmax(train));
    let target = (train.throttle || 0) * vmax;
    let sp = train.speed || 0;
    if (target <= 0 && sp <= 0) continue;

    const path = pathAhead(layout, train.head, (sp * sp) / (2 * BRAKE) + sp * dt * 2 + 80);
    // signals and station stops ahead
    let halt = null;
    for (const { sig, d } of signalsOn(layout, path)) {
      if (sig.kind === 'block') {
        if (sig.aspect !== 'red') continue;
        halt = { d: Math.max(0, d - SIGNAL_GAP), why: 'signal' };
        break;
      }
      if (train.served === sig.id || (sig.who !== 'all' && !hasCoach(train))) continue;
      halt = { d, why: 'station', sig };
      break;
    }
    if (!halt || halt.why !== 'station') {
      const served = layout.signals?.find((x) => x.id === train.served);
      if (served && !signalsOn(layout, path).some((x) => x.sig === served)) train.served = null;
    }
    if (halt) target = Math.min(target, Math.sqrt(2 * BRAKE * halt.d * 0.92));

    if (sp < target) sp = Math.min(target, sp + ACCEL * dt);
    else if (sp > target) sp = halt ? target : Math.max(target, sp - BRAKE * dt);
    if (halt && halt.d < 1) {
      sp = 0;
      train.waiting = halt.why;
      if (halt.why === 'station') {
        train.served = halt.sig.id;
        train.dwell = halt.sig.dwell ?? 8;
        events.push({ type: 'station', train });
      }
    }
    train.speed = sp;
    if (sp <= 0) continue;

    // never run into the next train on the same track
    let want = halt ? Math.min(sp * dt, halt.d) : sp * dt;
    const ahead = trainAhead(path, occ, train);
    if (ahead) followed.add(pairKey(train, ahead.train));
    const contact = ahead && ahead.gap <= want;
    if (contact) want = ahead.gap;

    const res = advance(layout, train.head, want, true);
    train.odo = (train.odo || 0) + want - (res.blocked ? res.rest : 0);
    train.head = res.cur;
    for (const e of res.entered) train.trail.push(e);
    for (const pid of res.thrown) events.push({ type: 'thrown', train, pid });
    if (res.entered.length) events.push({ type: 'joint', train, n: res.entered.length });
    trimTrail(layout, train);

    if (contact) {
      const other = ahead.train;
      const kmh = mmsToKmh(sp + (other.speed || 0));
      if (kmh <= COUPLE_KMH && !(other.speed > 0) && (!hasLoco(other) || !hasLoco(train))) {
        const c = couple(layout, train, other);
        occ.delete(c.gone);
        occ.set(c.train, occupancy(layout, c.train));
        events.push({ type: 'coupled', train: c.train, gone: c.gone });
      } else {
        for (const t of [train, other]) { t.speed = 0; t.throttle = 0; }
        events.push({ type: kmh <= COUPLE_KMH ? 'touch' : 'collision', train, other });
      }
      continue;
    }
    if (res.blocked) {
      train.speed = 0;
      if (train.shuttle) {
        reverseTrain(layout, train);
        train.dwell = TURNROUND;
        events.push({ type: 'shuttle', train });
      } else {
        train.throttle = 0;
        events.push({ type: 'end', train });
      }
    }
    occ.set(train, occupancy(layout, train));
  }
  sideCollisions(layout, followed, events);
  return events;
}

const pairKey = (a, b) => (a.id < b.id ? `${a.id}:${b.id}` : `${b.id}:${a.id}`);

// Bodies touching across different tracks (crossings, fouled turnouts).
// Only reported while the trains get closer, so that they can be moved apart.
function sideCollisions(layout, followed, events) {
  const hulls = layout.trains.filter((t) => t.head).map((t) => ({ t, cars: carPoses(layout, t) }));
  const prox = layout._prox || (layout._prox = new Map());
  for (let i = 0; i < hulls.length; i++) {
    for (let j = i + 1; j < hulls.length; j++) {
      const a = hulls[i], b = hulls[j];
      const key = pairKey(a.t, b.t);
      if (!(a.t.speed > 0) && !(b.t.speed > 0)) continue;
      const d = followed.has(key) ? Infinity : bodyDistance(a.cars, b.cars);
      const prev = prox.get(key);
      prox.set(key, d);
      if (d < BODY_CLEARANCE && prev !== undefined && d < prev - 0.001) {
        for (const t of [a.t, b.t]) { t.speed = 0; t.throttle = 0; }
        events.push({ type: 'collision', train: a.t, other: b.t });
      }
    }
  }
}

// Smallest distance between the centre lines of two trains' bodies.
function bodyDistance(ca, cb) {
  let m = Infinity;
  for (const p of ca) for (const q of cb) {
    if (Math.abs(p.z - q.z) > 40) continue;
    const reach = (p.length + q.length) / 2;
    if (Math.hypot(p.x - q.x, p.y - q.y) - reach > Math.min(m, BODY_CLEARANCE * 2)) continue;
    m = Math.min(m, segmentDistance(bodyAxis(p), bodyAxis(q)));
  }
  return m;
}

function bodyAxis(c) {
  const dx = Math.cos(c.a) * (c.length / 2 - 4), dy = Math.sin(c.a) * (c.length / 2 - 4);
  return [{ x: c.x - dx, y: c.y - dy }, { x: c.x + dx, y: c.y + dy }];
}

function segmentDistance([a, b], [c, d]) {
  const side = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return 0;
  return Math.min(distToSegment(a, c, d), distToSegment(b, c, d), distToSegment(c, a, b), distToSegment(d, a, b));
}

// Locate the nearest route position to a world point.
// Returns {pid, ri, s, dist, a} or null.
export function nearestTrackPoint(layout, x, y, maxDist = 30) {
  let best = null;
  for (const piece of layout.pieces) {
    const g = pieceGeometry(piece);
    if (!g) continue;
    if (Math.hypot(piece.x - x, piece.y - y) > 700) continue;
    const active = g.states[piece.state || 0] || g.states[0];
    for (const r of g.routes) {
      const n = Math.max(4, Math.ceil(r.len / 5));
      for (let k = 0; k <= n; k++) {
        const s = (r.len * k) / n;
        const p = routePose(piece, g, r, s);
        let d = Math.hypot(p.x - x, p.y - y);
        if (!active.includes(r.idx)) d += 3; // prefer active routes
        if (d < maxDist && (!best || d < best.dist)) best = { pid: piece.id, ri: r.idx, s, dist: d, a: p.a };
      }
    }
  }
  return best;
}
