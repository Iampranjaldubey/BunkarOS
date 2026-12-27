// H-001 (#38): on this device, a month that uses the unit's first recorded setting as a fallback is paid only by the owner.
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach } from 'vitest';
const store = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k), clear: () => m.clear(), key: () => null, length: 0 }; };
vi.stubGlobal('localStorage', store());
vi.stubGlobal('sessionStorage', store());
import { db } from './db';
import { addRecord, HistoryLockedError } from './repo';
import { switchIdentity } from '../sync/state';

const pay = (month: string) => ({ workerId: 'w1', month, grossPaise: 100_000, otPaise: 0, deductions: [], advanceRecoveredPaise: 0, netPaise: 100_000, roundingPaise: 0, paidPaise: 100_000, mode: 'cash' });
async function as(role: 'owner' | 'staff') {
  await db.records.clear(); await db.meta.clear();
  localStorage.clear(); sessionStorage.clear();
  await db.meta.put({ key: 'bunkar.unit', value: { unitId: 'u1', unitKey: 'k'.repeat(43), unitName: 'U' } });
  await switchIdentity({ userId: role, role, unitId: 'u1' }, { seePrices: true });
  await db.meta.put({ key: 'sync.unit|u1', value: { v: 2, unitId: 'u1', cursor: 0, view: { seePrices: true }, epoch: 0, complete: true, scan: null } });
  // The unit was set up on 5 December 2026: its first recorded setting.
  await db.records.put({ id: 'set-1', type: 'setting', unitId: 'u1', payload: { entityId: 'unit', unitName: 'U', workingDaysPerMonth: 26, holidays: [] }, by: 'owner', role: 'owner', device: 'd', at: '2026-12-05T06:00:00.000Z', day: '2026-12-05', sync: 'synced' });
}
beforeEach(async () => { await as('staff'); });

describe('H-001: owner review of a fallback month', () => {
  it('an operator cannot pay November (before the first setting): HistoryLockedError owner_review, nothing stored', async () => {
    const err = await addRecord('wage_payment', pay('2026-11')).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HistoryLockedError);
    expect((err as HistoryLockedError).reason).toBe('owner_review');
    expect(await db.records.where('type').equals('wage_payment').count()).toBe(0);
  });
  it('an operator can pay December; the owner can pay November', async () => {
    await addRecord('wage_payment', pay('2026-12'));
    expect(await db.records.where('type').equals('wage_payment').count()).toBe(1);
    await as('owner');
    await addRecord('wage_payment', pay('2026-11'));
    expect(await db.records.where('type').equals('wage_payment').count()).toBe(1);
  });
});

describe('Sprint 3 blocker: a joining-date edit on this device', () => {
  const g = { entityId: 'w-g', name: 'Guddu', jobTitle: 'weaver', payType: 'daily', dailyRatePaise: 40_000, otRatePaise: 0, joinedOn: '2026-11-01', active: true };
  async function lockedNovember() {
    await as('owner');
    await db.records.bulkPut([
      { id: 'w-g-1', type: 'worker', unitId: 'u1', payload: g, by: 'owner', role: 'owner', device: 'd', at: '2026-11-01T06:00:00.000Z', day: '2026-11-01', sync: 'synced' },
      { id: 'lock-11', type: 'period_lock', unitId: 'u1', payload: { month: '2026-11' }, by: 'owner', role: 'owner', device: 'd', at: '2026-12-01T06:00:00.000Z', day: '2026-12-01', sync: 'synced' },
    ]);
  }
  const versions = async () => (await db.records.where('type').equals('worker').toArray()).filter((r) => (r.payload as { entityId: string }).entityId === 'w-g');
  it('moving the joining date into locked November: HistoryLockedError period_locked, no new version', async () => {
    await lockedNovember();
    const err = await addRecord('worker', { ...g, joinedOn: '2026-11-20' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HistoryLockedError);
    expect((err as HistoryLockedError).reason).toBe('period_locked');
    expect(await versions()).toHaveLength(1);
  });
  it('an earlier joining date leaves November as it was: saved', async () => {
    await lockedNovember();
    await addRecord('worker', { ...g, joinedOn: '2026-10-15' });
    expect((await versions()).map((r) => (r.payload as { joinedOn: string }).joinedOn).sort()).toEqual(['2026-10-15', '2026-11-01']);
  });
});
