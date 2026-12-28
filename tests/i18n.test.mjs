import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { t, setLang } from '../js/i18n.js';
import { TRACK_TYPES } from '../js/catalog/tracks.js';
import { SCENERY_TYPES } from '../js/catalog/scenery.js';
import { ROLLING_STOCK, PRESET_TRAINS } from '../js/catalog/rolling-stock.js';
import { LAYOUTS } from '../js/layouts/index.js';

globalThis.document ??= { documentElement: {} };

test('every text used by the interface exists in both languages', () => {
  const files = ['js', 'js/layouts'].flatMap((d) => readdirSync(d).filter((f) => f.endsWith('.js')).map((f) => `${d}/${f}`));
  const keys = new Set();
  for (const f of files) for (const m of readFileSync(f, 'utf8').matchAll(/\bt\('(\w+)'/g)) keys.add(m[1]);
  for (const m of readFileSync('index.html', 'utf8').matchAll(/data-i18n(?:-title|-label)?="(\w+)"/g)) keys.add(m[1]);
  for (const c of ['openEnd', 'grade', 'step', 'offBoard', 'edge', 'clearance', 'overlap', 'spacing', 'blocked']) keys.add(`chk_${c}`);
  for (const g of TRACK_TYPES) for (const n of g.stateNames || []) keys.add(n);
  assert.ok(keys.size > 120);
  const text = {};
  for (const lang of ['en', 'fr']) { setLang(lang); text[lang] = Object.fromEntries([...keys].map((k) => [k, t(k)])); }
  const missing = [...keys].filter((k) => text.en[k] === k && !/^[a-z]+$/.test(k));
  assert.deepEqual(missing, []);
  const holes = (s) => (s.match(/\{\w+\}/g) || []).sort().join();
  for (const k of keys) assert.equal(holes(text.en[k]), holes(text.fr[k]), k);
});

test('catalogue entries are named in both languages', () => {
  for (const x of [...TRACK_TYPES, ...SCENERY_TYPES, ...ROLLING_STOCK, ...PRESET_TRAINS, ...LAYOUTS]) {
    assert.ok(x.name.en && x.name.fr, JSON.stringify(x.ref || x.id));
  }
});
