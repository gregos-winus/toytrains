import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { open, page, app, at, click, piece, noErrors } from './browser.mjs';

test('building an oval by chaining, then undo and redo', async () => {
  await open();
  await page.click('#btn-new');
  await piece('6101');
  await click(1000, 200);
  await page.keyboard.press('Escape');
  await click(1100, 200);
  for (const ref of [...Array(5).fill('6125'), '6101', ...Array(5).fill('6125')]) await piece(ref);
  assert.equal(await app((a) => a.layout.pieces.length), 12);
  assert.equal(await app((a) => a.anchor), null, 'the loop is closed');
  await page.waitForSelector('#checks .badge.ok');
  await page.keyboard.press('Control+z');
  assert.equal(await app((a) => a.layout.pieces.length), 11);
  await page.keyboard.press('Control+y');
  assert.equal(await app((a) => a.layout.pieces.length), 12);
  await noErrors();
});

test('joining two open ends with flexible track', async () => {
  await open();
  await page.click('#btn-new');
  await piece('6101');
  await click(600, 400);
  await piece('6101');
  await click(1500, 600);
  await page.keyboard.press('Escape');
  await piece('6106');
  await click(700, 400);
  await click(1400, 600);
  const flex = await app((a) => a.layout.pieces.filter((p) => p.segs).length);
  assert.equal(flex, 1);
  assert.equal(await app((a) => a.tool), 'select');
  assert.match(await page.locator('#props').innerText(), /6106[\s\S]*R \d+ mm/);
  await noErrors();
});

test('sculpting, painting and undoing the relief', async () => {
  await open({ layout: 'starter' });
  await page.click('#tabs button[data-tab=terrain]');
  const sum = () => app((a) => a.layout.terrain.heights.reduce((s, v) => s + v, 0));
  const h0 = await sum();
  await page.mouse.move(...await at(900, 600));
  await page.mouse.down();
  await page.waitForTimeout(300);
  await page.mouse.up();
  assert.ok(await sum() > h0 + 20);
  await page.keyboard.press('Control+z');
  assert.ok(Math.abs(await sum() - h0) < h0 * 0.01 + 5);
  await noErrors();
});

test('copy, paste, and the check that finds the problem', async () => {
  await open({ layout: 'starter' });
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+c');
  await page.mouse.move(...await at(1000, 520));
  await page.keyboard.press('Control+v');
  assert.equal(await app((a) => a.layout.pieces.length), 42);
  await page.waitForSelector('#checks .badge.error');
  await page.locator('#checks .issue.error').first().click();
  assert.ok(await app((a) => a.selection.size) >= 1);
  await page.keyboard.press('Control+z');
  await page.waitForSelector('#checks .badge.ok');
  await noErrors();
});

test('saving, opening and exporting', async () => {
  await open();
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('#btn-save')]);
  const path = await file.path();
  await app((a) => { a.layout.pieces.length = 3; a.commit(); });
  await page.setInputFiles('#file-input', path);
  await page.waitForFunction(() => window.hoApp.layout.pieces.length === 33);
  assert.equal(await app((a) => a.layout.trains.length), 3);
  for (const [kind, name] of [['csv', /parts\.csv$/], ['plan', /plan\.png$/]]) {
    const [d] = await Promise.all([page.waitForEvent('download'), page.selectOption('#export', kind)]);
    assert.match(d.suggestedFilename(), name);
    assert.ok((await readFile(await d.path())).length > (kind === 'plan' ? 50000 : 100));
  }
  await noErrors();
});
