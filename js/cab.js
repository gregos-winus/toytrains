// Driver's cab: one card per train. Cards are built when trains come, go or
// change, and only updated in place in between, so that typing a name or
// dragging a regulator is never interrupted.

import { h } from './panels.js';
import { stock } from './catalog/rolling-stock.js';
import { reverseTrain, mmsToKmh, trainLength, trainVmax, runningOrder, hasLoco, touching } from './sim.js';
import { coupleTrain, uncoupleTrain } from './editor.js';
import { t, tr } from './i18n.js';

export class Cab {
  constructor(app, el) {
    this.app = app;
    this.el = el;
    this.cards = new Map(); // train -> elements updated by tick()
    app.on('trains', () => this.render());
    app.on('active-train', () => this.markActive());
    this.render();
  }

  render() {
    const { app, el } = this;
    el.innerHTML = '';
    this.cards.clear();
    this.playBtn = h('button', { class: 'small', id: 'btn-play', onclick: () => { app.running = !app.running; this.showRunning(); } });
    el.append(h('h3', {}, t('cab'), h('span', { class: 'spacer' }), this.playBtn,
      h('button', {
        class: 'small danger', onclick: () => {
          for (const x of app.layout.trains) { x.throttle = 0; x.speed = 0; }
        },
      }, `■ ${t('allStop')}`)));
    this.showRunning();
    const { trains } = app.layout;
    if (!trains.length) el.append(h('p', { class: 'hint' }, t('noTrains')));
    // rakes without a locomotive come last
    for (const train of [...trains].sort((a, b) => hasLoco(b) - hasLoco(a))) el.append(this.card(train));
    this.markActive();
  }

  showRunning() {
    this.playBtn.textContent = this.app.running ? `❚❚ ${t('pause')}` : `▶ ${t('play')}`;
  }

  setActive(train) {
    if (this.app.activeTrain === train.id) return;
    this.app.activeTrain = train.id;
    this.app.emit('active-train');
  }

  markActive() {
    for (const [train, c] of this.cards) c.root.classList.toggle('active', train.id === this.app.activeTrain);
  }

  card(train) {
    const { app } = this;
    const driven = hasLoco(train);
    const c = {};
    const button = (cls, title, label, onclick) => h('button', { class: `small ${cls}`, title, onclick }, label);
    c.speed = h('span', { class: 'speed' }, '0');
    c.status = h('div', { class: 'status' });
    c.couple = button('couple', t('coupleHint'), `🔗 ${t('couple')}`, () => coupleTrain(app, train));
    c.couple.hidden = true;
    c.consist = this.consist(train);
    c.slider = driven && h('input', {
      type: 'range', min: 0, max: 100, step: 1, class: 'throttle',
      value: Math.round((train.throttle || 0) * 100),
      title: `${t('throttle')} (max ${trainVmax(train)} km/h)`, 'aria-label': `${t('throttle')} ${train.name}`,
      oninput: (e) => { train.throttle = +e.target.value / 100; },
    });
    c.root = h('div', { class: `train ${driven ? '' : 'rake'}`, onpointerdown: () => this.setActive(train), 'data-train': train.id },
      h('div', { class: 'row' },
        h('input', {
          class: 'name', value: train.name, 'aria-label': t('trainName'),
          onchange: (e) => { train.name = e.target.value.trim() || train.name; e.target.value = train.name; app.scheduleSave(); app.emit('layout-live'); },
        }),
        driven && c.speed, driven && h('span', { class: 'unit' }, t('kmh'))),
      c.slider,
      driven && h('div', { class: 'row buttons detail' },
        button('reverse', t('reverseHint'), `⇄ ${t('reverse')}`, () => {
          train.throttle = 0;
          if (train.speed > 1) return; // brake first, reverse once stopped
          reverseTrain(app.layout, train);
          app.scheduleSave();
          this.refreshConsist(train);
        }),
        button('stop', t('stop'), `■ ${t('stop')}`, () => { train.throttle = 0; }),
        button('horn', t('horn'), '📯', () => app.emit('horn', train)),
        h('label', { class: 'check', title: t('shuttle') },
          h('input', { type: 'checkbox', class: 'shuttle', checked: !!train.shuttle, onchange: (e) => { train.shuttle = e.target.checked; app.scheduleSave(); } }), '↔'),
        h('span', { class: 'spacer' }),
        this.removeButton(train)),
      c.status,
      h('div', { class: 'row detail' }, c.consist, !driven && this.removeButton(train)),
      h('div', { class: 'row detail' }, h('span', { class: 'dim' }, `${(trainLength(train) / 10).toFixed(0)} cm`), h('span', { class: 'spacer' }), c.couple));
    this.cards.set(train, c);
    return c.root;
  }

  removeButton(train) {
    const { app } = this;
    return h('button', {
      class: 'small danger', title: t('remove'),
      onclick: () => {
        app.layout.trains = app.layout.trains.filter((x) => x !== train);
        app.emit('trains');
        app.scheduleSave();
      },
    }, '✕');
  }

  // Vehicles from the running front to the rear, scissors between them.
  consist(train) {
    const { app } = this;
    const order = runningOrder(train);
    const el = h('div', { class: 'vehicles', title: t('consistHint') });
    order.forEach(({ ref, flip }, i) => {
      const st = stock(ref);
      if (i) {
        el.append(h('button', {
          class: 'cut', title: t('uncouple'),
          onclick: () => {
            if (train.speed > 0) { app.emit('toast', t('uncoupleStop')); return; }
            uncoupleTrain(app, train, i);
          },
        }, '✂'));
      }
      el.append(h('span', {
        class: `veh ${st.kind}`, title: `Fleischmann ${ref} — ${tr(st.name)}`,
        style: `width:${Math.max(16, st.length / 9)}px; background: linear-gradient(${st.color2 || st.color} 45%, ${st.color} 45%)`,
      }, st.kind === 'loco' ? (flip ? '▶' : '◀') : ''));
    });
    return el;
  }

  refreshConsist(train) {
    const c = this.cards.get(train);
    if (!c) return;
    const fresh = this.consist(train);
    c.consist.replaceWith(fresh);
    c.consist = fresh;
  }

  status(train) {
    if (train.waiting === 'signal') return ['wait', t('waitSignal')];
    if (train.dwell > 0) return ['wait', t(train.waiting === 'station' && !train.shuttle ? 'waitStation' : 'waitTurn', { s: Math.ceil(train.dwell) })];
    return ['', ''];
  }

  // Every frame: speeds, regulators moved by the simulation, waiting trains.
  tick(now) {
    const slow = now - (this.last || 0) > 250;
    if (slow) this.last = now;
    for (const [train, c] of this.cards) {
      const v = String(Math.round(mmsToKmh(train.speed || 0)));
      if (c.speed.textContent !== v) c.speed.textContent = v;
      if (c.slider) {
        const pos = String(Math.round((train.throttle || 0) * 100));
        if (c.slider.value !== pos) c.slider.value = pos;
      }
      if (!slow) continue;
      const [cls, text] = this.status(train);
      if (c.status.textContent !== text) c.status.textContent = text;
      c.status.className = `status ${cls}`;
      const near = !(train.speed > 0) && hasLoco(train) && !!touching(this.app.layout, train);
      if (c.couple.hidden === near) c.couple.hidden = !near;
    }
  }
}
