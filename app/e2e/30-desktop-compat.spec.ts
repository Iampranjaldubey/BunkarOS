// #24 review round 3: compatibility with the real baseline code (commit 2bee565), in one browser profile and one
// PostgreSQL schema (`compat`). Needs COMPAT_DIR: the baseline app build (dist-base), the new app build (dist-new) and
// the baseline server (baseline/server), prepared outside the repository. Without it the test is skipped. From the repo root:
//   D=/tmp/compat; mkdir -p $D/baseline && git archive 2bee565 app server | tar -x -C $D/baseline
//   ln -s $PWD/app/node_modules $D/baseline/app/node_modules; ln -s $PWD/server/node_modules $D/baseline/server/node_modules
//   (cd $D/baseline/app && npx vite build --outDir $D/dist-base) && (cd app && npx vite build --outDir $D/dist-new)
//   COMPAT_DIR=$D npx playwright test e2e/30-desktop-compat.spec.ts   (from app/, with DATABASE_URL; uses ports 5181, 8796, 8797)
// 1. Baseline app + baseline server: a unit, a priced order, and unsent entries left by the old app (version 1 storage).
// 2. Deploy (old server stopped, then the new one): a tab still running the old app is refused (426) and changes
//    nothing; a new tab upgrades the storage, sends the unsent entries once, checks history and finishes.
// 3. Rollback to the baseline app + server: the old app opens the upgraded storage and keeps working, nothing lost.
// 4. Roll forward: history is checked again; every entry is on the server exactly once.
import { test, expect, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join } from 'node:path';
import pg from '../../server/node_modules/pg/lib/index.js';
import { openInvite, loginAs, localRecords, injectPending, FOUNDER, OWNER } from './fixtures';

const DIR = process.env.COMPAT_DIR ?? '';
const ORIGIN = 'http://localhost:5181';
const SCHEMA = 'compat';
const ENV = { ADMIN_KEYS: 'shubham:e2e-admin-key-123,pranjal:e2e-admin-key-456', AUTH_RATE_MAX: '100000', CLAIM_RATE_MAX: '100000', WORKER_RATE_MAX: '100000', ADMIN_RATE_MAX: '100000', INVITE_RATE_MAX: '100000', SERVE_APP: '0', PGSCHEMA: SCHEMA };
let app: 'base' | 'new' = 'base'; let apiPort = 0;
const MIME: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.jpg': 'image/jpeg', '.ico': 'image/x-icon' };
/** One origin for both app versions (as after a deploy): static files of the chosen build, /api to the chosen server. */
const proxy = http.createServer(async (req, res) => {
  if (req.url?.startsWith('/api/')) {
    const up = http.request({ host: '127.0.0.1', port: apiPort, path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res); });
    up.on('error', () => { res.writeHead(502); res.end(); });
    req.pipe(up); return;
  }
  const root = join(DIR, app === 'base' ? 'dist-base' : 'dist-new');
  const path = (req.url ?? '/').split('?')[0];
  const file = path !== '/' && existsSync(join(root, path)) ? join(root, path) : join(root, 'index.html');
  res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
  res.end(await readFile(file));
});
let server: ChildProcess | null = null;
async function startServer(which: 'base' | 'new', reset = false) {
  const entry = which === 'base' ? join(DIR, 'baseline/server/index.mjs') : new URL('../../server/index.mjs', import.meta.url).pathname;
  apiPort = which === 'base' ? 8796 : 8797;
  server = spawn(process.execPath, [entry], { env: { ...process.env, ...ENV, PORT: String(apiPort), PG_RESET: reset ? '1' : '0' }, stdio: 'ignore' });
  for (let i = 0; i < 100; i++) { try { if ((await fetch(`http://127.0.0.1:${apiPort}/api/health`)).ok) return; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 100)); }
  throw new Error('server did not start');
}
async function stopServer() {
  if (!server) return;
  const s = server; server = null;
  await new Promise((r) => { s.once('exit', r); s.kill('SIGTERM'); });
}
const db = async () => { const c = new pg.Client({ connectionString: process.env.DATABASE_URL }); c.on('error', () => {}); await c.connect(); return c; };
async function serverRecords(unitId: string) {
  const c = await db();
  try { return (await c.query(`SELECT id, json, submitted_digest FROM ${SCHEMA}.records WHERE unit_id = $1`, [unitId])).rows as { id: string; json: { payload: Record<string, unknown> }; submitted_digest: string | null }[]; }
  finally { await c.end(); }
}
async function meta(page: Page): Promise<Record<string, unknown>> {
  return page.evaluate(async () => {
    const req = indexedDB.open('bunkar-mvp');
    const idb: IDBDatabase = await new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
    const rows: { key: string; value: unknown }[] = await new Promise((res) => { const g = idb.transaction('meta').objectStore('meta').getAll(); g.onsuccess = () => res(g.result); });
    const v = idb.version; idb.close();
    return { ...Object.fromEntries(rows.map((r) => [r.key, r.value])), __version: v };
  });
}

test.beforeAll(async () => {
  test.skip(!DIR || !existsSync(join(DIR, 'dist-base/index.html')), 'COMPAT_DIR with the baseline builds is not set');
  await new Promise<void>((r) => proxy.listen(5181, '127.0.0.1', r));
});
test.afterAll(async () => { await stopServer(); await new Promise((r) => proxy.close(r)); });

test('baseline 2bee565 → deploy (old tab open) → rollback → roll forward: nothing lost, nothing twice', async ({ browser }) => {
  test.setTimeout(300_000);
  const ctx = await browser.newContext({ baseURL: ORIGIN, serviceWorkers: 'block', viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  // ---- 1. baseline app + baseline server
  app = 'base'; await startServer('base', true);
  const tok = (await (await page.request.post('/api/admin/login', { data: FOUNDER })).json()).token;
  const org = await (await page.request.post('/api/admin/orgs', { headers: { Authorization: `Bearer ${tok}` }, data: { name: OWNER.unit, industry: 'carpet', lang: 'hi', ownerName: OWNER.name, ownerPhone: OWNER.phone } })).json();
  await openInvite(page, org.invite.token, OWNER.pin);
  await loginAs(page, OWNER.name, OWNER.pin);
  await injectPending(page, 'buyer', { entityId: 'b-c', name: 'Sharma', phone: '', city: '', active: true });
  const synced = await injectPending(page, 'order', { entityId: 'o-c', buyerId: 'b-c', orderNo: 'ORD-C', design: 'K', size: '8x10', qty: 2, dueDate: '2026-12-31', pricePaise: 56_000, receivedOn: '2026-12-01' });
  await page.reload();
  await expect.poll(async () => (await localRecords(page)).filter((r) => r.sync === 'pending').length, { timeout: 20_000 }).toBe(0);
  // The old app goes offline and is left with unsent entries.
  await page.route('**/api/**', (r) => r.abort('internetdisconnected'));
  const unsentAdvance = await injectPending(page, 'advance', { workerId: 'w', amountPaise: 30_000, mode: 'cash' });
  const unsentOrder = await injectPending(page, 'order', { entityId: 'o-d', buyerId: 'b-c', orderNo: 'ORD-D', design: 'K', size: '8x10', qty: 1, dueDate: '2026-12-31', pricePaise: 90_000, receivedOn: '2026-12-01' });
  const before = await meta(page);
  expect(before.__version, 'baseline storage: Dexie version 1').toBe(10);
  expect(typeof before.cursor).toBe('number');
  const beforeRows = await localRecords(page);
  await stopServer();

  // ---- 2. deploy: the new server, the new app. Tab `page` still runs the baseline app.
  await startServer('new'); app = 'new';
  await page.unroute('**/api/**');
  let oldTabAnswers: number[] = [];
  page.on('response', (r) => { if (r.url().includes('/api/sync')) oldTabAnswers.push(r.status()); });
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(() => oldTabAnswers.length, { timeout: 15_000 }).toBeGreaterThan(0);
  expect(oldTabAnswers.every((s) => s === 426), 'the old app\'s sync is refused').toBe(true);
  expect(await localRecords(page), 'the old tab changed nothing on the device').toEqual(beforeRows);
  expect((await serverRecords(org.unitId)).some((r) => r.id === unsentAdvance || r.id === unsentOrder), 'and nothing on the server').toBe(false);
  // A new tab loads the new app: storage upgraded, the unsent entries sent once, history checked.
  const fresh = await ctx.newPage();
  await fresh.goto('/home');
  await expect(fresh).toHaveURL(/\/home$/);
  await expect.poll(async () => (await localRecords(fresh)).filter((r) => r.sync === 'pending').length, { timeout: 30_000 }).toBe(0);
  await expect.poll(async () => ((await meta(fresh))[`sync.unit|${encodeURIComponent(org.unitId)}`] as { complete?: boolean } | undefined)?.complete, { timeout: 30_000 }).toBe(true);
  const upgraded = await meta(fresh);
  expect(upgraded.__version, 'Dexie version 2').toBe(20);
  expect(upgraded.cursor, 'the older cursor key is consumed').toBeUndefined();
  let rows = await serverRecords(org.unitId);
  for (const id of [unsentAdvance, unsentOrder]) expect(rows.filter((r) => r.id === id).map((r) => Boolean(r.submitted_digest))).toEqual([true]);
  expect(rows.find((r) => r.id === unsentOrder)?.json.payload.pricePaise).toBe(90_000);
  expect(rows.find((r) => r.id === synced)?.submitted_digest, 'a row from before the digest keeps none').toBeNull();
  // The old tab is still open on the old app: its entry stays on the device until it reloads, then goes once.
  oldTabAnswers = [];
  const late = await injectPending(page, 'advance', { workerId: 'w', amountPaise: 1_100, mode: 'cash' });
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(() => oldTabAnswers.length, { timeout: 15_000 }).toBeGreaterThan(0);
  expect(oldTabAnswers.every((s) => s === 426)).toBe(true);
  await page.reload();
  await expect.poll(async () => (await serverRecords(org.unitId)).filter((r) => r.id === late).length, { timeout: 30_000 }).toBe(1);
  await fresh.close();
  await stopServer();

  // ---- 3. rollback: the baseline server and app again, on the upgraded storage and schema.
  await startServer('base'); app = 'base';
  await page.reload();
  await expect(page).toHaveURL(/\/home$/);
  const rollbackEntry = await injectPending(page, 'advance', { workerId: 'w', amountPaise: 2_200, mode: 'cash' });
  await page.reload();
  await expect.poll(async () => (await serverRecords(org.unitId)).filter((r) => r.id === rollbackEntry).length, { timeout: 30_000 }).toBe(1);
  const afterRollback = await localRecords(page);
  for (const id of [synced, unsentAdvance, unsentOrder, late, rollbackEntry]) expect(afterRollback.find((r) => r.id === id)?.sync, id).toBe('synced');
  // The old app marks an entry synced first and writes its cursor key right after.
  await expect.poll(async () => typeof (await meta(page)).cursor, { message: 'the old app writes its cursor again', timeout: 15_000 }).toBe('number');
  await stopServer();

  // ---- 4. roll forward
  await startServer('new'); app = 'new';
  await page.reload();
  await expect.poll(async () => ((await meta(page))[`sync.unit|${encodeURIComponent(org.unitId)}`] as { complete?: boolean } | undefined)?.complete, { timeout: 30_000 }).toBe(true);
  expect((await meta(page)).cursor, 'history was checked again and the older cursor consumed').toBeUndefined();
  rows = await serverRecords(org.unitId);
  const ids = rows.map((r) => r.id);
  expect(ids.length, 'every id once on the server').toBe(new Set(ids).size);
  for (const id of [synced, unsentAdvance, unsentOrder, late, rollbackEntry]) expect(ids.filter((x) => x === id)).toHaveLength(1);
  const local = await localRecords(page);
  expect(local.filter((r) => r.type === 'advance').map((r) => r.payload.amountPaise).sort((a, b) => Number(a) - Number(b))).toEqual([1_100, 2_200, 30_000]);
  expect(local.find((r) => r.id === unsentOrder)?.payload.pricePaise).toBe(90_000);
  await ctx.close();
});
