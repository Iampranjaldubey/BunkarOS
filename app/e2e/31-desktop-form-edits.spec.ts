// #24 review round 4, blocker 1: what the user types in an edit form is kept while records arrive (an unrelated entry,
// or the prices coming back at the end of a price refresh). Fields the user did not touch still take the record's
// current values, so a price that arrives late is in the form, not lost. The saved version is checked in PostgreSQL.
import { test, expect, type Page } from '@playwright/test';
import pg from '../../server/node_modules/pg/lib/index.js';
import { setupAndLogin, loginAs, logout, injectPending, localRecords, settled, setPerms, addStaffLogin, OWNER } from './fixtures';

async function versions(entityId: string) {
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL }); c.on('error', () => {}); await c.connect();
  try { return (await c.query("SELECT json FROM e2e.records WHERE type = 'order' AND json->'payload'->>'entityId' = $1 ORDER BY seq", [entityId])).rows.map((r) => r.json.payload); }
  finally { await c.end(); }
}
const design = (p: Page) => p.getByLabel(/डिज़ाइन/);
const notes = (p: Page) => p.getByLabel(/नोट/);
const price = (p: Page) => p.getByLabel(/भाव/);
async function saveAndCheck(page: Page, entityId: string) {
  await page.getByRole('button', { name: 'सेव करें', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/orders/${entityId}$`));
  expect(await settled(page)).toEqual([]);
}

test('an edit form keeps typed values while an unrelated entry arrives; one new version is saved', async ({ page }) => {
  test.setTimeout(120_000);
  await setupAndLogin(page);
  await injectPending(page, 'buyer', { entityId: 'b-31', name: 'Sharma Exports', phone: '', city: '', active: true });
  await injectPending(page, 'order', { entityId: 'o-31', buyerId: 'b-31', orderNo: 'ORD-31', design: 'Kashan', size: '8x10', qty: 2, dueDate: '2026-12-31', pricePaise: 56_000, receivedOn: '2026-12-01' });
  await page.reload(); expect(await settled(page)).toEqual([]);
  await page.goto('/orders/o-31/edit');
  await expect(design(page)).toHaveValue('Kashan');
  await design(page).fill('Kashan Royal');
  await notes(page).fill('urgent');
  // An unrelated entry arrives while the owner types (it is stored and synced; every screen re-reads records).
  await injectPending(page, 'buyer', { entityId: 'b-other', name: 'Gupta', phone: '', city: '', active: true });
  await expect.poll(async () => (await localRecords(page)).filter((r) => r.type === 'buyer').length).toBe(2);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(async () => (await localRecords(page)).filter((r) => r.sync === 'pending').length, { timeout: 20_000 }).toBe(0);
  await expect(design(page), 'typed value kept').toHaveValue('Kashan Royal');
  await expect(notes(page)).toHaveValue('urgent');
  await expect(price(page)).toHaveValue('560');
  await saveAndCheck(page, 'o-31');
  const v = await versions('o-31');
  expect(v.map((p) => [p.design, p.notes ?? null, p.pricePaise])).toEqual([['Kashan', null, 56_000], ['Kashan Royal', 'urgent', 56_000]]);
});

test('an owner edit typed during a price refresh keeps the typed value and gets the price when the refresh ends', async ({ page }) => {
  test.setTimeout(180_000);
  await setupAndLogin(page);
  await addStaffLogin(page, 'Munshi Ji', '2222');
  await injectPending(page, 'buyer', { entityId: 'b-32', name: 'Sharma Exports', phone: '', city: '', active: true });
  await injectPending(page, 'order', { entityId: 'o-32', buyerId: 'b-32', orderNo: 'ORD-32', design: 'Kashan', size: '8x10', qty: 2, dueDate: '2026-12-31', pricePaise: 56_000, receivedOn: '2026-12-01' });
  await page.reload(); expect(await settled(page)).toEqual([]);
  await setPerms(page, { seePrices: false });
  expect(await settled(page)).toEqual([]);
  // A staff login on this device strips the prices; the owner logging in again starts a price refresh, held back here.
  await logout(page);
  await loginAs(page, 'Munshi Ji', '2222');
  expect(await settled(page)).toEqual([]);
  await logout(page);
  await page.route('**/api/sync', (r) => (JSON.parse(r.request().postData() ?? '{}').since === 0 ? r.abort() : r.continue()));
  await loginAs(page, OWNER.name, OWNER.pin);
  await expect(page.getByTestId('sync-resyncing')).toHaveAttribute('data-recovery', 'prices', { timeout: 20_000 });
  await page.goto('/orders/o-32/edit');
  await expect(design(page)).toHaveValue('Kashan');
  await expect(price(page), 'the price is not on the device yet').toHaveValue('');
  await design(page).fill('Kashan Royal');
  // The refresh ends while the form is open.
  await page.unroute('**/api/sync');
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(page.getByTestId('sync-resyncing')).toHaveCount(0, { timeout: 30_000 });
  await expect(price(page), 'the price arrives in the untouched field').toHaveValue('560');
  await expect(design(page), 'the typed value is kept').toHaveValue('Kashan Royal');
  await saveAndCheck(page, 'o-32');
  const v = await versions('o-32');
  expect(v.map((p) => [p.design, p.pricePaise])).toEqual([['Kashan', 56_000], ['Kashan Royal', 56_000]]);
});
