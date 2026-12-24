// #24 review round 1: two tabs of the app on one PC share one IndexedDB (J), and a refused copy of an entry the
// server holds is replaced by the server's copy after a restart, also when the search is cut off once (G).
// Needs DATABASE_URL: the test holds the unit's row in the e2e API's database (schema `e2e`, playwright.config.ts).
import { test, expect, type Page } from '@playwright/test';
import pg from '../../server/node_modules/pg/lib/index.js';
import { setupAndLogin, injectPending, localRecords, settled } from './fixtures';

const SCHEMA = 'e2e';
const db = async () => {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL must name the database the e2e API uses');
  const c = new pg.Client({ connectionString: url }); c.on('error', () => {}); await c.connect(); return c;
};
async function unitIdOf(page: Page) {
  await page.goto('/settings');
  return (await page.getByTestId('join-unit-id').textContent())!.trim();
}
const worker = { entityId: 'w-tabs', name: 'Salim', phone: '', jobTitle: 'weaver', payType: 'daily', dailyRatePaise: 40_000, otRatePaise: 0, joinedOn: '2026-01-01', active: true, accessCode: '4321' };
const advanceTile = (page: Page) => page.getByTestId('tile-advances');

test('J: two tabs push the same pending advance while the unit is busy: no refusal, one entry, counted once', async ({ page }) => {
  test.setTimeout(120_000);
  await setupAndLogin(page);
  const unitId = await unitIdOf(page);
  await injectPending(page, 'worker', worker);
  await page.reload(); expect(await settled(page)).toEqual([]);
  const tab2 = await page.context().newPage();             // same browser profile: same IndexedDB and session
  // Opening /home as the owner writes a usage record and syncs it a moment later: let both tabs finish that first.
  await page.goto('/home'); await tab2.goto('/home');
  expect(await settled(page)).toEqual([]); expect(await settled(tab2)).toEqual([]);

  const holder = await db();
  await holder.query('BEGIN');
  await holder.query(`SELECT 1 FROM ${SCHEMA}.units WHERE unit_id = $1 FOR NO KEY UPDATE`, [unitId]); // another push holds the unit
  const pid = (await holder.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  const id = await injectPending(page, 'advance', { workerId: 'w-tabs', amountPaise: 50_000, mode: 'cash' });
  try {
    // Both tabs are loaded and idle; the app's own "back online" handler starts a sync in each at the same moment.
    await Promise.all([page, tab2].map((p) => p.evaluate(() => window.dispatchEvent(new Event('online')))));
    // Both pushes wait: the first behind the holder, the second behind the first (row locks queue).
    // Read from another connection: inside the holder's open transaction pg_stat_activity would stay one snapshot.
    const watch = await db();
    try {
      const waiting = async () => (await watch.query('SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND pid <> $1 AND cardinality(pg_blocking_pids(pid)) > 0', [pid])).rows[0].n;
      await expect.poll(waiting, { timeout: 8_000 }).toBe(2);
    } finally { await watch.end(); }
  } finally { await holder.query('ROLLBACK'); await holder.end(); }

  expect(await settled(page)).toEqual([]);
  expect(await settled(tab2)).toEqual([]);
  expect((await localRecords(page)).filter((r) => r.id === id).map((r) => r.sync)).toEqual(['synced']);
  const check = await db();
  try { expect((await check.query(`SELECT count(*)::int AS n FROM ${SCHEMA}.records WHERE id = $1`, [id])).rows[0].n).toBe(1); } finally { await check.end(); }
  for (const p of [page, tab2]) { await p.goto('/home'); await expect(advanceTile(p)).toContainText('500'); }
});

test('G: a refused copy with other money gives way to the server copy after a restart, also when the first search is cut off', async ({ page }) => {
  test.setTimeout(120_000);
  await setupAndLogin(page);
  await injectPending(page, 'worker', worker);
  const id = await injectPending(page, 'advance', { workerId: 'w-tabs', amountPaise: 50_000, mode: 'cash' });
  await page.reload(); expect(await settled(page)).toEqual([]);
  await page.goto('/home'); await expect(advanceTile(page)).toContainText('500');

  // This device ends up with a different copy of the stored advance, refused by the server (as a phone could be
  // left before #24). Its server copy is behind this device's cursor. The next search from the start is cut off.
  let cut = 0;
  await page.route('**/api/sync', async (route) => {
    const body = JSON.parse(route.request().postData() ?? '{}') as { records?: unknown[]; since?: number };
    if (!body.records?.length && body.since === 0 && cut === 0) { cut += 1; return route.abort(); }
    return route.continue();
  });
  await page.evaluate(async (id) => {
    const req = indexedDB.open('bunkar-mvp');
    const idb: IDBDatabase = await new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
    await new Promise<void>((res, rej) => {
      const tx = idb.transaction('records', 'readwrite'); const st = tx.objectStore('records');
      const g = st.get(id);
      g.onsuccess = () => { const r = g.result; st.put({ ...r, payload: { ...r.payload, amountPaise: 90_000 }, sync: 'rejected', rejectReason: 'duplicate_id' }); };
      tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error);
    });
  }, id);
  await page.reload();                                      // restart; its sync cycle runs and the search is cut off
  await expect.poll(() => cut, { timeout: 20_000 }).toBe(1);
  expect((await localRecords(page)).find((r) => r.id === id)?.sync).toBe('rejected');
  await page.unroute('**/api/sync');

  await page.reload();                                      // restart again: the search completes
  await expect.poll(async () => (await localRecords(page)).find((r) => r.id === id)?.sync, { timeout: 20_000 }).toBe('synced');
  const local = (await localRecords(page)).find((r) => r.id === id)!;
  expect(local.payload.amountPaise).toBe(50_000);
  await page.goto('/home'); await expect(advanceTile(page)).toContainText('500');
  await page.goto('/log');
  await expect(page.getByTestId('reject-reason').filter({ hasText: 'duplicate_id' }).first()).toBeVisible();
  await page.reload();                                      // and it stays that way
  await page.goto('/home'); await expect(advanceTile(page)).toContainText('500');
  expect((await localRecords(page)).filter((r) => r.id === id).map((r) => [r.sync, r.payload.amountPaise])).toEqual([['synced', 50_000]]);
});
