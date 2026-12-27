import { test, expect, type Page } from '@playwright/test';
import pg from '../../server/node_modules/pg/lib/index.js';
import { setupAndLogin, istPrevMonth, injectPending, settled, localRecords, setMonthRules } from './fixtures';

/**
 * Sprint 3 (#30–#33): last month keeps its own figures after this month's changes, on every screen and in the
 * downloaded Excel file. Last month's entries are written as entered then (dated in that month); this month's
 * changes go through the real forms.
 */
const prevBtn = (page: Page) => page.getByTestId('month-picker').getByRole('button', { name: 'वापस' });

test('past month: old rate, deactivated worker and item, order as of month end; Excel agrees; locked month guarded', async ({ page, browser }) => {
  test.setTimeout(180_000);
  const { d, month } = istPrevMonth();
  await setupAndLogin(page);

  // ---- last month, as entered then ----
  await injectPending(page, 'worker', { entityId: 'w-salim', name: 'Salim', jobTitle: 'weaver', payType: 'daily', dailyRatePaise: 40000, otRatePaise: 0, joinedOn: d(1), active: true, accessCode: '5678' }, d(1));
  await injectPending(page, 'worker', { entityId: 'w-imran', name: 'Imran', jobTitle: 'weaver', payType: 'monthly', salaryPaise: 1200000, otRatePaise: 0, joinedOn: d(1), active: true, accessCode: '5679' }, d(1));
  await injectPending(page, 'item', { entityId: 'i-jute', name: 'Jute', kind: 'raw', unit: 'kg', lowStockQty: 0, active: true }, d(1));
  await injectPending(page, 'buyer', { entityId: 'b-1', name: 'Sharma Exports', active: true }, d(1));
  await injectPending(page, 'order', { entityId: 'o-1', buyerId: 'b-1', orderNo: 'ORD-001', design: 'Kashan', size: '8x10', qty: 20, dueDate: d(25), pricePaise: 100000, receivedOn: d(1) }, d(1));
  for (const day of [d(2), d(3)]) await injectPending(page, 'attendance', { workerId: 'w-salim', status: 'present', otHours: 0 }, day);
  await injectPending(page, 'advance', { workerId: 'w-imran', amountPaise: 50000, mode: 'cash' }, d(4));
  await injectPending(page, 'stock_in', { itemId: 'i-jute', qty: 10000 }, d(5));
  await injectPending(page, 'stock_out', { itemId: 'i-jute', qty: 10000, purpose: 'production' }, d(24));
  await injectPending(page, 'delivery', { orderId: 'o-1', qty: 12 }, d(20));
  await injectPending(page, 'delivery', { orderId: 'o-1', qty: 8 }); // today
  await page.goto('/home');
  expect(await settled(page)).toEqual([]);

  // H-001: no rules are recorded for last month yet (the unit was set up today), so its unpaid wages use the first
  // recorded setting as a fallback. Wage sheet, pay screen and month report say so; the figures are not presented as checked.
  await page.goto('/wages'); await prevBtn(page).click();
  await expect(page.getByTestId('fallback-rules')).toBeVisible();
  await page.getByText('Salim').first().click();
  await expect(page.getByTestId('fallback-rules')).toBeVisible();
  await page.goto('/month'); await prevBtn(page).click();
  await expect(page.getByTestId('fallback-rules')).toBeVisible();
  // The unit's rules for last month, recorded as they were then: no paid off days, so the figures below are attendance
  // only. The warning goes.
  await setMonthRules(page, month, { offDayPolicy: 'none' });
  await page.goto('/wages'); await prevBtn(page).click();
  await expect(page.getByText('Salim').first()).toBeVisible();
  await expect(page.getByTestId('fallback-rules')).toHaveCount(0);

  // ---- this month's changes, through the forms ----
  await page.goto('/workers/w-salim/edit');
  await page.getByLabel(/एक दिन की दिहाड़ी/).fill('450');
  await page.getByRole('button', { name: 'सेव करें', exact: true }).click();
  await expect(page).toHaveURL(/\/workers\/w-salim$/);
  await page.goto('/workers/w-imran');
  await page.getByRole('button', { name: 'काम छोड़ दिया' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'पक्का करें' }).click();
  await expect(page.getByText('बंद', { exact: true }).first()).toBeVisible();
  await page.goto('/stock/i-jute');
  await page.getByRole('button', { name: 'आइटम बंद करें' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'पक्का करें' }).click();
  await page.goto('/orders/o-1/edit');
  await page.getByLabel(/कितने कालीन/).fill('25');
  await page.getByRole('button', { name: 'सेव करें', exact: true }).click();
  await expect(page).toHaveURL(/\/orders\/o-1$/);
  expect(await settled(page)).toEqual([]);

  // #33: Jute has movements, so its unit is fixed.
  await page.goto('/stock/i-jute/edit');
  await expect(page.getByLabel('इकाई')).toBeDisabled();

  // #31: Home still counts Imran's ₹500 advance.
  await page.goto('/home');
  await expect(page.getByTestId('tile-advances')).toContainText('₹500');

  // #30 #31: last month's wage sheet: Salim at ₹400 a day (2 days = ₹800), Imran unpaid: ₹12,000 less his ₹500 advance
  // (recovered by default) = ₹11,500; pending ₹12,300; 0 of 2 paid.
  await page.goto('/wages'); await prevBtn(page).click();
  await expect(page.getByTestId('wages-pending')).toContainText('₹12,300');
  await expect(page.getByText('0/2 को दिया')).toBeVisible();
  await page.getByText('Salim').first().click();
  await expect(page.getByTestId('wage-paid')).toHaveText('₹800');

  // #31 #32: the month report keeps Imran and Jute; the order summary is last month's own (8 pending × ₹1,000).
  await page.goto('/month'); await prevBtn(page).click();
  await expect(page.getByTestId('wage-sheet')).toContainText('Imran');
  await expect(page.getByTestId('wage-sheet')).toContainText('₹800');
  await expect(page.getByTestId('attendance-sheet')).toContainText('Imran');
  await expect(page.getByTestId('stock-sheet')).toContainText('Jute');
  await expect(page.getByTestId('month-amount-pending')).toContainText('₹8,000');

  // The downloaded Excel file says the same.
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-xlsx').click()]);
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile((await download.path())!);
  const col = (ws: import('exceljs').Worksheet, name: string, c: number) => { let v: unknown; ws.eachRow((row) => { if (row.getCell(1).value === name) v = row.getCell(c).value; }); return v; };
  const [summary, , wages, stock, orders] = wb.worksheets;
  expect([col(summary, 'चालू ऑर्डर', 2), col(summary, 'लेट', 2), col(summary, 'बाकी रकम', 2), col(summary, 'कुल बाकी', 2)]).toEqual([1, 1, 8000, 12300]);
  expect([col(wages, 'Salim', 6), col(wages, 'Imran', 6)]).toEqual([800, 12000]);
  expect(col(stock, 'Jute', 1)).toBe('Jute');
  expect([col(orders, 'ORD-001', 5), col(orders, 'ORD-001', 7), col(orders, 'ORD-001', 11)]).toEqual([20, 8, 8000]);

  // #30: Salim's own page shows last month at ₹800 too.
  await page.goto('/workers/w-salim');
  await page.getByTestId('send-link').click();
  const url = ((await page.getByRole('dialog').textContent()) ?? '').match(/https?:\/\/\S+\/w\/[A-Za-z0-9_-]+/)![0];
  await page.keyboard.press('Escape');
  const phone = await browser.newContext({ baseURL: 'http://localhost:5174', viewport: { width: 390, height: 844 } });
  const wp = await phone.newPage();
  await wp.goto(url);
  await expect(wp).toHaveURL(/\/w$/);
  await wp.getByRole('button', { name: 'वापस' }).first().click();
  await expect(wp.getByTestId('wp-estimate')).toHaveText('₹800');
  await expect(wp.getByTestId('wp-fallback')).toHaveCount(0);
  await phone.close();

  // #30: once last month is locked, a holiday added inside it is refused on the device and never saved.
  await page.goto('/wages'); await prevBtn(page).click();
  await page.getByRole('button', { name: /महीना लॉक करें/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: /पक्का करें/ }).click();
  await expect(page.getByText(/महीना लॉक है/).first()).toBeVisible();
  await page.goto('/settings');
  const card = page.getByTestId('holidays-card');
  await card.getByLabel('छुट्टी की तारीख').fill(d(10));
  await card.getByRole('button', { name: /छुट्टी जोड़ें/ }).click();
  await expect(page.getByText(/बंद महीने/).first()).toBeVisible();
  await expect(card.getByTestId(`holiday-${d(10)}`)).toHaveCount(0);

  // H-001: a new worker whose joining date falls in the locked month would add a paid row to it: refused, not saved.
  await page.goto('/workers/new');
  await page.getByLabel(/^नाम/).fill('Naya');
  await page.getByLabel(/महीने की तनख्वाह/).fill('9000');
  await page.getByLabel(/कब से काम पर/).fill(d(1));
  await page.getByRole('button', { name: 'सेव करें', exact: true }).click();
  await expect(page.getByText(/बंद महीने/).first()).toBeVisible();
  await expect(page).toHaveURL(/\/workers\/new$/);
  expect((await localRecords(page)).filter((r) => r.type === 'worker' && r.payload.name === 'Naya')).toHaveLength(0);
  await page.goto('/wages'); await prevBtn(page).click();
  await expect(page.getByTestId('wages-pending')).toContainText('₹12,300'); // the locked month is unchanged
  await expect(page.getByText('0/2 को दिया')).toBeVisible();
  expect(await settled(page)).toEqual([]);
});

/**
 * Sprint 3 release blocker: a joining-date edit must not change a locked month. Daily ₹400, joined on the 1st of last
 * month, no marks, paid Sundays: last month = Sundays × ₹400 (₹2,000 in November 2026). Moving the joining date to the
 * 20th would make it the Sundays from the 20th × ₹400 (₹800 in November 2026).
 */
test('locked month: a joining-date edit that would change its wages is refused on the device and the server', async ({ page }) => {
  test.setTimeout(150_000);
  const { d, month } = istPrevMonth();
  await setupAndLogin(page);
  await setMonthRules(page, month, { offDayPolicy: 'sundays' });
  const [y, m] = month.split('-').map(Number);
  const days = Array.from({ length: new Date(Date.UTC(y, m, 0)).getUTCDate() }, (_, i) => d(i + 1));
  const sundaysFrom = (from: string) => days.filter((x) => x >= from && new Date(`${x}T12:00:00Z`).getUTCDay() === 0).length;
  const inr = (rupees: number) => `₹${rupees.toLocaleString('en-IN')}`;
  const before = inr(sundaysFrom(d(1)) * 400);
  expect(sundaysFrom(d(20))).not.toBe(sundaysFrom(d(1))); // the edit would change the month's pay
  if (month === '2026-11') expect([before, inr(sundaysFrom(d(20)) * 400)]).toEqual(['₹2,000', '₹800']);

  const g = { entityId: 'w-guddu', name: 'Guddu', jobTitle: 'weaver', payType: 'daily', dailyRatePaise: 40000, otRatePaise: 0, joinedOn: d(1), active: true, accessCode: '6543' };
  await injectPending(page, 'worker', g, d(1));
  await page.goto('/home');
  expect(await settled(page)).toEqual([]);
  const unitId = await page.evaluate(() => JSON.parse(localStorage.getItem('bunkar.session')!).unitId as string);
  const pgVersions = async () => {
    const c = new pg.Client({ connectionString: process.env.DATABASE_URL }); c.on('error', () => {}); await c.connect();
    try { return (await c.query("SELECT json FROM e2e.records WHERE unit_id = $1 AND type = 'worker' AND json->'payload'->>'entityId' = 'w-guddu' ORDER BY seq", [unitId])).rows.map((r) => r.json.payload.joinedOn as string); } finally { await c.end(); }
  };
  const lastMonthPay = async () => {
    await page.goto('/wages'); await prevBtn(page).click();
    await expect(page.getByTestId('wages-pending')).toContainText(before);
    await page.getByText('Guddu').first().click();
    await expect(page.getByTestId('wage-paid')).toHaveText(before);
  };
  await lastMonthPay();
  await page.goto('/wages'); await prevBtn(page).click();
  await page.getByRole('button', { name: /महीना लॉक करें/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: /पक्का करें/ }).click();
  await expect(page.getByText(/महीना लॉक है/).first()).toBeVisible();

  // The worker form: moving the joining date to the 20th is refused on the device; nothing is saved or sent.
  await page.goto('/workers/w-guddu/edit');
  await page.getByLabel(/कब से काम पर/).fill(d(20));
  await page.getByRole('button', { name: 'सेव करें', exact: true }).click();
  await expect(page.getByText(/बंद महीने/).first()).toBeVisible();
  await expect(page).toHaveURL(/\/workers\/w-guddu\/edit$/);
  expect((await localRecords(page)).filter((r) => r.type === 'worker' && r.payload.entityId === 'w-guddu')).toHaveLength(1);

  // The same change sent to the server without the device check (an older app, another device): refused there.
  await injectPending(page, 'worker', { ...g, joinedOn: d(20) });
  await page.goto('/home');
  expect(await settled(page)).toEqual(['worker period_locked']);
  expect(await pgVersions()).toEqual([d(1)]); // no worker version in PostgreSQL
  await lastMonthPay();                         // last month's wages unchanged

  // A legitimate edit: an earlier joining date leaves the locked month as it was, so it is saved.
  const earlier = `${month === `${y}-01` ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`}-15`;
  await page.goto('/workers/w-guddu/edit');
  await page.getByLabel(/कब से काम पर/).fill(earlier);
  await page.getByRole('button', { name: 'सेव करें', exact: true }).click();
  await expect(page).toHaveURL(/\/workers\/w-guddu$/);
  await expect.poll(pgVersions, { timeout: 25_000 }).toEqual([d(1), earlier]);
  await lastMonthPay();
});
