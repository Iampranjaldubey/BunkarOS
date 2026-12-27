// #28: a save that fails on this device (storage full, IndexedDB error) is reported as such, and nothing is stored.
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
const store = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k), clear: () => m.clear() }; };
vi.stubGlobal('localStorage', store());
vi.stubGlobal('sessionStorage', store());
import { db } from './db';
import { addRecord, LocalSaveError, WriteBlockedError } from './repo';
import { switchIdentity } from '../sync/state';

beforeEach(async () => {
  await db.records.clear(); await db.meta.clear(); await db.photos.clear();
  localStorage.clear(); sessionStorage.clear();
  await db.meta.put({ key: 'bunkar.unit', value: { unitId: 'u1', unitKey: 'k'.repeat(43), unitName: 'U' } });
  await switchIdentity({ userId: 'owner', role: 'owner', unitId: 'u1' }, { seePrices: true });
  await db.meta.put({ key: 'sync.unit|u1', value: { v: 2, unitId: 'u1', cursor: 0, view: { seePrices: true }, epoch: 0, complete: true, scan: null } });
});
afterEach(() => { vi.restoreAllMocks(); });

describe('#28: a failed save on this device', () => {
  it('storage full while saving a ₹500 advance: LocalSaveError, nothing stored', async () => {
    vi.spyOn(db.records, 'put').mockRejectedValueOnce(new DOMException('The quota has been exceeded.', 'QuotaExceededError'));
    const err = await addRecord('advance', { workerId: 'w1', amountPaise: 50_000, mode: 'cash' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LocalSaveError);
    expect(await db.records.count()).toBe(0);
  });
  it('a write the app itself refuses keeps its own error (not a storage failure)', async () => {
    await db.meta.put({ key: 'sync.unit|u1', value: { v: 2, unitId: 'u1', cursor: 0, view: { seePrices: true }, epoch: 0, complete: false, scan: { next: 0, reason: 'verify' } } });
    const err = await addRecord('wage_payment', { workerId: 'w1', month: '2026-12' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(WriteBlockedError);
  });
});
