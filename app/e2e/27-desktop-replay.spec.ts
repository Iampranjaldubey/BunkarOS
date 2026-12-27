// #24 review round 2, R2-01: an owner order of ₹560 is sent again without its price (a stored record's id with a
// copy that lacks the owner's own price). The authoritative ₹560 must stay on the server and on this device.
import { test, expect } from '@playwright/test';
import { setupAndLogin, injectPending, localRecords, settled } from './fixtures';

test('R2-01: an owner order resent without its price keeps the ₹560 total on this device after a reload', async ({ page }) => {
  test.setTimeout(120_000);
  await setupAndLogin(page);
  await injectPending(page, 'buyer', { entityId: 'b-560', name: 'Sharma Exports', phone: '', city: '', active: true });
  const id = await injectPending(page, 'order', { entityId: 'o-560', buyerId: 'b-560', orderNo: 'ORD-560', design: 'Kashan', size: '8x10', qty: 1, dueDate: '2026-12-31', pricePaise: 56_000, receivedOn: '2026-12-01' });
  await page.reload(); expect(await settled(page)).toEqual([]);
  await page.goto('/orders/o-560');
  await expect(page.getByText('₹560').first()).toBeVisible();

  // This device's copy of the stored order loses its price and is queued again (as a stale or edited copy would be).
  await page.evaluate(async (id) => {
    const req = indexedDB.open('bunkar-mvp');
    const idb: IDBDatabase = await new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
    await new Promise<void>((res, rej) => {
      const tx = idb.transaction('records', 'readwrite'); const st = tx.objectStore('records');
      const g = st.get(id);
      g.onsuccess = () => { const r = g.result; const { pricePaise: _p, ...rest } = r.payload; st.put({ ...r, payload: rest, sync: 'pending' }); };
      tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error);
    });
  }, id);
  await page.reload(); await settled(page);
  await page.reload(); await settled(page);
  const local = (await localRecords(page)).filter((r) => r.id === id);
  expect(local.map((r) => [r.sync, r.payload.pricePaise])).toEqual([['synced', 56_000]]);
  await page.goto('/orders/o-560');
  await expect(page.getByText('₹560').first()).toBeVisible();
});
