// #26 on the real sync client and fake IndexedDB: entries refused while the organisation is paused are kept whole and
// sent once it is active again; entries an older app marked refused come back only when nothing could have been
// removed from them; module_off stays a refusal (owner decision 2026-12-25).
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
const store = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k), clear: () => m.clear() }; };
vi.stubGlobal('localStorage', store());
vi.stubGlobal('sessionStorage', store());
import { db } from '../db/db';
import type { Rec, OrderP, AdvanceP, SettingP } from '../db/types';
import { syncNow, getSyncState } from './client';
import { FakeServer, tokenFor } from './testkit';
import { switchIdentity } from './state';
import { advanceBalance } from '../domain/advances';

let n = 0;
const OWNER = { by: 'owner', role: 'owner' as const };
const rec = (type: Rec['type'], payload: unknown, over: Partial<Rec> = {}): Rec => ({ id: `idp-${++n}`, type, unitId: 'u1', payload, by: 'op', role: 'staff', device: 'pc', at: new Date(Date.UTC(2026, 11, 1) + n * 1000).toISOString(), day: '2026-12-01', sync: 'pending', ...over });
const advance = (workerId: string, amountPaise: number, over: Partial<Rec> = {}) => rec('advance', { workerId, amountPaise, mode: 'cash' } satisfies AdvanceP, over);
const attendance = (workerId: string, over: Partial<Rec> = {}) => rec('attendance', { workerId, status: 'present', otHours: 0 }, over);
const order = (entityId: string, pricePaise?: number, over: Partial<Rec> = {}) => rec('order', { entityId, buyerId: 'b', orderNo: entityId, design: 'K', size: '8x10', qty: 1, dueDate: '2026-12-31', receivedOn: '2026-12-01', ...(pricePaise !== undefined ? { pricePaise } : {}) } as OrderP, over);
const setting = () => rec('setting', { entityId: 'unit', unitName: 'U', ownerPhone: '9', lang: 'hi', workingDaysPerMonth: 26, photoRequiredAbovePaise: 200000, holidays: [], operatorPerms: { addEntries: true, seePrices: true } } as SettingP, OWNER);
const user = (id: string, role: 'owner' | 'staff') => rec('user', { entityId: id, name: id, phone: '', role, active: true }, OWNER);
const ORG = (status: 'active' | 'paused' | 'invited') => ({ industry: 'carpet', modules: { attendance: true, wages: true, advances: true, stock: true, orders: true, catalogue: true }, status });
const unitRows = async () => (await db.records.toArray()).filter((r) => r.unitId === 'u1');
const stored = (id: string) => srv.rows.filter((x) => x.rec.id === id);
const sends = (id: string) => srv.calls.filter((c) => c.pushed.includes(id)).length;
async function as(userId: string, role: 'owner' | 'staff') {
  await db.meta.put({ key: 'bunkar.auth', value: { token: tokenFor(userId), exp: Date.now() + 3_600_000, userId } });
  return switchIdentity({ userId, role, unitId: 'u1' }, { seePrices: true });
}

let srv: FakeServer;
beforeEach(async () => {
  vi.stubGlobal('navigator', { onLine: true });
  await db.records.clear(); await db.meta.clear(); await db.photos.clear();
  localStorage.clear(); sessionStorage.clear();
  await db.meta.put({ key: 'bunkar.unit', value: { unitId: 'u1', unitKey: 'k'.repeat(43), unitName: 'U' } });
  await db.meta.put({ key: 'unitRegistered', value: true });
  srv = new FakeServer();
  srv.org = ORG('active');
  vi.stubGlobal('fetch', srv.fetch);
  srv.store(user('owner', 'owner')); srv.store(user('op', 'staff')); srv.store(setting());
});
afterEach(() => { vi.restoreAllMocks(); });

describe('#26: entries refused because the account is paused', () => {
  it('an operator\'s ₹500 advance and an attendance mark written offline: kept pending and whole, not refused, not sent again while paused (also after a restart), stored once when active', async () => {
    await as('op', 'staff'); await syncNow();
    const a = advance('w1', 50_000); const m = attendance('w1');
    await db.records.bulkPut([a, m]);                 // written offline, before this device knew of the pause
    srv.org = ORG('paused');
    await syncNow(); await syncNow(); await syncNow();
    for (const r of [a, m]) {
      const local = (await db.records.get(r.id))!;
      expect([local.sync, local.held, local.rejectReason]).toEqual(['pending', 'org_paused', undefined]);
      expect(local.payload, 'kept whole').toEqual(r.payload);
      expect(stored(r.id), 'nothing stored while paused').toHaveLength(0);
      expect(sends(r.id), 'sent once, then kept back while paused').toBe(1);
    }
    expect(advanceBalance(await unitRows(), 'w1'), 'still counted on this device').toBe(50_000);
    expect([getSyncState().paused, getSyncState().held], 'counted apart from permission holds').toEqual([2, 0]);
    // The app is closed and opened again while the account is still paused: nothing is sent.
    vi.resetModules(); const app = await import('./client');
    await app.syncNow();
    expect(sends(a.id)).toBe(1);
    expect((await db.records.get(a.id))?.sync).toBe('pending');
    // The founders make the account active again: one sync stores each entry exactly once.
    srv.org = ORG('active');
    await app.syncNow();
    expect(stored(a.id).map((x) => (x.rec.payload as AdvanceP).amountPaise)).toEqual([50_000]);
    expect(stored(m.id)).toHaveLength(1);
    expect([(await db.records.get(a.id))?.sync, (await db.records.get(a.id))?.held]).toEqual(['synced', undefined]);
    await app.syncNow();
    expect(stored(a.id), 'never twice').toHaveLength(1);
    expect(app.getSyncState().paused).toBe(0);
  });

  it('once the device knows the account is paused, new entries are not sent at all, the owner\'s too; they go when it is active', async () => {
    await as('owner', 'owner');
    srv.org = ORG('paused'); await syncNow();          // a pull tells this device about the pause
    const a = advance('w1', 30_000, OWNER); await db.records.put(a);
    await syncNow();
    expect(sends(a.id)).toBe(0);
    expect([(await db.records.get(a.id))?.sync, (await db.records.get(a.id))?.held]).toEqual(['pending', 'org_paused']);
    srv.org = ORG('active'); await syncNow();
    expect(stored(a.id)).toHaveLength(1);
  });

  it('module_off stays a refusal: not kept back, not sent again', async () => {
    await as('owner', 'owner'); await syncNow();
    srv.refuse = (r) => (r.type === 'order' ? 'module_off' : undefined);
    const o = order('ORD-M', 40_000, OWNER); await db.records.put(o);
    await syncNow(); await syncNow();
    const local = (await db.records.get(o.id))!;
    expect([local.sync, local.rejectReason, local.held]).toEqual(['rejected', 'module_off', undefined]);
    expect(sends(o.id)).toBe(1);
  });
});

describe('#26: entries an older app marked refused with org_paused', () => {
  it('come back only when nothing could have been removed from them; nothing missing is filled in; an entry corrected on this device stays refused', async () => {
    await as('owner', 'owner'); await syncNow();
    srv.org = ORG('paused');
    const refused = (r: Rec): Rec => ({ ...r, sync: 'rejected', rejectReason: 'org_paused' });
    const adv = refused(advance('w1', 50_000, OWNER));          // an advance has no field a device removes: whole
    const priced = refused(order('ORD-P', 90_000, OWNER));      // its price is there, so none was removed
    const bare = refused(order('ORD-B', undefined, OWNER));     // no price: it may have been removed
    const usr = refused(user('op3', 'staff'));                  // no PIN fields: they may have been removed
    const undone = refused(advance('w2', 20_000, OWNER));       // corrected on this device (reversed, entered again)
    const rev = rec('reversal', { targetId: undone.id, reason: 'entered again' }, { ...OWNER, sync: 'synced' });
    const again = refused(advance('w3', 15_000, OWNER));        // the user entered the same advance again later
    const again2 = advance('w3', 15_000, { ...OWNER, sync: 'synced' });
    srv.store(rev); srv.store(again2);
    await db.records.bulkPut([adv, priced, bare, usr, undone, rev, again, again2]);
    await syncNow();
    const state = async (r: Rec) => { const l = (await db.records.get(r.id))!; return [l.sync, l.held ?? l.rejectReason]; };
    expect(await state(adv)).toEqual(['pending', 'org_paused']);
    expect(await state(priced)).toEqual(['pending', 'org_paused']);
    for (const r of [bare, usr, undone, again]) expect(await state(r), r.id).toEqual(['rejected', 'org_paused']);
    srv.org = ORG('active'); await syncNow(); await syncNow();
    expect(stored(adv.id).map((x) => (x.rec.payload as AdvanceP).amountPaise)).toEqual([50_000]);
    expect(stored(priced.id).map((x) => (x.rec.payload as OrderP).pricePaise)).toEqual([90_000]);
    for (const r of [bare, usr, undone, again]) expect(sends(r.id), `${r.id} never sent`).toBe(0);
    expect(advanceBalance(await unitRows(), 'w3'), 'the advance entered again counts once').toBe(15_000);
    expect((await db.records.get(bare.id))?.payload, 'nothing filled in').toEqual(bare.payload);
  });
});
