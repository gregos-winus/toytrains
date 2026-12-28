// Set-up shared by the browser tests: the real application, served locally and
// driven with clicks and keys. Run them with `npm run test:e2e`.

import { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.md': 'text/markdown', '.png': 'image/png' };
let server, browser, base, errors;
export let page; // the page opened last

before(async () => {
  server = createServer(async (req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname));
    try {
      const file = join(ROOT, path.endsWith('/') ? `${path}index.html` : path);
      res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' });
      res.end(await readFile(file));
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((ok) => { server.listen(0, '127.0.0.1', ok); });
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
});
after(async () => { await browser?.close(); server?.close(); });

export async function open({ view = '2d', lang = 'en', width = 1400, height = 850, hash = '', layout = 'village', storage = null } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, acceptDownloads: true, locale: lang });
  page = await ctx.newPage();
  errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('dialog', (d) => d.accept());
  await page.addInitScript(([v, l, s]) => {
    if (sessionStorage.started) return;
    sessionStorage.started = 1;
    localStorage.setItem('ho-view', v);
    localStorage.setItem('ho-lang', l);
    if (s) localStorage.setItem('ho-layout-v1', s);
  }, [view, lang, storage]);
  await page.goto(base + hash);
  await page.waitForFunction(() => window.hoApp && document.querySelector('#cab h3'));
  if (layout) {
    await page.evaluate(async (id) => {
      const m = await import('./js/layouts/index.js');
      window.hoApp.setLayout(m.layoutById(id).build());
    }, layout);
    if (view !== '3d') await page.click('#btn-fit'); // hidden with the plan
  }
}
export const app = (f, arg) => page.evaluate(`((app, arg) => (${f})(app, arg))(window.hoApp, ${JSON.stringify(arg)})`);
// screen position of a point of the plan, once fitted
export const at = (x, y) => page.evaluate(([px, py]) => {
  const r = document.getElementById('plan').getBoundingClientRect();
  const b = window.hoApp.layout.board;
  const s = Math.min((r.width - 40) / b.w, (r.height - 40) / b.d);
  return [r.left + (px - b.w / 2) * s + r.width / 2, r.top + r.height / 2 - (py - b.d / 2) * s];
}, [x, y]);
export const click = async (x, y) => { const p = await at(x, y); await page.mouse.move(...p); await page.mouse.click(...p); };
export const piece = (ref) => page.click(`.catalog .item:has(.ref:text-is("${ref}"))`);
export const noErrors = async () => { assert.deepEqual(errors, []); await page.context().close(); };
