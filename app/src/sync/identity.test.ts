// #24 review round 3 on the real sync client and fake IndexedDB: held entries (R3-01), one active identity per browser
// profile (R3-02), recovery state and write limits also offline (R3-03), what screens and the Excel export receive.
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
const store = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k), clear: () => m.clear() }; };
vi.stubGlobal('localStorage', store());
vi.stubGlobal('sessionStorage', store());
import { db } from '../db/db';
import type { Rec, OrderP, AdvanceP, CarpetP, SettingP, WorkerP } from '../db/types';
import { syncNow, getSyncState } from './client';
import { FakeServer, tokenFor } from './testkit';
import { switchIdentity, clearIdentity, readUnitState, readIdentity } from './state';
import { addRecord, allRecords, WriteBlockedError, StaleTabError } from '../db/repo';
import { getStoredSession, bindTab } from '../lib/session-store';
import { loginWithPin, storePinVerifier, joinUnit } from '../app/session';
import { JoinBlockedError } from '../app/unit-switch';
import { advanceBalance } from '../domain/advances';
import { monthReport } from '../domain/dashboard';
import { exportMonthXlsx } from '../features/month/export';
import { redactForViewer } from '../db/redact';

let n = 0;
const rec = (type: Rec['type'], payload: unknown, over: Partial<Rec> = {}): Rec => ({ id: `id3-${++n}`, type, unitId: 'u1', payload, by: 'op', role: 'staff', device: 'pc', at: new Date(Date.UTC(2026, 11, 1) + n * 1000).toISOString(), day: '2026-12-01', sync: 'pending', ...over });
const order = (entityId: string, pricePaise?: number, over: Partial<Rec> = {}) => rec('order', { entityId, buyerId: 'b', orderNo: entityId, design: 'K', size: '8x10', qty: 1, dueDate: '2026-12-31', receivedOn: '2026-12-01', ...(pricePaise !== undefined ? { pricePaise } : {}) } as OrderP, over);
const advance = (workerId: string, amountPaise: number, over: Partial<Rec> = {}) => rec('advance', { workerId, amountPaise, mode: 'cash' } satisfies AdvanceP, over);
const setting = (perms: Partial<SettingP['operatorPerms']>, at = n) => rec('setting', { entityId: 'unit', unitName: 'U', ownerPhone: '9', lang: 'hi', workingDaysPerMonth: 26, photoRequiredAbovePaise: 200000, holidays: [], operatorPerms: { addEntries: true, seePrices: true, ...perms } } as SettingP, { by: 'owner', role: 'owner', at: new Date(Date.UTC(2026, 11, 1) + at * 1000).toISOString() });
const user = (id: string, role: 'owner' | 'staff') => rec('user', { entityId: id, name: id, phone: '', role, active: true }, { by: 'owner', role: 'owner' });
const PRICES = ['pricePaise', 'costPaise'];
const hasPrice = (r: Rec) => PRICES.some((k) => k in (r.payload as object));
const unitRows = async () => (await db.records.toArray()).filter((r) => r.unitId === 'u1');
const dump = async () => JSON.stringify({ records: await db.records.toArray(), meta: await db.meta.toArray() });
const token = (userId: string) => db.meta.put({ key: 'bunkar.auth', value: { token: tokenFor(userId), exp: Date.now() + 3_600_000, userId } });
/** Log in as `userId` (token + active identity), the way loginWithPin ends. */
async function as(userId: string, role: 'owner' | 'staff', seePrices = role === 'owner') {
  await token(userId);
  return switchIdentity({ userId, role, unitId: 'u1' }, { seePrices });
}

let srv: FakeServer;
beforeEach(async () => {
  vi.stubGlobal('navigator', { onLine: true });
  await db.records.clear(); await db.meta.clear(); await db.photos.clear();
  localStorage.clear(); sessionStorage.clear();
  await db.meta.put({ key: 'bunkar.unit', value: { unitId: 'u1', unitKey: 'k'.repeat(43), unitName: 'U' } });
  await db.meta.put({ key: 'unitRegistered', value: true });
  srv = new FakeServer();
  vi.stubGlobal('fetch', srv.fetch);
  srv.store(user('owner', 'owner')); srv.store(user('op', 'staff')); srv.store(user('op2', 'staff'));
  srv.store(setting({}));
});
afterEach(() => { vi.restoreAllMocks(); });

describe('R3-01: an unsent priced entry survives a permission downgrade', () => {
  it('a new ₹900 order and an edit of an existing priced order, written while prices were shown, are held whole, never sent, then sent once when prices return', async () => {
    srv.store(order('ORD-1', 56_000, { by: 'owner', role: 'owner' }));
    await as('op', 'staff', true);
    await syncNow();
    const fresh = order('ORD-900', 90_000);
    const edit = { ...order('ORD-1', 56_000), payload: { ...(order('ORD-1', 56_000).payload as OrderP), notes: 'operator edit' } };
    await db.records.bulkPut([fresh, edit]);            // written offline while the operator could see prices
    srv.views.set('op', { seePrices: false }); srv.store(setting({ seePrices: false }));
    await syncNow(); await syncNow();
    for (const r of [fresh, edit]) {
      const local = (await db.records.get(r.id))!;
      expect([local.sync, local.held, local.rejectReason]).toEqual(['pending', 'forbidden_price', undefined]);
      expect(local.payload, 'kept whole, price included').toEqual(r.payload);
      expect(srv.rows.some((x) => x.rec.id === r.id), 'not sent under the restricted login').toBe(false);
    }
    expect(getSyncState().held).toBe(2);
    expect((await unitRows()).filter((r) => r.sync === 'synced').some(hasPrice), 'stored copies carry no price').toBe(false);
    // A restart keeps them; the owner shows prices again; they go once, with their prices.
    vi.resetModules(); const app = await import('./client'); await app.syncNow();
    srv.views.set('op', { seePrices: true }); srv.store(setting({ seePrices: true }));
    await app.syncNow(); await app.syncNow();
    expect(srv.rows.filter((x) => x.rec.id === fresh.id).map((x) => (x.rec.payload as OrderP).pricePaise)).toEqual([90_000]);
    expect(srv.rows.filter((x) => x.rec.id === edit.id).map((x) => (x.rec.payload as OrderP).pricePaise)).toEqual([56_000]);
    expect((await db.records.get(fresh.id))?.sync).toBe('synced');
    expect(app.getSyncState().held).toBe(0);
  });

  it('an older app had marked it refused (forbidden_price): it becomes held again, whole', async () => {
    await as('op', 'staff', false);
    srv.views.set('op', { seePrices: false });
    const o = { ...order('ORD-900', 90_000), sync: 'rejected' as const, rejectReason: 'forbidden_price' };
    await db.records.put(o);
    await syncNow();
    const local = (await db.records.get(o.id))!;
    expect([local.sync, local.held, (local.payload as OrderP).pricePaise]).toEqual(['pending', 'forbidden_price', 90_000]);
  });

  it('the server refuses it for lack of permission (its rules changed before this device knew): held, not stripped, not refused', async () => {
    await as('op', 'staff', true);
    await syncNow();
    srv.views.set('op', { seePrices: false });            // the server knows; this device's setting still says shown
    const o = order('ORD-900', 90_000); await db.records.put(o);
    await syncNow(); await syncNow();
    const local = (await db.records.get(o.id))!;
    expect([local.sync, local.held, (local.payload as OrderP).pricePaise]).toEqual(['pending', 'forbidden_price', 90_000]);
    expect(srv.calls.filter((c) => c.pushed.includes(o.id)).length, 'sent once, then held').toBe(1);
  });

  it('"add entries" turned off: an unsent ₹500 advance is held (not refused), and sent when the toggle is back on', async () => {
    await as('op', 'staff', true);
    await syncNow();
    const a = advance('w1', 50_000); await db.records.put(a);
    srv.store(setting({ addEntries: false }));
    srv.refuse = (r) => (r.by === 'op' && srv.rows.filter((x) => x.rec.type === 'setting').at(-1)!.rec.payload && ((srv.rows.filter((x) => x.rec.type === 'setting').at(-1)!.rec.payload as SettingP).operatorPerms?.addEntries === false) ? 'forbidden_permission' : undefined);
    await syncNow(); await syncNow();
    expect([(await db.records.get(a.id))?.sync, (await db.records.get(a.id))?.held]).toEqual(['pending', 'forbidden_permission']);
    expect(advanceBalance(await unitRows(), 'w1'), 'counted on this device while it waits').toBe(50_000);
    srv.store(setting({ addEntries: true }));
    await syncNow(); await syncNow();
    expect((await db.records.get(a.id))?.sync).toBe('synced');
    expect(srv.rows.filter((x) => x.rec.id === a.id)).toHaveLength(1);
  });

  it('the owner\'s unsent entries are never held', async () => {
    await as('owner', 'owner');
    const o = order('ORD-O', 12_300, { by: 'owner', role: 'owner' }); await db.records.put(o);
    await syncNow();
    expect((await db.records.get(o.id))?.sync).toBe('synced');
  });
});

describe('R3-02: one active login per browser profile', () => {
  it('a staff tab and an owner tab: the owner login locks the staff tab; its writes are refused; the staff session never pulls prices', async () => {
    srv.store(order('ORD-1', 56_000, { by: 'owner', role: 'owner' }));
    srv.views.set('op', { seePrices: false }); srv.store(setting({ seePrices: false }));
    const staff = await as('op', 'staff', false);
    await syncNow();
    expect((await unitRows()).some(hasPrice), 'staff session: no price on the device').toBe(false);
    const tabA = staff.gen;                              // tab A runs as staff
    const owner = await as('owner', 'owner');            // tab B logs in as the owner
    bindTab(tabA);                                       // back in tab A
    expect(getStoredSession(), 'tab A has no session now').toBeNull();
    await expect(addRecord('advance', { workerId: 'w', amountPaise: 1, mode: 'cash' })).rejects.toBeInstanceOf(StaleTabError);
    bindTab(owner.gen);
    expect(getStoredSession()?.userId).toBe('owner');
    await syncNow();                                     // the owner's tab syncs: prices are the owner's to see
    expect((await unitRows()).some(hasPrice)).toBe(true);
    // A staff login again (offline, the local setting hides prices): prices are removed at once, before any answer.
    vi.stubGlobal('navigator', { onLine: false });
    await as('op', 'staff', false);
    expect((await db.records.toArray()).some(hasPrice), 'IndexedDB holds no price').toBe(false);
    expect(await dump()).not.toMatch(/56000/);
  });

  it('switching to a staff login waits while another login\'s unsent entries carry prices; logout keeps them; the owner sends them, then the switch works', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    await storePinVerifier('op', '2222');
    await as('owner', 'owner');
    const o = order('ORD-777', 77_700, { by: 'owner', role: 'owner' }); await db.records.put(o);
    await clearIdentity();                               // the owner logs out offline: nothing is deleted
    expect((await db.records.get(o.id))?.sync).toBe('pending');
    const staffUser = { entityId: 'op', name: 'op', phone: '', role: 'staff' as const, active: true };
    expect(await loginWithPin(staffUser, '2222', 'u1')).toEqual({ ok: false, reason: 'other_unsent' });
    expect(await readIdentity()).toBeNull();
    vi.stubGlobal('navigator', { onLine: true });
    await as('owner', 'owner'); await syncNow();          // the owner sends them
    expect((await db.records.get(o.id))?.sync).toBe('synced');
    await clearIdentity();
    vi.stubGlobal('navigator', { onLine: false });
    expect((await loginWithPin(staffUser, '2222', 'u1')).ok).toBe(true);
  });

  it('screens and the Excel export get no price under a staff login, also from the owner\'s unsent entries, even if a screen asked for prices', async () => {
    srv.store(order('ORD-1', 56_000, { by: 'owner', role: 'owner' }));
    await as('owner', 'owner'); await syncNow();
    await db.records.put(order('ORD-2', 33_300, { by: 'owner', role: 'owner' })); // the owner's, unsent
    srv.views.set('op', { seePrices: false }); srv.store(setting({ seePrices: false }));
    await clearIdentity(); await as('op', 'staff', false); await syncNow();
    const seen = await allRecords();
    expect(seen.some(hasPrice), 'the read boundary removes every price').toBe(false);
    const r = monthReport(seen, '2026-12', '2026-12-10', [] as WorkerP[], [], undefined);
    const blob = await exportMonthXlsx(r, 'U', 'en', { prices: true }); // the screen gate bypassed on purpose
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(new Uint8Array(await blob.arrayBuffer()) as unknown as Parameters<typeof wb.xlsx.load>[0]);
    const cells: unknown[] = [];
    wb.eachSheet((ws) => ws.eachRow((row) => row.eachCell((c) => cells.push(c.value))));
    expect(cells.filter((v) => v === 560 || v === 333 || v === 56_000 || v === 33_300)).toEqual([]);
    // On disk only the owner's unsent entry keeps its price (stored copies were stripped when the staff login began);
    // the owner's view of the same data shows it, and the owner's next sync brings the stored prices back.
    expect((await redactForViewer('u1', 'owner', await db.records.toArray())).filter(hasPrice).map((r) => r.payload)).toMatchObject([{ orderNo: 'ORD-2', pricePaise: 33_300 }]);
  });

  it('a late answer after logout or after another login is not applied', async () => {
    await as('op', 'staff', true);
    const a = advance('w1', 1_000); await db.records.put(a);
    let release!: () => void; const gate = new Promise<void>((r) => { release = r; });
    let reached!: () => void; const at = new Promise<void>((r) => { reached = r; });
    srv.hold = async (b) => { if (b.records?.length) { reached(); await gate; } };
    const cycle = syncNow(); await at;
    await as('op2', 'staff', true);                      // another login, same token holder change
    release(); await cycle; srv.hold = null;
    expect((await db.records.get(a.id))?.sync, 'the answer to op\'s push is not applied under op2').toBe('pending');
  });
});

describe('R3-03: an unfinished check or price refresh, also offline', () => {
  it('offline restart in the middle of a price refresh: the state shows it, logins are still there, edits of priced entries wait at the write boundary', async () => {
    srv.views.set('op', { seePrices: false }); srv.store(setting({ seePrices: false }));
    srv.store(order('ORD-1', 56_000, { by: 'owner', role: 'owner' }));
    await as('op', 'staff', false); await syncNow();
    srv.views.set('op', { seePrices: true }); srv.store(setting({ seePrices: true }));
    srv.failSince = 0;                                   // the scan from 0 never gets an answer
    await syncNow(); await syncNow();
    expect((await readUnitState('u1'))?.scan).toEqual({ next: 0, reason: 'prices' });
    vi.stubGlobal('navigator', { onLine: false });
    vi.stubGlobal('window', { addEventListener: () => undefined, removeEventListener: () => undefined });
    vi.resetModules();
    const app = await import('./client'); const sess = await import('../app/session'); const repo = await import('../db/repo');
    await app.syncNow();
    expect([app.getSyncState().online, app.getSyncState().recovery, app.getSyncState().resyncing]).toEqual([false, 'prices', true]);
    expect((await sess.listLoginUsers('u1')).map((u) => u.entityId).sort()).toEqual(['op', 'op2', 'owner']);
    await expect(repo.addRecord('order', { ...(order('ORD-1').payload as OrderP), notes: 'x' })).rejects.toBeInstanceOf(repo.WriteBlockedError);
    await expect(repo.addRecord('order', order('ORD-NEW', 1_000).payload)).resolves.toBeTruthy();
    vi.stubGlobal('window', undefined);
  });

  it('history not yet proven complete: payments, locks, corrections, stock issues, deliveries, reservations and edits wait; facts are saved', async () => {
    await as('owner', 'owner');                         // a fresh unit state: history not proven complete yet
    vi.stubGlobal('navigator', { onLine: false });
    await db.records.put({ ...rec('worker', { entityId: 'w1', name: 'R', jobTitle: 'weaver', payType: 'daily', dailyRatePaise: 1, otRatePaise: 0, joinedOn: '2026-01-01', active: true }), sync: 'synced', by: 'owner' });
    const blocked: [Rec['type'], unknown][] = [
      ['wage_payment', { workerId: 'w1', month: '2026-11' }], ['period_lock', { month: '2026-11' }], ['reversal', { targetId: 'x', reason: 'r' }],
      ['stock_out', { itemId: 'i', qty: 1 }], ['stock_adjust', { itemId: 'i', qtyDelta: -1 }], ['delivery', { orderId: 'o', qty: 1 }],
      ['carpet_reserve', { carpetId: 'c', orderId: 'o', qty: 1 }], ['carpet_out', { carpetId: 'c', qty: 1, kind: 'sold', note: 'n' }],
      ['worker', { entityId: 'w1', name: 'R2' }],
    ];
    for (const [type, payload] of blocked) await expect(addRecord(type, payload), type).rejects.toBeInstanceOf(WriteBlockedError);
    for (const [type, payload] of [['attendance', { workerId: 'w1', status: 'present', otHours: 0 }], ['advance', { workerId: 'w1', amountPaise: 1, mode: 'cash' }], ['stock_in', { itemId: 'i', qty: 1 }], ['worker', { entityId: 'w2', name: 'New' }]] as [Rec['type'], unknown][]) {
      await expect(addRecord(type, payload), type).resolves.toBeTruthy();
    }
    vi.stubGlobal('navigator', { onLine: true });
    await syncNow();                                    // the check from 0 reaches the end
    expect((await readUnitState('u1'))?.complete).toBe(true);
    await expect(addRecord('period_lock', { month: '2026-11' })).resolves.toBeTruthy();
  });
});

describe('another unit on the same device', () => {
  it('joining another unit waits while this unit\'s unsent entries carry prices; other unsent entries stay apart', async () => {
    await as('owner', 'owner');
    const priced = order('ORD-P', 1_000, { by: 'owner', role: 'owner' }); await db.records.put(priced);
    await expect(joinUnit('u2', 'k'.repeat(43))).rejects.toBeInstanceOf(JoinBlockedError);
    const unit = (await db.meta.get('bunkar.unit'))!.value as { unitId: string };
    expect(unit.unitId).toBe('u1');
    await syncNow();
    await db.records.put(advance('w1', 5, { by: 'owner', role: 'owner' }));
    await joinUnit('u2', 'k'.repeat(43));
    expect(await readIdentity()).toBeNull();
    expect((await db.records.toArray()).filter((r) => r.unitId === 'u1' && r.sync === 'pending')).toHaveLength(1);
  });
});

describe('registry', () => {
  it('the app reads the same protected-field list the server reads', async () => {
    const shared = (await import('../../../shared/protected-fields.json')).default as { fields: Record<string, string[]> };
    const { PROTECTED_FIELDS } = await import('./protected');
    expect(PROTECTED_FIELDS).toEqual(shared.fields);
    expect(Object.keys(PROTECTED_FIELDS).sort()).toEqual(['carpet', 'order']);
    const c = rec('carpet', { entityId: 'c', costPaise: 1, pricePaise: 2 } as Partial<CarpetP>);
    expect(Object.keys((await redactForViewer('u1', 'staff', [c]))[0].payload as object)).toEqual(['entityId']);
  });
});
