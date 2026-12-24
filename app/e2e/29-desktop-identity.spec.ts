// #24 review round 3 in a real browser with the real server and PostgreSQL (schema `e2e`).
// R3-01: an operator's unsent ₹900 order survives the owner hiding prices and is stored once when they are shown.
// R3-02: owner and staff tabs in one browser profile: one login at a time, the other tab locks, no price in IndexedDB
// while the staff login is active, the switch waits for the owner's unsent priced entries, the export has no price.
import { test, expect, type Page } from '@playwright/test';
import pg from '../../server/node_modules/pg/lib/index.js';
import ExcelJS from 'exceljs';
import { setupAndLogin, loginAs, logout, injectPending, localRecords, settled, setPerms, addStaffLogin, operatorDevice, OWNER } from './fixtures';

const db = async () => { const c = new pg.Client({ connectionString: process.env.DATABASE_URL }); c.on('error', () => {}); await c.connect(); return c; };
async function serverRows(id: string) {
  const c = await db();
  try { return (await c.query('SELECT json FROM e2e.records WHERE id = $1', [id])).rows.map((r) => r.json); } finally { await c.end(); }
}
async function unitOf(page: Page) {
  await page.goto('/settings');
  return { unitId: (await page.getByTestId('join-unit-id').textContent())!.trim(), unitKey: (await page.getByTestId('join-unit-key').textContent())!.trim() };
}
const pricesOnDevice = async (p: Page) => (await localRecords(p)).filter((r) => 'pricePaise' in r.payload || 'costPaise' in r.payload).map((r) => [r.sync, r.payload.pricePaise]);
const buyer = { entityId: 'b-29', name: 'Sharma Exports', phone: '', city: '', active: true };
const order = (entityId: string, pricePaise: number) => ({ entityId, buyerId: 'b-29', orderNo: entityId, design: 'Kashan', size: '8x10', qty: 1, dueDate: '2026-12-31', pricePaise, receivedOn: '2026-12-01' });

test('R3-01: an operator\'s unsent ₹900 order is held whole while prices are hidden and stored once when they return', async ({ page, browser }) => {
  test.setTimeout(240_000);
  await setupAndLogin(page);
  await addStaffLogin(page, 'Munshi Ji', '2222');
  await injectPending(page, 'buyer', buyer);
  await page.reload(); expect(await settled(page)).toEqual([]);
  const { unitId, unitKey } = await unitOf(page);
  const { ctx, op } = await operatorDevice(browser, page, unitId, unitKey, 'Munshi Ji', '2222');
  try {
    await ctx.setOffline(true);
    const id = await injectPending(op, 'order', order('ORD-900', 90_000)); // written while the operator saw prices
    await setPerms(page, { seePrices: false });
    expect(await settled(page)).toEqual([]);
    await ctx.setOffline(false);
    await op.reload();
    await expect(op.getByTestId('sync-held')).toBeVisible({ timeout: 30_000 });
    await expect(op.getByTestId('held-banner')).toBeVisible();
    const local = (await localRecords(op)).find((r) => r.id === id) as unknown as { sync: string; held: string; payload: { pricePaise: number } };
    expect([local.sync, local.held, local.payload.pricePaise]).toEqual(['pending', 'forbidden_price', 90_000]);
    expect(await serverRows(id), 'nothing in PostgreSQL').toEqual([]);
    await setPerms(page, { seePrices: true });
    expect(await settled(page)).toEqual([]);
    await op.reload();
    await expect.poll(async () => (await serverRows(id)).map((r) => r.payload.pricePaise), { timeout: 30_000 }).toEqual([90_000]);
    await expect(op.getByTestId('sync-held')).toHaveCount(0, { timeout: 20_000 });
    expect((await localRecords(op)).find((r) => r.id === id)?.sync).toBe('synced');
  } finally { await ctx.close(); }
});

test('R3-02: owner and staff tabs: one login at a time, the other tab locks, no price on the device under staff, the switch waits for the owner\'s unsent priced entry, the staff export has no price', async ({ page }) => {
  test.setTimeout(240_000);
  await setupAndLogin(page);
  await addStaffLogin(page, 'Munshi Ji', '2222');
  await injectPending(page, 'buyer', buyer);
  await injectPending(page, 'order', order('ORD-1', 56_000));
  await page.reload(); expect(await settled(page)).toEqual([]);
  await setPerms(page, { seePrices: false, export: true });
  expect(await settled(page)).toEqual([]);
  // Tab A: staff.
  await logout(page);
  await loginAs(page, 'Munshi Ji', '2222');
  expect(await settled(page)).toEqual([]);
  expect(await pricesOnDevice(page), 'staff login: no price anywhere in IndexedDB').toEqual([]);
  // Tab B (same profile) logs in as the owner: tab A locks.
  const tabB = await page.context().newPage();
  await tabB.goto('/home');
  await logout(tabB);
  await loginAs(tabB, OWNER.name, OWNER.pin);
  await expect(page).toHaveURL(/\/login/, { timeout: 10_000 });
  await expect(page.getByTestId('session-switched')).toBeVisible();
  await page.reload();
  await expect(page).toHaveURL(/\/login/);       // a reload does not bring the staff session back
  // The owner, offline (the API unreachable), enters an order with a price and logs out: the entry stays on the device.
  await page.context().route('**/api/**', (r) => r.abort('internetdisconnected'));
  await tabB.goto('/home');
  const unsent = await injectPending(tabB, 'order', order('ORD-2', 33_300));
  await logout(tabB);
  // Tab A: the staff login waits while the owner's priced entry is unsent.
  await page.getByRole('button', { name: 'Munshi Ji' }).click();
  for (const d of '2222') await page.getByRole('button', { name: d, exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('दूसरे लॉगिन की भाव वाली एंट्री');
  await expect(page).toHaveURL(/\/login/);
  // The owner sends it, logs out; now the staff login works and the device holds no price.
  await page.context().unroute('**/api/**');
  await loginAs(tabB, OWNER.name, OWNER.pin);
  expect(await settled(tabB)).toEqual([]);
  expect((await serverRows(unsent)).map((r) => r.payload.pricePaise)).toEqual([33_300]);
  await logout(tabB);
  await page.reload();
  await loginAs(page, 'Munshi Ji', '2222');
  expect(await settled(page)).toEqual([]);
  expect(await pricesOnDevice(page)).toEqual([]);
  // The staff Excel export: the real downloaded file has no price amount.
  await page.goto('/month');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-xlsx').click()]);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile((await download.path())!);
  const cells: unknown[] = [];
  wb.eachSheet((ws) => ws.eachRow((row) => row.eachCell((c) => cells.push(c.value))));
  expect(cells.filter((v) => v === 560 || v === 333 || v === 56_000 || v === 33_300 || v === 893), 'no price or price total').toEqual([]);
  await tabB.close();
});
