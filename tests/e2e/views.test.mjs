import { test } from 'node:test';
import assert from 'node:assert/strict';
import { open, page, app, noErrors } from './browser.mjs';

test('a shared link opens the layout, a broken one keeps the current layout', async () => {
  await open({ layout: 'figure8' });
  const link = await page.evaluate(async () => (await import('./js/share.js')).shareLink(window.hoApp.layout));
  assert.ok(link.length < 8000);
  const hash = link.slice(link.indexOf('#'));
  await page.context().close();
  await open({ hash, layout: null });
  await page.waitForFunction(() => window.hoApp.layout.pieces.length === 45);
  assert.equal(new URL(page.url()).hash, '');
  await noErrors();
  await open({ hash: '#r=broken', layout: null });
  await page.waitForFunction(() => window.hoApp.layout.pieces.length === 95 && !location.hash);
  await page.context().close();
});

test('the 3D view: turnouts, time of day, cameras', async () => {
  await open({ view: '3d', layout: 'shunting', width: 900, height: 600 });
  await page.waitForFunction(() => window.hoView3d?.switches.size === 2, null, { timeout: 30000 });
  const target = await page.evaluate(() => {
    const V = window.hoView3d;
    const p = window.hoApp.layout.pieces.find((q) => q.ref === '6170');
    V.setCamMode('orbit');
    V.camera.position.set(p.x + 60, 500, -p.y + 160);
    V.controls.target.set(p.x + 60, 0, -p.y);
    V.controls.update();
    V.camera.updateMatrixWorld();
    const v = V.controls.target.clone().project(V.camera);
    const r = V.renderer.domElement.getBoundingClientRect();
    return [r.left + (v.x * 0.5 + 0.5) * r.width, r.top + (0.5 - v.y * 0.5) * r.height];
  });
  await page.waitForTimeout(300);
  await page.mouse.click(...target);
  const state = await app((a) => { const p = a.layout.pieces.find((q) => q.ref === '6170'); return [p.state, window.hoView3d.switches.get(p.id).userData.ribbon.visible || window.hoView3d.flashes.has(p.id)]; });
  assert.deepEqual(state, [1, true], 'thrown, and the new route is shown');
  await page.evaluate(() => { const e = document.getElementById('time'); e.value = 23; e.dispatchEvent(new Event('input')); });
  assert.equal(await page.locator('#clock').innerText(), '23:00');
  assert.equal(await page.evaluate(() => window.hoView3d.night), 1);
  for (const cam of ['follow', 'cab', 'orbit']) { await page.click(`#cammode [data-cam=${cam}]`); await page.waitForTimeout(150); }
  await noErrors();
});

test('the 3D picture survives a change of resolution or window size', async () => {
  await open({ view: '3d', layout: 'starter', width: 700, height: 500 });
  await page.waitForFunction(() => window.hoView3d?.terrainMesh, null, { timeout: 30000 });
  const drawn = await page.evaluate(() => {
    const V = window.hoView3d;
    const gl = V.renderer.getContext();
    // read back in the same task: the picture the browser is about to show
    const centre = () => {
      const px = new Uint8Array(4);
      gl.readPixels(gl.drawingBufferWidth >> 1, gl.drawingBufferHeight >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      return px[0] + px[1] + px[2] > 0;
    };
    V.pixelRatio = 1;
    V.renderer.setPixelRatio(1);
    V.sinceAdapt = 0;
    V.frame(0.016);
    const out = { before: centre() };
    V.frameTime = 1;
    V.sinceAdapt = 10;
    V.frame(0.1);
    out.lowered = V.pixelRatio < 1;
    out.adapted = centre();
    V.resize();
    out.resized = centre();
    return out;
  });
  assert.deepEqual(drawn, { before: true, lowered: true, adapted: true, resized: true });
  await noErrors();
});

test('every example opens from the dialog, in French, without missing texts', async () => {
  await open({ lang: 'fr', layout: null });
  const n = await page.evaluate(async () => (await import('./js/layouts/index.js')).LAYOUTS.length);
  for (let i = 0; i < n; i++) {
    await page.click('#btn-example');
    await page.locator('.layout-card').nth(i).click();
    await page.waitForFunction(() => !document.querySelector('#layouts-dlg').open);
  }
  await page.click('#btn-help');
  await page.waitForSelector('#help-body h1');
  assert.match(await page.locator('#help-body h1').innerText(), /Guide d'utilisation/);
  assert.equal(await page.locator('#help-body table').count() > 4, true);
  await page.click('#help-close');
  await noErrors();
});

test('fits on a phone', async () => {
  await open({ width: 390, height: 800, layout: 'starter' });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= 391, 'no sideways scrolling');
  await noErrors();
});
