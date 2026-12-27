// #26, #27, #28 in a real browser with the real server and PostgreSQL (schema `e2e`), on a phone and a desktop.
// 1. A ₹500 advance refused because its month was locked from another device: the badge never says synced, the
//    banner and the log show it with its reason (to its author and the owner only), "seen" keeps it listed.
// 2. Entries saved offline while the account was paused are kept and stored once when it is active again.
// 3. While the server answers 500 the badge says "sync stopped" with the last time, never "synced".
// 4. Shared device: the munshi is warned at logout; the owner sees the munshi's waiting entry by name.
// 5. A save that fails on this device shows an error and keeps the form filled.
import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import pg from '../../server/node_modules/pg/lib/index.js';
import { setupAndLogin, loginAs, logout, injectPending, localRecords, settled, synced, addStaffLogin, istToday, isDesktop, OWNER } from './fixtures';

const API = 'http://localhost:8795';
const db = async () => { const c = new pg.Client({ connectionString: process.env.DATABASE_URL }); c.on('error', () => {}); await c.connect(); return c; };
async function serverRows(id: string) {
  const c = await db();
  try { return (await c.query('SELECT json FROM e2e.records WHERE id = $1', [id])).rows.map((r) => r.json); } finally { await c.end(); }
}
async function meta<T>(page: Page, key: string): Promise<T> {
  return page.evaluate(async (k) => {
    const req = indexedDB.open('bunkar-mvp');
    const d: IDBDatabase = await new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
    return new Promise((res) => { const g = d.transaction('meta').objectStore('meta').get(k); g.onsuccess = () => res(g.result?.value); });
  }, key) as Promise<T>;
}
const setOrg = async (adminToken: string, unitId: string, body: Record<string, unknown>) => {
  const r = await fetch(`${API}/api/admin/units/${unitId}/org`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${adminToken}` }, body: JSON.stringify(body) });
  expect(r.status).toBe(200);
};
const offline = (page: Page) => page.context().route('**/api/**', (r) => r.abort('internetdisconnected'));
const online = (page: Page) => page.context().unroute('**/api/**');
const local = async (page: Page, id: string) => (await localRecords(page)).find((r) => r.id === id) as { sync: string; held?: string; rejectReason?: string } | undefined;
async function addWorker(page: Page, name: string) {
  await page.goto('/workers/new');
  await page.getByLabel(/^नाम/).fill(name); await page.getByLabel(/महीने की तनख्वाह/).fill('9000');
  await page.getByLabel(/कब से काम पर/).fill('2026-01-01');
  await page.getByRole('button', { name: 'सेव करें', exact: true }).click(); await expect(page).toHaveURL(/\/workers$/);
  return (await localRecords(page)).find((r) => r.type === 'worker' && r.payload.name === name)!.payload.entityId as string;
}
const unit = (name: string) => ({ ...OWNER, unit: name });

test('#27: a ₹500 advance refused because the month was locked elsewhere is shown, never "synced", to its author and the owner only', async ({ page }) => {
  test.setTimeout(150_000);
  await setupAndLogin(page, unit('Truth Refused'));
  const workerId = await addWorker(page, 'Rafiq');
  await addStaffLogin(page, 'Munshi Ji', '2222');
  expect(await settled(page)).toEqual([]);
  await offline(page);
  const id = await injectPending(page, 'advance', { workerId, amountPaise: 50_000, mode: 'cash' });
  // Another device of the owner locks this month meanwhile.
  const auth = await meta<{ token: string; userId: string }>(page, 'bunkar.auth');
  const u = await meta<{ unitId: string; unitKey: string }>(page, 'bunkar.unit');
  const day = istToday();
  const lock = { id: randomUUID(), type: 'period_lock', unitId: u.unitId, payload: { month: day.slice(0, 7) }, by: auth.userId, role: 'owner', device: 'other-device-e2e', at: new Date().toISOString(), day, sync: 'pending' };
  const r = await fetch(`${API}/api/sync`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-unit-id': u.unitId, 'x-unit-key': u.unitKey, authorization: `Bearer ${auth.token}`, 'x-sync-protocol': '2' }, body: JSON.stringify({ records: [lock], since: 0, limit: 1 }) });
  expect((await r.json()).accepted).toEqual([lock.id]);
  await online(page);
  await page.reload();
  await expect.poll(async () => (await local(page, id))?.rejectReason, { timeout: 25_000 }).toBe('period_locked');
  // The badge never says synced while the refused entry is on this device.
  await expect(page.getByText('सिंक हो गया')).toHaveCount(0, { timeout: 5_000 });
  await expect(page.getByTestId('sync-refused')).toContainText('1');
  await expect(page.getByTestId('refused-banner')).toContainText('इस डिवाइस');
  expect(await serverRows(id)).toEqual([]);
  // The log lists it with its amount and reason.
  await page.getByTestId('refused-view').click();
  await expect(page).toHaveURL(/\/log\?show=refused/);
  const row = page.getByTestId('log-row');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('₹500');
  await expect(row.getByTestId('reject-reason')).toHaveText('यह महीना बंद है, एंट्री सेव नहीं हुई');
  await expect(page.getByTestId('log-refused-note')).toContainText('इस डिवाइस');
  // "Seen": the banner goes, the entry stays listed and the badge still does not say synced.
  await page.getByTestId('refused-seen').click();
  await expect(page.getByTestId('refused-banner')).toHaveCount(0);
  await expect(page.getByTestId('sync-refused')).toHaveAttribute('data-unseen', '0');
  await expect(page.getByText('सिंक हो गया')).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId('log-row')).toHaveCount(1);
  await expect(page.getByTestId('refused-banner')).toHaveCount(0);
  // The munshi on this device sees neither the refusal nor the entry.
  await logout(page);
  await loginAs(page, 'Munshi Ji', '2222');
  await expect(page.getByTestId('sync-badge')).toHaveAttribute('data-ok', '1', { timeout: 25_000 });
  await expect(page.getByTestId('sync-refused')).toHaveCount(0);
  await page.goto('/log?show=refused');
  await expect(page.getByTestId('log-row')).toHaveCount(0);
});

test('#26: attendance and a ₹500 advance saved offline while the account is paused are kept, and stored once when it is active', async ({ page }) => {
  test.setTimeout(150_000);
  const org = await setupAndLogin(page, unit('Truth Paused'));
  const workerId = await addWorker(page, 'Rafiq');
  expect(await settled(page)).toEqual([]);
  await offline(page);
  const att = await injectPending(page, 'attendance', { workerId, status: 'present', otHours: 0 });
  const adv = await injectPending(page, 'advance', { workerId, amountPaise: 50_000, mode: 'cash' });
  await setOrg(org.adminToken, org.unitId, { status: 'paused', reason: 'trial ended' });
  await online(page);
  await page.reload();
  await expect(page.getByTestId('paused-banner')).toBeVisible({ timeout: 25_000 });
  for (const id of [att, adv]) await expect.poll(async () => { const l = await local(page, id); return [l?.sync, l?.held]; }, { timeout: 25_000 }).toEqual(['pending', 'org_paused']);
  expect([await serverRows(att), await serverRows(adv)]).toEqual([[], []]);
  await expect(page.getByTestId('sync-paused')).toContainText('2');
  await expect(page.getByText('सिंक हो गया')).toHaveCount(0);
  await setOrg(org.adminToken, org.unitId, { status: 'active', reason: 'paid' });
  await page.reload();
  await expect.poll(async () => (await serverRows(adv)).length, { timeout: 40_000 }).toBe(1);
  await synced(page);
  expect((await serverRows(adv)).map((x) => x.payload.amountPaise)).toEqual([50_000]);
  expect(await serverRows(att)).toHaveLength(1);
  expect(await settled(page)).toEqual([]);
});

test('#27: while the server answers 500 the badge says "sync stopped" with the last sync time, never "synced"', async ({ page }) => {
  test.setTimeout(90_000);
  await setupAndLogin(page, unit('Truth Error'));
  await synced(page);
  let hits = 0;
  await page.route('**/api/sync', (r) => { hits += 1; return r.fulfill({ status: 500, contentType: 'application/json', body: '{"ok":false}' }); });
  await page.reload();
  await expect.poll(() => hits, { timeout: 15_000 }).toBeGreaterThan(0);
  await expect(page.getByText('सिंक हो गया')).toHaveCount(0, { timeout: 5_000 });
  await expect(page.getByTestId('sync-error')).toContainText('सिंक रुका');
  await expect(page.getByTestId('sync-error')).toContainText(/\d/); // the time of the last finished sync
  await page.unroute('**/api/sync');
  await page.getByTestId('sync-error').click();
  await synced(page);
});

test('#27: shared device: the munshi is warned at logout and the entry stays; the owner sees it waiting for the munshi; it is sent at the munshi\'s next login', async ({ page }) => {
  test.setTimeout(150_000);
  await setupAndLogin(page, unit('Truth Shared'));
  const workerId = await addWorker(page, 'Rafiq');
  await addStaffLogin(page, 'Munshi Ji', '2222');
  expect(await settled(page)).toEqual([]);
  await logout(page);
  await loginAs(page, 'Munshi Ji', '2222');
  await synced(page);
  await offline(page);
  const id = await injectPending(page, 'advance', { workerId, amountPaise: 20_000, mode: 'cash' });
  const clickLogout = async () => {
    if (isDesktop(page)) await page.getByTestId('side-logout').click();
    else { await page.goto('/more'); await page.getByRole('button', { name: /लॉग आउट/ }).click(); }
  };
  await clickLogout();
  const sheet = page.getByTestId('logout-unsent');
  await expect(sheet).toBeVisible({ timeout: 15_000 });
  await expect(sheet).toContainText('इस डिवाइस');
  await page.getByTestId('logout-stay').click();
  await expect(page).not.toHaveURL(/\/login/);
  await clickLogout();
  await page.getByTestId('logout-anyway').click();
  await expect(page).toHaveURL(/\/login/);
  expect((await local(page, id))?.sync, 'kept on the device').toBe('pending');
  await online(page);
  await loginAs(page, OWNER.name, OWNER.pin);
  await expect(page.getByTestId('sync-others')).toContainText('Munshi Ji', { timeout: 25_000 });
  await expect(page.getByTestId('sync-badge')).toHaveAttribute('data-ok', '1');
  await expect(page.getByText('सिंक हो गया')).toHaveCount(0);
  expect(await serverRows(id)).toEqual([]);
  await logout(page);
  await loginAs(page, 'Munshi Ji', '2222');
  await expect.poll(async () => (await serverRows(id)).length, { timeout: 25_000 }).toBe(1);
  await synced(page);
});

test('#28: a save that fails on this device shows an error and keeps the form filled', async ({ page }) => {
  test.setTimeout(90_000);
  await setupAndLogin(page, unit('Truth Save'));
  await addWorker(page, 'Rafiq');
  await page.goto('/advances/new');
  await page.getByLabel(/किसको/).selectOption({ label: 'Rafiq' });
  await page.getByLabel(/रकम/).fill('500');
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...a: Parameters<IDBObjectStore['put']>) {
      if (this.name === 'records') throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      return put.apply(this, a);
    };
  });
  await page.getByRole('button', { name: 'सेव करें', exact: true }).click();
  await expect(page.getByRole('status').getByText(/इस डिवाइस पर सेव नहीं हुई/)).toBeVisible();
  await expect(page).toHaveURL(/\/advances\/new/);
  await expect(page.getByLabel(/रकम/)).toHaveValue('500');
  expect((await localRecords(page)).filter((r) => r.type === 'advance')).toEqual([]);
});
