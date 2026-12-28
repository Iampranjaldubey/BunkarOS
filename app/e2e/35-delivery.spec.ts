import { test, expect, type Page } from '@playwright/test';
import pg from '../../server/node_modules/pg/lib/index.js';
import { setupAndLogin, injectPending, settled, synced, addStaffLogin, operatorDevice, localRecords, istToday } from './fixtures';

// Sprint 4A delivery integrity (L-001): #35 deliveries within the order, #44 order edits and undos not below what was
// delivered. Refused entries stay on their device with a reason and never count; PostgreSQL holds only accepted ones.
const buyer = { entityId: 'b-35', name: 'Sharma Exports', phone: '', city: '', active: true };
const order = (entityId: string, orderNo: string, qty: number) => ({ entityId, buyerId: 'b-35', orderNo, design: 'Kashan', size: '8x10', qty, dueDate: '2027-03-31', receivedOn: istToday() });

async function deliverUi(page: Page, qty: number) {
  await page.getByRole('button', { name: /डिलीवर करें/ }).first().click();
  await page.getByRole('dialog').getByLabel(/कितने दिए/).fill(String(qty));
  await page.getByRole('dialog').getByRole('button', { name: /डिलीवर करें/ }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}
async function pgRows<T>(sql: string, params: unknown[]): Promise<T[]> {
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL }); c.on('error', () => {}); await c.connect();
  try { return (await c.query(sql, params)).rows as T[]; } finally { await c.end(); }
}
/** Active delivered quantity of an order in PostgreSQL: deliveries not targeted by a stored reversal. */
const pgDelivered = async (unitId: string, orderId: string) => Number((await pgRows<{ n: string }>(
  `SELECT COALESCE(SUM((r.json->'payload'->>'qty')::int), 0) AS n FROM e2e.records r WHERE r.unit_id = $1 AND r.type = 'delivery' AND r.json->'payload'->>'orderId' = $2
     AND NOT EXISTS (SELECT 1 FROM e2e.records v WHERE v.unit_id = $1 AND v.type = 'reversal' AND v.json->'payload'->>'targetId' = r.id)`, [unitId, orderId]))[0].n);
const pgCount = async (ids: string[]) => Number((await pgRows<{ n: string }>('SELECT count(*) AS n FROM e2e.records WHERE id = ANY($1)', [ids]))[0].n);
const unitOf = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('bunkar.session')!).unitId as string);

test('#35 two devices deliver the last 8: the offline one is refused, kept on its device and never counted', async ({ page, browser }) => {
  await setupAndLogin(page);
  await injectPending(page, 'buyer', buyer);
  await injectPending(page, 'order', order('ord-35', 'ORD-035', 20));
  await page.goto('/home');
  expect(await settled(page)).toEqual([]);
  await page.goto('/orders/ord-35');
  await deliverUi(page, 12);
  await expect(page.getByTestId('order-delivered')).toContainText('12/20');
  await addStaffLogin(page, 'Munshi Ji', '2222');
  await page.goto('/settings');
  const unitId = (await page.getByTestId('join-unit-id').textContent())!.trim();
  const unitKey = (await page.getByTestId('join-unit-key').textContent())!.trim();
  await synced(page);
  const { ctx, op } = await operatorDevice(browser, page, unitId, unitKey, 'Munshi Ji', '2222');

  // The operator's phone is offline and delivers the 8 it sees pending.
  await op.goto('/orders/ord-35');
  await expect(op.getByTestId('order-pending')).toContainText('8');
  await ctx.setOffline(true);
  await deliverUi(op, 8);
  await expect(op.getByTestId('order-delivered')).toContainText('20/20');
  const offline = (await localRecords(op)).filter((r) => r.type === 'delivery' && r.sync === 'pending');
  expect(offline.map((r) => r.payload.qty)).toEqual([8]);

  // Meanwhile the owner delivers the same 8 online.
  await page.goto('/orders/ord-35');
  await deliverUi(page, 8);
  expect(await settled(page)).toEqual([]);
  await expect(page.getByTestId('order-delivered')).toContainText('20/20');

  // Back online, the server refuses the operator's 8; the phone keeps it with the reason and does not count it.
  await ctx.setOffline(false);
  await op.reload();
  expect(await settled(op)).toEqual(['delivery exceeds_order']);
  const kept = (await localRecords(op)).find((r) => r.id === offline[0].id) as { sync: string; rejectReason?: string; payload: { qty: number } };
  expect([kept.sync, kept.rejectReason, kept.payload.qty]).toEqual(['rejected', 'exceeds_order', 8]);
  await op.goto('/orders/ord-35');
  await expect(op.getByTestId('order-delivered')).toContainText('20/20');
  await expect(op.getByTestId('order-pending')).toContainText('0');
  await op.goto('/log?show=refused');
  await expect(op.getByTestId('reject-reason').first()).toContainText('ऑर्डर में इतना बाकी नहीं है');

  // PostgreSQL holds 20 delivered, without the refused entry; the month report counts 20.
  expect(await pgDelivered(unitId, 'ord-35')).toBe(20);
  expect(await pgCount([offline[0].id])).toBe(0);
  await page.goto('/month');
  await expect(page.getByText(/डिलीवर कालीन 20/).first()).toBeVisible();
  await ctx.close();
});

test('#44 an order edit or undo below what was delivered is refused with a message, on the device and the server', async ({ page }) => {
  await setupAndLogin(page);
  await injectPending(page, 'buyer', buyer);
  await injectPending(page, 'order', order('ord-35', 'ORD-035', 10));
  await page.goto('/home');
  expect(await settled(page)).toEqual([]);
  const v2 = await injectPending(page, 'order', order('ord-35', 'ORD-035', 20));
  await injectPending(page, 'order', order('ord-36', 'ORD-036', 5));
  await injectPending(page, 'delivery', { orderId: 'ord-36', qty: 2 });
  await page.goto('/home');
  expect(await settled(page)).toEqual([]);
  await page.goto('/orders/ord-35');
  await deliverUi(page, 15);
  expect(await settled(page)).toEqual([]);
  const unitId = await unitOf(page);

  // The form: 12 is below the 15 delivered; it says so and saves nothing.
  // Fill only once the form shows the stored order: Playwright's fill selects, then types in a separate step, so a
  // value that arrives in between is kept and 12 is appended (20 → 2012), which a person would see on the screen.
  await page.goto('/orders/ord-35/edit');
  await expect(page.getByLabel(/कितने कालीन/)).toHaveValue('20');
  await page.getByLabel(/कितने कालीन/).fill('12');
  await expect(page.getByLabel(/कितने कालीन/)).toHaveValue('12');
  await page.getByRole('button', { name: 'सेव करें', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'डिलीवर हो चुके' })).toContainText('15');
  await expect(page).toHaveURL(/\/orders\/ord-35\/edit$/);
  expect((await localRecords(page)).filter((r) => r.type === 'order' && r.payload.entityId === 'ord-35')).toHaveLength(2);

  // The entry log: undoing the 20 version would leave 10 with 15 delivered; undoing ORD-036 would leave its deliveries without an order.
  await page.goto('/log');
  await page.getByTestId('log-filter-type').selectOption('order');
  await page.getByTestId('log-row').filter({ hasText: 'ORD-035 · Kashan 8x10 × 20' }).getByRole('button', { name: 'एंट्री वापस लें' }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByTestId('undo-problem')).toContainText('15');
  await sheet.getByLabel('वापस लेने की वजह').fill('ग़लत एंट्री');
  await expect(sheet.getByRole('button', { name: 'वापस लें', exact: true })).toBeDisabled();
  await page.goto('/log');
  await page.getByTestId('log-filter-type').selectOption('order');
  await page.getByTestId('log-row').filter({ hasText: 'ORD-036' }).getByRole('button', { name: 'एंट्री वापस लें' }).click();
  await expect(page.getByRole('dialog').getByTestId('undo-problem')).toContainText('पहले डिलीवरी वापस लें');
  await expect(page.getByRole('dialog').getByRole('button', { name: 'वापस लें', exact: true })).toBeDisabled();

  // Past the device checks (an older app), the server refuses both; they stay on the device with the reason.
  const badEdit = await injectPending(page, 'order', order('ord-35', 'ORD-035', 10));
  const badUndo = await injectPending(page, 'reversal', { targetId: v2, reason: 'ग़लत एंट्री' });
  await page.goto('/home');
  expect((await settled(page)).sort()).toEqual(['order below_delivered', 'reversal below_delivered']);
  expect(await pgCount([badEdit, badUndo])).toBe(0);
  await page.goto('/log?show=refused');
  await expect(page.getByTestId('reject-reason')).toHaveCount(2);
  await expect(page.getByTestId('reject-reason').first()).toContainText('डिलीवर');
  await page.goto('/orders/ord-35');
  await expect(page.getByTestId('order-delivered')).toContainText('15/20');

  // Exactly what was delivered is accepted.
  await page.goto('/orders/ord-35/edit');
  await expect(page.getByLabel(/कितने कालीन/)).toHaveValue('20');
  await page.getByLabel(/कितने कालीन/).fill('15');
  await expect(page.getByLabel(/कितने कालीन/)).toHaveValue('15');
  await page.getByRole('button', { name: 'सेव करें', exact: true }).click();
  await expect(page).toHaveURL(/\/orders\/ord-35$/);
  expect((await settled(page)).sort()).toEqual(['order below_delivered', 'reversal below_delivered']);
  await expect(page.getByTestId('order-delivered')).toContainText('15/15');
  expect(await pgDelivered(unitId, 'ord-35')).toBe(15);
  // PostgreSQL holds exactly the versions 10, 20 and 15: the refused 12 and 10 were never stored.
  expect((await pgRows<{ q: string }>("SELECT json->'payload'->>'qty' AS q FROM e2e.records WHERE unit_id = $1 AND type = 'order' AND json->'payload'->>'entityId' = 'ord-35' ORDER BY seq", [unitId])).map((r) => Number(r.q))).toEqual([10, 20, 15]);
});
