// Sounds synthesised with the Web Audio API, no audio files. The engine is
// heard for the active train; it starts on a click since browsers do not let
// a page make noise on its own.

import { stock } from './catalog/rolling-stock.js';
import { terrainHeight, TUNNEL_CLEARANCE } from './model.js';
import { poseBehind, kmhToMms } from './sim.js';

// Driving wheel radius of the steam locomotives, mm
const DRIVER = { 4170: 11.5, 4175: 8, 4064: 8.6 };

export class Sound {
  constructor(app) {
    this.app = app;
    this.on = false;
    this.travel = 0;
  }

  async toggle() {
    this.on = !this.on;
    if (this.on && !this.ctx) this.setup(new AudioContext());
    if (this.on) await this.ctx.resume();
    else await this.ctx?.suspend();
    return this.on;
  }

  setup(ctx) {
    this.ctx = ctx;
    const out = ctx.createDynamicsCompressor();
    out.connect(ctx.destination);
    this.out = out;
    this.master = ctx.createGain();
    this.master.gain.value = 0.7;
    this.master.connect(out);
    // tunnel echo: decaying noise as an impulse response
    const ir = ctx.createBuffer(2, ctx.sampleRate * 1.6, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 3;
    }
    const echo = ctx.createConvolver();
    echo.buffer = ir;
    this.echo = ctx.createGain();
    this.echo.gain.value = 0;
    this.master.connect(this.echo).connect(echo).connect(out);

    const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.noise = noise;
    this.roll = this.hum(this.loop(), 'lowpass', 170);
  }

  loop() {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    src.start();
    return src;
  }

  // source -> filter -> gain (silent) -> master
  hum(src, type, freq, q = 0.7) {
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.value = 0;
    src.connect(f).connect(g).connect(this.master);
    return { src, f, g };
  }

  osc(type, freq) {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    o.start();
    return o;
  }

  // Replace the engine when another kind of locomotive becomes active.
  engineFor(kind) {
    if (this.kind === kind) return;
    for (const v of this.voices || []) { v.src.stop(); v.g.disconnect(); }
    this.kind = kind;
    this.voices = {
      steam: () => [this.hum(this.loop(), 'bandpass', 2600, 0.5)],
      diesel: () => [this.hum(this.osc('sawtooth', 40), 'lowpass', 190), this.hum(this.osc('square', 61), 'lowpass', 130)],
      electric: () => [this.hum(this.osc('triangle', 100), 'lowpass', 1200), this.hum(this.loop(), 'bandpass', 950, 0.8)],
    }[kind]?.() || [];
  }

  // Short filtered noise: steam beats, rail joints, clanks.
  burst(when, freq, dur, gain, q = 1) {
    const { ctx } = this;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), when + Math.min(0.02, dur / 4));
    g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(when, Math.random());
    src.stop(when + dur + 0.02);
  }

  tone(type, freq, when, dur, gain) {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq * 0.96, when);
    o.frequency.linearRampToValueAtTime(freq, when + 0.08);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, when);
    g.gain.linearRampToValueAtTime(gain, when + 0.06);
    g.gain.setValueAtTime(gain, when + dur - 0.12);
    g.gain.linearRampToValueAtTime(0, when + dur);
    o.connect(g).connect(this.master);
    o.start(when);
    o.stop(when + dur + 0.02);
  }

  train() {
    const { trains } = this.app.layout;
    return trains.find((t) => t.id === this.app.activeTrain) || trains[0];
  }

  tick(dt) {
    if (!this.on || !this.ctx) return;
    const train = this.train();
    const loco = train?.consist.map(stock).find((s) => s.kind === 'loco');
    const now = this.ctx.currentTime;
    const set = (param, v, slow = 0.12) => param.setTargetAtTime(v, now, slow);
    this.engineFor(loco && this.app.running ? loco.style.split('-')[0] : null);
    const speed = this.app.running ? train?.speed || 0 : 0;
    set(this.roll.g.gain, Math.min(0.5, speed / 700));
    if (!loco) return;
    const load = Math.max(0, train.throttle - speed / kmhToMms(loco.vmax));
    const [a, b] = this.voices;
    if (this.kind === 'steam') {
      set(a.g.gain, 0.025 + 0.02 * load);
      this.travel += speed * dt;
      const beat = (2 * Math.PI * (DRIVER[loco.ref] || 9)) / 4;
      if (this.travel > beat) {
        const rate = speed / beat;
        this.beatNo = (this.beatNo || 0) + 1;
        const accent = this.beatNo % 4 ? 0.85 : 1.1;
        this.burst(now, 420 + speed * 0.8, Math.min(0.2, 0.75 / rate), accent * (0.9 + 1.6 * load) / (1 + rate / 14), 0.8);
        this.travel %= beat;
      }
    } else if (this.kind === 'diesel') {
      const rev = 1 + 1.1 * Math.min(1, train.throttle * 0.8 + load);
      set(a.src.frequency, 38 * rev, 0.4);
      set(b.src.frequency, 57.4 * rev, 0.4);
      set(a.g.gain, 0.2 + 0.14 * load, 0.3);
      set(b.g.gain, 0.12, 0.3);
    } else if (this.kind === 'electric') {
      set(a.src.frequency, 90 + speed * 1.7, 0.1);
      set(a.g.gain, speed > 2 ? 0.05 + 0.09 * load : 0);
      set(b.g.gain, 0.05);
    }
    const p = poseBehind(this.app.layout, train, 0);
    const inside = p && terrainHeight(this.app.layout.terrain, p.x, p.y) > p.z + TUNNEL_CLEARANCE;
    set(this.echo.gain, inside ? 0.55 : 0, 0.2);
  }

  // Simulation events
  event(ev) {
    if (!this.on || !this.ctx) return;
    const now = this.ctx.currentTime;
    if (ev.type === 'coupled') { this.burst(now, 1500, 0.12, 0.9, 3); this.burst(now + 0.05, 700, 0.2, 0.7, 2); }
    if (ev.type === 'touch' || ev.type === 'collision') this.burst(now, 260, 0.35, 1.2, 0.8);
    if (ev.type !== 'joint' || ev.train !== this.train()) return;
    // both axles of each bogie of the first vehicles over the rail joint
    const speed = Math.max(40, ev.train.speed);
    let at = 0;
    for (const ref of ev.train.consist.slice(0, 4)) {
      const L = stock(ref).length;
      for (const x of [L * 0.15, L * 0.15 + 25, L * 0.78, L * 0.78 + 25]) this.burst(now + (at + x) / speed, 1300, 0.045, 0.16, 2.5);
      at += L;
    }
  }

  points() {
    if (!this.on || !this.ctx) return;
    this.burst(this.ctx.currentTime, 2100, 0.05, 0.5, 3);
    this.burst(this.ctx.currentTime + 0.09, 1500, 0.06, 0.5, 3);
  }

  async horn(train) {
    if (!this.on) return;
    const loco = train.consist.map(stock).find((s) => s.kind === 'loco');
    if (!loco) return;
    const now = this.ctx.currentTime;
    if (loco.style.startsWith('steam')) {
      for (const f of [587, 740, 880]) this.tone('triangle', f, now, 1.1, 0.13);
      this.burst(now, 2400, 1.1, 0.16, 0.5);
    } else {
      this.tone('sawtooth', 370, now, 0.55, 0.13);
      this.tone('sawtooth', 660, now + 0.6, 0.7, 0.11);
    }
  }
}
