import { test } from 'node:test';
import assert from 'node:assert/strict';
import { open, page, app, click, noErrors } from './browser.mjs';

test('the cab: rename, shuttle, reverse a running train', async () => {
  await open();
  const card = page.locator('#cab .train').nth(1);
  await card.locator('input.name').click();
  await page.keyboard.press('Control+a');
  await page.keyboard.type('Express');
  await page.keyboard.press('Tab');
  assert.equal(await app((a) => a.layout.trains[1].name), 'Express');
  await card.locator('input.shuttle').click();
  assert.equal(await app((a) => a.layout.trains[1].shuttle), true);
  const first = page.locator('#cab .train').nth(0);
  await first.locator('.row').first().click({ position: { x: 3, y: 3 } });
  await page.waitForFunction(() => window.hoApp.layout.trains[0].speed > 40);
  await first.locator('.reverse').click();
  await page.waitForFunction(() => document.querySelector('#cab .train input.throttle').value === '0');
  await page.waitForFunction(() => window.hoApp.layout.trains[0].speed === 0);
  await first.locator('.reverse').click();
  assert.equal(await app((a) => a.layout.trains[0].reversed), true);
  await page.keyboard.press('Escape');
  await page.locator('body').press('ArrowUp');
  assert.ok(await app((a) => a.layout.trains[0].throttle) > 0);
  await noErrors();
});

test('signals are placed, forced by hand and stop trains', async () => {
  await open({ layout: 'starter' });
  await page.click('.item.sig >> nth=0');
  await click(1000, 105); // below the southern line: applies to eastbound trains
  await page.keyboard.press('Escape');
  const sig = await app((a) => { const s = a.layout.signals.at(-1); return [s.kind, s.dir, s.mode]; });
  assert.deepEqual(sig, ['block', 1, 'auto']);
  await page.click('#props .seg button:has-text("stop")');
  await page.waitForFunction(() => window.hoApp.layout.trains[0].waiting === 'signal', null, { timeout: 25000 });
  await page.waitForFunction(() => /signal/i.test(document.querySelector('#cab .status').textContent));
  await page.click('.toolrow button >> nth=1');
  await click(1000, 111);
  assert.equal(await app((a) => a.layout.signals.at(-1).mode), 'green');
  await page.waitForFunction(() => window.hoApp.layout.trains[0].speed > 20);
  await noErrors();
});

test('shunting: couple by running up to wagons, uncouple with the scissors', async () => {
  await open({ layout: 'shunting' });
  await app((a) => { a.layout.trains[0].throttle = 0.5; });
  await page.waitForFunction(() => window.hoApp.layout.trains[0].consist.length === 3, null, { timeout: 25000 });
  assert.equal(await page.locator('#cab .train').count(), 3);
  assert.equal(await page.locator('#cab .train').first().locator('.veh').count(), 3);
  await page.locator('#cab .train').first().locator('.cut').first().click();
  assert.equal(await app((a) => a.layout.trains.length), 4);
  await page.locator('#cab .train.active .couple').click();
  assert.equal(await app((a) => a.layout.trains.length), 3);
  await noErrors();
});
