// #24 review rounds 2 and 3 in a real browser. The owner hides prices: the operator's device strips them in place,
// deletes nothing, keeps its unsent advance and sends it. The owner shows prices again: the device refreshes them with
// a scan from 0; that scan is cut off, the browser goes offline and restarts: the refresh is still shown (R3-03), an
// edit of the priced order waits at the write boundary, and once online the prices come back by themselves.
import { test, expect } from '@playwright/test';
import { setupAndLogin, injectPending, localRecords, settled, setPerms, addStaffLogin, operatorDevice } from './fixtures';

/** Offline in the dev setup (no service worker): the API is unreachable and the app starts with navigator.onLine false. */
async function offline(p: import('@playwright/test').Page, on: boolean) {
  if (on) { await p.evaluate(() => localStorage.setItem('e2e.offline', '1')); await p.route('**/api/**', (r) => r.abort('internetdisconnected')); }
  else { await p.evaluate(() => localStorage.removeItem('e2e.offline')); await p.unroute('**/api/**'); }
}

test('R2-03/R3-03: hide prices in place; an interrupted price refresh survives an offline restart; priced edits wait', async ({ page, browser }) => {
  test.setTimeout(240_000);
  await setupAndLogin(page);
  await addStaffLogin(page, 'Munshi Ji', '2222');
  await injectPending(page, 'buyer', { entityId: 'b-28', name: 'Sharma Exports', phone: '', city: '', active: true });
  await injectPending(page, 'order', { entityId: 'o-28', buyerId: 'b-28', orderNo: 'ORD-28', design: 'Kashan', size: '8x10', qty: 2, dueDate: '2026-12-31', pricePaise: 56_000, receivedOn: '2026-12-01' });
  await injectPending(page, 'worker', { entityId: 'w-28', name: 'Salim', phone: '', jobTitle: 'weaver', payType: 'daily', dailyRatePaise: 40_000, otRatePaise: 0, joinedOn: '2026-01-01', active: true, accessCode: '4321' });
  await page.reload(); expect(await settled(page)).toEqual([]);
  await page.goto('/settings');
  const unitId = (await page.getByTestId('join-unit-id').textContent())!.trim();
  const unitKey = (await page.getByTestId('join-unit-key').textContent())!.trim();
  const { ctx, op } = await operatorDevice(browser, page, unitId, unitKey, 'Munshi Ji', '2222');
  await op.addInitScript(() => { if (localStorage.getItem('e2e.offline') === '1') Object.defineProperty(Navigator.prototype, 'onLine', { get: () => false }); });
  try {
    const orders = async () => (await localRecords(op)).filter((r) => r.type === 'order').map((r) => [r.sync, r.payload.pricePaise]);
    await expect.poll(orders, { timeout: 20_000 }).toEqual([['synced', 56_000]]);
    const before = (await localRecords(op)).filter((r) => r.sync === 'synced').map((r) => r.id);

    // Offline, the operator gives an advance; the owner hides prices meanwhile.
    await ctx.setOffline(true);
    const pending = await injectPending(op, 'advance', { workerId: 'w-28', amountPaise: 30_000, mode: 'cash' });
    await setPerms(page, { seePrices: false });
    expect(await settled(page)).toEqual([]);
    let fromZero = 0;
    await op.route('**/api/sync', async (route) => { if (JSON.parse(route.request().postData() ?? '{}').since === 0) fromZero += 1; return route.continue(); });
    await ctx.setOffline(false);
    await op.reload();
    await expect.poll(orders, { timeout: 30_000 }).toEqual([['synced', undefined]]);
    expect(await settled(op)).toEqual([]);
    let rows = await localRecords(op);
    expect(rows.find((r) => r.id === pending)?.sync).toBe('synced');
    const after = new Set(rows.filter((r) => r.sync === 'synced').map((r) => r.id));
    expect(before.filter((id) => !after.has(id)), 'nothing deleted').toEqual([]);
    expect(rows.every((r) => !('pricePaise' in r.payload) && !('costPaise' in r.payload))).toBe(true);
    expect(fromZero, 'hiding prices needs no pull from 0').toBe(0);
    await op.unroute('**/api/sync');

    // The owner shows prices again. Every request from 0 (the price scan) is cut off.
    await op.route('**/api/sync', async (route) => (JSON.parse(route.request().postData() ?? '{}').since === 0 ? route.abort() : route.continue()));
    await setPerms(page, { seePrices: true });
    expect(await settled(page)).toEqual([]);
    await op.reload();
    await expect(op.getByTestId('sync-resyncing')).toHaveAttribute('data-recovery', 'prices', { timeout: 30_000 });
    // Offline restart: the refresh is still shown; an edit of the priced order waits.
    await op.unroute('**/api/sync');
    await offline(op, true);
    await op.reload();
    await expect(op.getByText('ऑफलाइन').first()).toBeVisible();
    await expect(op.getByTestId('sync-resyncing')).toHaveAttribute('data-recovery', 'prices');
    await expect(op.getByTestId('recovery-banner')).toBeVisible();
    await op.goto('/orders/o-28/edit');
    await op.getByLabel(/डिज़ाइन/).fill('Kashan 2');
    await op.getByRole('button', { name: 'सेव करें', exact: true }).click();
    await expect(op.getByText('यह अभी नहीं हो सकता').first()).toBeVisible();
    expect((await localRecords(op)).filter((r) => r.type === 'order').length, 'nothing was saved').toBe(1);
    // Online again, nothing cut off: the prices come back by themselves.
    await offline(op, false);
    await op.reload();
    await expect.poll(orders, { timeout: 30_000 }).toEqual([['synced', 56_000]]);
    await expect(op.getByTestId('sync-resyncing')).toHaveCount(0, { timeout: 20_000 });
    rows = await localRecords(op);
    expect(rows.filter((r) => r.type === 'advance').map((r) => r.payload.amountPaise)).toEqual([30_000]);
  } finally { await ctx.close(); }
});
