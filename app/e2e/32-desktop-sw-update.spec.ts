// #24 review round 4, blocker 2, with production builds and their service workers. Needs UPDATE_DIR with two builds of
// this app: dist-a (as built) and dist-b (the same code sending x-sync-protocol 3, standing in for a later version).
// Without it the test is skipped. From the repo root (outside the repository):
//   D=/tmp/swupd; rsync -a --exclude node_modules --exclude dist app/ $D/app-b/ && cp -r shared $D/shared
//   ln -s $PWD/app/node_modules $D/app-b/node_modules
//   sed -i "s/'x-sync-protocol': '2'/'x-sync-protocol': '3'/" $D/app-b/src/sync/client.ts
//   (cd app && npx vite build --outDir $D/dist-a) && (cd $D/app-b && npx vite build --outDir $D/dist-b)
//   UPDATE_DIR=$D npx playwright test e2e/32-desktop-sw-update.spec.ts   (from app/, with DATABASE_URL; ports 5183, 8798)
// Round 5: the new service worker takes over two open tabs (controllerchange; the update is found by the other tab) and
// neither page reloads: both show the banner, and a form changed only with a dropdown and a custom button keeps its
// values. Update always asks; Cancel changes nothing. A later server requires protocol 3: version A gets 426, keeps its
// unsent entry and still does not reload. Update and "Yes, reload" load version B, which sends the entry exactly once.
import { test, expect, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join } from 'node:path';
import pg from '../../server/node_modules/pg/lib/index.js';
import { openInvite, loginAs, localRecords, injectPending, FOUNDER, OWNER } from './fixtures';

const DIR = process.env.UPDATE_DIR ?? '';
const ORIGIN = 'http://localhost:5183';
const API = 8798;
const MIME: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.jpg': 'image/jpeg', '.ico': 'image/x-icon' };
const at = { app: 'a' as 'a' | 'b', swFrozen: false, apiDown: false, needProtocol: 2, refused: 0 };
const proxy = http.createServer(async (req, res) => {
  if (req.url?.startsWith('/api/')) {
    if (at.apiDown) { req.socket.destroy(); return; }
    if (req.url.startsWith('/api/sync') && Number(req.headers['x-sync-protocol']) < at.needProtocol) {
      at.refused += 1;
      res.writeHead(426, { 'Content-Type': 'application/json' }); res.end('{"ok":false,"error":"client_outdated"}'); return;
    }
    const up = http.request({ host: '127.0.0.1', port: API, path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res); });
    up.on('error', () => { res.writeHead(502); res.end(); });
    req.pipe(up); return;
  }
  const path = (req.url ?? '/').split('?')[0];
  const root = join(DIR, (path === '/sw.js' && at.swFrozen) ? 'dist-a' : at.app === 'a' ? 'dist-a' : 'dist-b');
  const file = path !== '/' && existsSync(join(root, path)) ? join(root, path) : join(root, 'index.html');
  // The same cache headers as server/static.mjs: hashed assets immutable, everything else revalidated.
  res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream', 'Cache-Control': /\/assets\//.test(file) ? 'public, max-age=31536000, immutable' : 'no-cache' });
  res.end(await readFile(file));
});
let server: ChildProcess | null = null;
const db = async () => { const c = new pg.Client({ connectionString: process.env.DATABASE_URL }); c.on('error', () => {}); await c.connect(); return c; };
async function stored(id: string) {
  const c = await db();
  try { return (await c.query('SELECT count(*)::int AS n FROM swupd.records WHERE id = $1', [id])).rows[0].n as number; } finally { await c.end(); }
}
const controlled = (p: Page) => p.evaluate(() => Boolean(navigator.serviceWorker.controller));

test.beforeAll(async () => {
  test.skip(!DIR || !existsSync(join(DIR, 'dist-b/index.html')), 'UPDATE_DIR with the two builds is not set');
  server = spawn(process.execPath, [new URL('../../server/index.mjs', import.meta.url).pathname], { env: { ...process.env, PORT: String(API), PGSCHEMA: 'swupd', PG_RESET: '1', SERVE_APP: '0', ADMIN_KEYS: 'shubham:e2e-admin-key-123', AUTH_RATE_MAX: '100000', INVITE_RATE_MAX: '100000', ADMIN_RATE_MAX: '100000' }, stdio: 'ignore' });
  for (let i = 0; i < 100; i++) { try { if ((await fetch(`http://127.0.0.1:${API}/api/health`)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 100)); }
  await new Promise<void>((r) => proxy.listen(5183, '127.0.0.1', r));
});
test.afterAll(async () => {
  if (server) await new Promise((r) => { server!.once('exit', r); server!.kill('SIGTERM'); });
  await new Promise((r) => proxy.close(r));
});

const alive = (p: Page) => p.evaluate(() => (window as unknown as { e2eAlive?: number }).e2eAlive === 1);
async function markAlive(p: Page) {
  await p.evaluate(() => {
    const w = window as unknown as { e2eAlive?: number; e2eTakeovers?: number };
    w.e2eAlive = 1; w.e2eTakeovers = 0;
    navigator.serviceWorker.addEventListener('controllerchange', () => { w.e2eTakeovers = (w.e2eTakeovers ?? 0) + 1; });
  });
}
const takeovers = (p: Page) => p.evaluate(() => (window as unknown as { e2eTakeovers?: number }).e2eTakeovers ?? 0);

test('no reload when a new version takes over; Update always asks, Cancel keeps the page, a confirmed reload sends the pending entry once', async ({ browser }) => {
  test.setTimeout(240_000);
  const ctx = await browser.newContext({ baseURL: ORIGIN, viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  // ---- version A in two tabs
  const tok = (await (await page.request.post('/api/admin/login', { data: FOUNDER })).json()).token;
  const org = await (await page.request.post('/api/admin/orgs', { headers: { Authorization: `Bearer ${tok}` }, data: { name: OWNER.unit, industry: 'carpet', lang: 'hi', ownerName: OWNER.name, ownerPhone: OWNER.phone } })).json();
  await openInvite(page, org.invite.token, OWNER.pin);
  await loginAs(page, OWNER.name, OWNER.pin);
  await expect.poll(() => controlled(page), { timeout: 30_000 }).toBe(true); // the production service worker serves the page
  await page.evaluate(() => localStorage.setItem('e2e.mark', 'before'));
  const tab2 = await ctx.newPage();
  await tab2.goto('/home');
  await expect.poll(() => controlled(tab2), { timeout: 30_000 }).toBe(true);
  // ---- a form changed only with a dropdown and a custom (radio) button; nothing typed
  await page.goto('/workers/new');
  const job = page.getByLabel('काम', { exact: true });
  const pay = page.getByRole('radiogroup', { name: 'पगार का तरीका' }).getByRole('radio');
  await job.selectOption({ index: 1 });
  const jobValue = await job.inputValue();
  await pay.nth(1).click();
  const unchanged = async () => {
    await expect(page).toHaveURL(/\/workers\/new$/);
    await expect(job).toHaveValue(jobValue);
    await expect(pay.nth(1)).toHaveAttribute('aria-checked', 'true');
  };
  await unchanged();
  await markAlive(page); await markAlive(tab2);
  // ---- deploy version B; the other tab finds the new service worker (as the hourly check would)
  at.app = 'b';
  await tab2.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())?.update(); });
  for (const p of [page, tab2]) await expect(p.getByTestId('update-banner')).toHaveAttribute('data-state', 'ready', { timeout: 30_000 });
  await page.waitForTimeout(3_000);
  for (const p of [page, tab2]) {
    expect(await takeovers(p), 'the new worker took control (controllerchange)').toBeGreaterThan(0);
    expect(await alive(p), 'no reload after the takeover').toBe(true);
  }
  await unchanged();
  // The tab that was not reloaded still works: it opens a screen it had not loaded yet.
  await tab2.getByRole('link', { name: 'स्टॉक', exact: true }).first().click();
  await expect(tab2.getByRole('heading', { level: 1, name: 'स्टॉक' })).toBeVisible();
  expect(await alive(tab2)).toBe(true);
  // ---- Update always asks; Cancel changes nothing
  await page.getByTestId('update-now').click();
  await expect(page.getByTestId('update-banner')).toContainText('मिट जाएगा');
  await expect(page.getByTestId('update-confirm')).toBeVisible();
  await page.getByTestId('update-cancel').click();
  await expect(page.getByTestId('update-now')).toBeVisible();
  await expect(page.getByTestId('update-confirm')).toHaveCount(0);
  await page.waitForTimeout(1_000);
  expect(await alive(page), 'no reload after Cancel').toBe(true);
  await unchanged();
  // ---- a later server refuses protocol 2: 426, the entry stays pending, still no reload
  at.needProtocol = 3;
  const id = await injectPending(page, 'advance', { workerId: 'w', amountPaise: 30_000, mode: 'cash' });
  for (let i = 0; i < 3; i++) await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(page.getByTestId('update-banner')).toHaveAttribute('data-state', 'outdated', { timeout: 20_000 });
  await expect(page.getByTestId('sync-outdated')).toBeVisible();
  expect(at.refused).toBeGreaterThan(0);
  await page.waitForTimeout(2_000);
  expect(await alive(page), 'no reload after 426').toBe(true);
  await unchanged();
  expect((await localRecords(page)).find((r) => r.id === id)?.sync).toBe('pending');
  expect(await stored(id)).toBe(0);
  // ---- Update, then "Yes, reload": version B loads and sends the entry exactly once
  let loads = 0;
  page.on('load', () => { loads += 1; });
  await page.getByTestId('update-now').click();
  expect(await alive(page), 'the first tap only asks').toBe(true);
  await page.getByTestId('update-confirm').click();
  await expect.poll(() => stored(id), { timeout: 60_000 }).toBe(1);
  await expect.poll(async () => (await localRecords(page)).find((r) => r.id === id)?.sync, { timeout: 30_000 }).toBe('synced');
  await expect(page.getByTestId('update-banner')).toHaveCount(0, { timeout: 30_000 });
  expect(await page.evaluate(() => localStorage.getItem('e2e.mark')), 'browser storage was kept').toBe('before');
  const settledLoads = loads;
  await page.waitForTimeout(5_000);
  expect([loads, settledLoads], 'one reload, none afterwards').toEqual([1, 1]);
  expect(await stored(id), 'stored once').toBe(1);
  expect(await alive(tab2), 'the other tab was not reloaded').toBe(true);
  await ctx.close();
});
