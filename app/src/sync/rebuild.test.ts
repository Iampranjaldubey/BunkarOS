// #24 review round 2: the device side of sync on the real sync client and fake IndexedDB.
// R2-02 another tab's pending entry survives a rebuild; R2-03 a rebuild cut off at any write recovers after a
// restart; R2-04 kept evidence survives late answers; answers from another login, unit or epoch are not applied;
// the cursor never goes back; older storage is moved per unit; another unit's entries stay apart; R2-01 on the device.
// IndexedDB requests are counted at the IDB level, so the interruption tests do not depend on how the code is written.
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { db } from '../db/db';
import type { Rec, AdvanceP, OrderP } from '../db/types';
import { syncNow, getSyncState } from './client';
import { FakeServer, tokenFor } from './testkit';
import { ensureUnitState, listEvidence, readUnitState, LEGACY, evidenceReasons } from './state';
import { advanceBalance } from '../domain/advances';
import { monthOrders } from '../domain/dashboard';
import { joinUnit } from '../app/session';

// The session store uses Web Storage; the tests run in Node.
for (const name of ['sessionStorage', 'localStorage'] as const) {
  if (!(name in globalThis)) {
    const m = new Map<string, string>();
    vi.stubGlobal(name, { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k), clear: () => m.clear() });
  }
}

// ---------------- IndexedDB request hooks ----------------
const ctl = { on: false, any: 0, writes: 0, fireAt: 0, fire: null as null | (() => void), crashAt: 0 };
beforeAll(() => {
  const G = globalThis as unknown as Record<string, { prototype: Record<string, unknown> }>;
  const patch = (cls: string, names: string[], write: boolean) => {
    for (const name of names) {
      const proto = G[cls]?.prototype; const orig = proto?.[name] as ((...a: unknown[]) => unknown) | undefined;
      if (!proto || typeof orig !== 'function') continue;
      proto[name] = function (this: unknown, ...a: unknown[]) {
        if (ctl.on) {
          ctl.any += 1; if (write) ctl.writes += 1;
          if (write && ctl.crashAt && ctl.writes === ctl.crashAt) { ctl.on = false; throw new DOMException('tab closed', 'AbortError'); }
          if (ctl.fire && ctl.any === ctl.fireAt) { const f = ctl.fire; ctl.fire = null; f(); }
        }
        return orig.apply(this, a);
      };
    }
  };
  patch('IDBObjectStore', ['get', 'getAll', 'getAllKeys', 'openCursor', 'openKeyCursor', 'count'], false);
  patch('IDBIndex', ['get', 'getAll', 'getAllKeys', 'openCursor', 'openKeyCursor', 'count'], false);
  patch('IDBObjectStore', ['put', 'add', 'delete', 'clear'], true);
  patch('IDBCursor', ['update', 'delete'], true);
});
const arm = (o: Partial<typeof ctl>) => Object.assign(ctl, { on: true, any: 0, writes: 0, fireAt: 0, fire: null, crashAt: 0 }, o);
const disarm = () => Object.assign(ctl, { on: false, fire: null, crashAt: 0, fireAt: 0 });

// ---------------- data ----------------
let n = 0;
const rec = (type: Rec['type'], payload: unknown, over: Partial<Rec> = {}): Rec => ({ id: `r2-${++n}-${Math.random().toString(36).slice(2, 8)}`, type, unitId: 'u1', payload, by: 'op', role: 'staff', device: 'pc', at: new Date(Date.UTC(2026, 11, 1) + n * 1000).toISOString(), day: '2026-12-01', sync: 'pending', ...over });
const advance = (workerId: string, amountPaise: number, over: Partial<Rec> = {}) => rec('advance', { workerId, amountPaise, mode: 'cash' } satisfies AdvanceP, over);
const order = (pricePaise?: number, over: Partial<Rec> = {}) => rec('order', { entityId: 'o1', buyerId: 'b', orderNo: 'ORD-1', design: 'K', size: '8x10', qty: 1, dueDate: '2026-12-31', receivedOn: '2026-12-01', ...(pricePaise !== undefined ? { pricePaise } : {}) } as OrderP, { by: 'owner', role: 'owner', ...over });
const PRICES: Record<string, string[]> = { order: ['pricePaise'], carpet: ['costPaise', 'pricePaise'] };
const unitRows = async (unitId = 'u1', d = db) => (await d.records.toArray()).filter((r) => r.unitId === unitId);
const noStoredPrice = (rows: Rec[]) => rows.filter((r) => r.sync !== 'pending').every((r) => !PRICES[r.type]?.some((k) => k in (r.payload as object)));
const login = async (userId: string, d = db) => d.meta.put({ key: 'bunkar.auth', value: { token: tokenFor(userId), exp: Date.now() + 3_600_000, userId } });
async function freshApp() {
  vi.resetModules();
  return { db: (await import('../db/db')).db, syncNow: (await import('./client')).syncNow };
}

let srv: FakeServer;
async function reset() {
  disarm();
  await db.records.clear(); await db.meta.clear(); await db.photos.clear();
  await db.meta.put({ key: 'bunkar.unit', value: { unitId: 'u1', unitKey: 'k'.repeat(43), unitName: 'U' } });
  await db.meta.put({ key: 'unitRegistered', value: true });
  await login('op');
  srv = new FakeServer();
  vi.stubGlobal('fetch', srv.fetch);
}
/** A device that pulled everything while prices were shown: an order of ₹560 and five advances; one entry pending. */
async function seeded() {
  srv.store(order(56_000));
  for (let i = 0; i < 5; i++) srv.store(advance(`w${i}`, 10_000 * (i + 1), { by: 'owner', role: 'owner' }));
  await syncNow();
  expect((await unitRows()).map((r) => r.sync)).toEqual(Array(6).fill('synced'));
  const mine = advance('w9', 77_000);
  await db.records.put(mine);
  return mine;
}
/** The state a complete, correct recovery under hidden prices must reach. */
async function expectRecovered(mine: Rec, d = db) {
  const rows = await unitRows('u1', d);
  expect(rows.filter((r) => r.sync === 'synced').length, 'every server record is back').toBe(7);
  expect(noStoredPrice(rows), 'no hidden price is kept').toBe(true);
  expect(rows.find((r) => r.id === mine.id)?.sync, 'the pending entry was kept and sent').toBe('synced');
  expect(srv.rows.filter((x) => x.rec.id === mine.id)).toHaveLength(1);
  expect([0, 1, 2, 3, 4, 9].map((i) => advanceBalance(rows, `w${i}`))).toEqual([10_000, 20_000, 30_000, 40_000, 50_000, 77_000]);
  const st = (await d.meta.get('sync.unit|u1'))?.value as { view: unknown; scan: unknown; complete: boolean; cursor: number };
  expect([st.view, st.scan, st.complete, st.cursor]).toEqual([{ seePrices: false }, null, true, srv.seq]);
}

beforeEach(reset);
afterEach(() => { disarm(); vi.restoreAllMocks(); });

describe('R2-02: another tab writes while this tab rebuilds', () => {
  it('a pending advance written by another tab at any IndexedDB step of the rebuild is kept and sent', async () => {
    const tabB = await freshApp();
    // Dry run: how many IndexedDB requests the downgrade cycle makes.
    await seeded(); srv.views.set('op', { seePrices: false });
    arm({}); await syncNow(); const total = ctl.any; disarm();
    expect(total).toBeGreaterThan(10);
    for (let k = 1; k <= total; k++) {
      await reset();
      await seeded();
      srv.views.set('op', { seePrices: false });
      const other = advance('w8', 88_000);
      let put: Promise<unknown> | null = null;
      arm({ fireAt: k, fire: () => { put = tabB.db.records.put(other); } }); // not awaited: it queues behind this tab
      await syncNow(); disarm();
      await put;
      await syncNow(); await syncNow();
      const rows = await unitRows();
      expect(rows.find((r) => r.id === other.id)?.sync, `the other tab's entry at step ${k} of ${total}`).toBe('synced');
      expect(advanceBalance(rows, 'w8')).toBe(88_000);
      expect(noStoredPrice(rows)).toBe(true);
    }
  });
});

describe('R2-03: the rebuild is cut off and the app restarts', () => {
  it('cut off at every IndexedDB write of the downgrade cycle: after a restart nothing is lost and nothing hidden is kept', async () => {
    const restart = await freshApp();
    let mine = await seeded(); srv.views.set('op', { seePrices: false });
    arm({}); await syncNow(); const writes = ctl.writes; disarm();
    expect(writes).toBeGreaterThan(5);
    for (let k = 1; k <= writes; k++) {
      await reset();
      mine = await seeded();
      srv.views.set('op', { seePrices: false });
      arm({ crashAt: k }); await syncNow(); disarm();  // the tab closes at write k
      await restart.syncNow(); await restart.syncNow();
      await expectRecovered(mine, restart.db);
    }
  });

  it('a downgrade deletes nothing: records stay, prices are stripped in place, the cursor stays, no pull from 0', async () => {
    const mine = await seeded();
    const before = (await readUnitState('u1'))!;
    srv.views.set('op', { seePrices: false });
    srv.calls.length = 0;
    await syncNow();
    await expectRecovered(mine);
    expect(srv.calls.some((c) => c.since === 0), 'nothing pulled again').toBe(false);
    expect((await readUnitState('u1'))!.epoch).toBe(before.epoch + 1);
  });

  /** A device synced under hidden prices, then the owner shows them again (an upgrade). */
  async function upgraded(n = 5) {
    srv.views.set('op', { seePrices: false });
    srv.store(order(56_000));
    for (let i = 0; i < n; i++) srv.store(advance(`w${i % 5}`, 10_000, { by: 'owner', role: 'owner' }));
    await syncNow();
    expect(noStoredPrice(await unitRows())).toBe(true);
    srv.views.set('op', { seePrices: true });
  }
  const orderPrice = async (d = db) => ((await unitRows('u1', d)).find((r) => r.type === 'order')?.payload as OrderP | undefined)?.pricePaise;

  it('an upgrade whose scan from 0 never gets an answer until the restart: records stay, the prices recovery shows, then prices come back', async () => {
    await upgraded();
    let cuts = 0;
    srv.hold = (b) => { if (b.since === 0) { cuts += 1; throw new TypeError('connection lost'); } };
    await syncNow();
    srv.hold = null;
    expect(cuts).toBeGreaterThan(0);
    const mid = (await readUnitState('u1'))!;
    expect([mid.view, mid.scan, mid.complete, mid.cursor]).toEqual([{ seePrices: true }, { next: 0, reason: 'prices' }, true, srv.seq]);
    expect((await unitRows()).filter((r) => r.sync === 'synced').length, 'nothing was deleted').toBe(6);
    expect(getSyncState().recovery).toBe('prices');
    const app = await freshApp(); await app.syncNow();
    expect(await orderPrice(app.db)).toBe(56_000);
    const st = (await app.db.meta.get('sync.unit|u1'))!.value as { scan: unknown; complete: boolean };
    expect([st.scan, st.complete]).toEqual([null, true]);
  });

  it('an upgrade ends its scan in the same cycle when nothing is cut off', async () => {
    await upgraded();
    await syncNow();
    expect((await readUnitState('u1'))?.scan).toBeNull();
    expect(await orderPrice()).toBe(56_000);
    expect(getSyncState().recovery).toBeNull();
  });

  // #42: 1,201 records on fake IndexedDB take 3.2–5.0 s on CI runners (CPU-bound), at the 5 s default. Its own limit only.
  it('cut off between pages of the scan from 0: the scan stays at its page, a restart continues from there', { timeout: 15_000 }, async () => {
    await upgraded(1200);
    srv.failSince = 500;                                    // page 2 of the scan fails until the restart
    await syncNow();
    const mid = (await readUnitState('u1'))!;
    expect([mid.cursor, mid.scan, mid.view]).toEqual([srv.seq, { next: 500, reason: 'prices' }, { seePrices: true }]);
    expect(getSyncState().recovery).toBe('prices');
    expect((await unitRows()).length, 'every record is still here').toBe(1201);
    srv.failSince = -1;
    const app = await freshApp();
    await app.syncNow();
    const st = (await app.db.meta.get('sync.unit|u1'))!.value as { cursor: number; scan: unknown };
    expect([st.cursor, st.scan]).toEqual([srv.seq, null]);
    const rows = await unitRows('u1', app.db);
    expect(rows.length).toBe(1201);
    expect(await orderPrice(app.db)).toBe(56_000);
    expect(srv.calls.filter((c) => c.pushed.length === 0 && c.since < srv.seq).map((c) => c.since).slice(-2)).toEqual([500, 1000]);
  });
});

describe('R2-04: kept evidence and late answers', () => {
  it('a late answer, more pulls and a restart never replace the kept ₹900 attempt; a different attempt adds its own row', async () => {
    const x = advance('w1', 70_000); srv.store(x);
    await db.records.put({ ...x, payload: { ...(x.payload as AdvanceP), amountPaise: 90_000 } });
    const tabB = await freshApp();
    let second!: () => void; const secondArrived = new Promise<void>((r) => { second = r; });
    let release!: () => void; const gate = new Promise<void>((r) => { release = r; });
    let pushes = 0;
    srv.hold = async (body) => {
      if (!body.records?.length) return;
      const nth = ++pushes;
      if (nth === 1) await secondArrived;
      if (nth === 2) { second(); await gate; }
    };
    const tabs = [syncNow(), tabB.syncNow()];
    await Promise.race(tabs);
    const amounts = async () => (await listEvidence('u1')).map((e) => (e.attempt.payload as AdvanceP).amountPaise);
    expect(await amounts()).toEqual([90_000]);
    release(); await Promise.all(tabs); srv.hold = null;
    await syncNow(); await syncNow();
    const app = await freshApp(); await app.syncNow();
    expect(await amounts(), 'still the ₹900 attempt, once').toEqual([90_000]);
    const local = (await db.records.get(x.id))!;
    expect([local.sync, (local.payload as AdvanceP).amountPaise]).toEqual(['synced', 70_000]);
    expect(advanceBalance(await unitRows(), 'w1')).toBe(70_000);
    // Another, different attempt under the same id: kept as a second row, the first stays.
    await db.records.put({ ...x, payload: { ...(x.payload as AdvanceP), amountPaise: 95_000 }, sync: 'pending' });
    await syncNow();
    expect((await amounts()).sort()).toEqual([90_000, 95_000]);
    expect(advanceBalance(await unitRows(), 'w1')).toBe(70_000);
  });
});

describe('answers are applied only in the context they were asked in', () => {
  /** Hold the answer to this device's push until `then` has run. */
  async function lateAnswer(then: () => Promise<void>) {
    const x = advance('w1', 40_000);
    await db.records.put(x);
    let release!: () => void; const gate = new Promise<void>((r) => { release = r; });
    let reached!: () => void; const atServer = new Promise<void>((r) => { reached = r; });
    srv.hold = async (body) => { if (body.records?.length) { reached(); await gate; } };
    const cycle = syncNow();
    await atServer;
    try { await then(); } finally { release(); await cycle; srv.hold = null; }
    return x;
  }
  it('after logout: nothing is applied, the entry stays pending, the cursor stays', async () => {
    srv.store(advance('w2', 1, { by: 'owner', role: 'owner' }));
    const x = await lateAnswer(async () => { await db.meta.delete('bunkar.auth'); });
    expect((await db.records.get(x.id))?.sync).toBe('pending');
    expect((await unitRows()).filter((r) => r.sync === 'synced')).toEqual([]);
    expect((await readUnitState('u1'))?.cursor).toBe(0);
    await login('op'); await syncNow();
    expect((await db.records.get(x.id))?.sync, 'sent again later and accepted').toBe('synced');
    expect(srv.rows.filter((r) => r.rec.id === x.id)).toHaveLength(1);
  });
  it('after another user logged in: the earlier user\'s answer (their view) is not applied', async () => {
    srv.store(order(56_000));
    srv.views.set('op', { seePrices: true }); srv.views.set('op2', { seePrices: false });
    await lateAnswer(async () => { await login('op2'); });
    expect((await unitRows()).filter((r) => r.type === 'order')).toEqual([]);
    await syncNow();
    expect(noStoredPrice(await unitRows()), 'op2 never gets op\'s prices').toBe(true);
  });
  it('after the device joined another unit: nothing of unit 1 is applied or shown for unit 2', async () => {
    const x = await lateAnswer(async () => { await joinUnit('u2', 'k'.repeat(43)); await login('op'); });
    expect((await db.records.get(x.id))?.sync).toBe('pending');
    expect(await readUnitState('u2')).toBeUndefined();
    await syncNow();
    expect(srv.calls.at(-1)!.pushed, 'unit 1 entries are not sent with unit 2').toEqual([]);
    expect(getSyncState().pending).toBe(0);
  });
  it('after another tab rebuilt for hidden prices: an older answer with prices is not applied', async () => {
    await seeded();
    const tabB = await freshApp();
    let release!: () => void; const gate = new Promise<void>((r) => { release = r; });
    let reached!: () => void; const atServer = new Promise<void>((r) => { reached = r; });
    srv.hold = async (body) => { if (body.records?.length) { reached(); await gate; } };
    const cycle = syncNow();                              // asked while prices were shown
    await atServer;
    srv.hold = null; srv.views.set('op', { seePrices: false });
    const epoch = (await readUnitState('u1'))!.epoch;
    await tabB.syncNow();                                 // the other tab applies hidden prices
    expect((await readUnitState('u1'))?.epoch).toBe(epoch + 1);
    release(); await cycle;                               // the held answer was made under the old view, with prices
    expect(noStoredPrice(await unitRows()), 'no price came back from the late answer').toBe(true);
    expect((await unitRows()).filter((r) => r.sync === 'synced').length, '6 server records + the pending advance the other tab sent').toBe(7);
  });
});

describe('cursor', () => {
  it('two tabs pull at once; a late answer for an earlier page never moves the cursor back', async () => {
    for (let i = 0; i < 1100; i++) srv.store(advance('w0', 1, { by: 'owner', role: 'owner' }));
    const tabB = await freshApp();
    let release!: () => void; const gate = new Promise<void>((r) => { release = r; });
    let held = false;
    srv.hold = async (body) => { if (!held && body.since === 0 && !body.records?.length) { held = true; await gate; } };
    const a = syncNow();                                  // this tab's first pull page is held
    await vi.waitFor(() => expect(held).toBe(true));
    await tabB.syncNow();                                 // the other tab pulls everything
    expect((await readUnitState('u1'))?.cursor).toBe(srv.seq);
    release(); await a;
    expect((await readUnitState('u1'))?.cursor, 'never back').toBe(srv.seq);
    expect((await unitRows()).length).toBe(1100);
  });
});

describe('older storage and other units', () => {
  it('the older single cursor and view move to the unit when no other unit\'s data is here; the old keys are removed', async () => {
    srv.store(order(56_000));
    await db.records.put({ ...srv.rows[0].rec, payload: { ...(srv.rows[0].rec.payload as object) } });
    await db.meta.put({ key: LEGACY.cursor, value: 1 }); await db.meta.put({ key: LEGACY.view, value: { seePrices: true } });
    const st = await ensureUnitState('u1');
    // The cursor is kept, but it does not prove history complete: a scan from 0 must reach the end first.
    expect([st.cursor, st.view, st.epoch, st.complete, st.scan]).toEqual([1, { seePrices: true }, 0, false, { next: 0, reason: 'verify' }]);
    expect(await db.meta.get(LEGACY.cursor), 'the older cursor key is consumed').toBeUndefined();
    expect((await db.meta.get(LEGACY.view))?.value, 'the older view key stays equal to the view, for a client rollback').toEqual({ seePrices: true });
    expect(await ensureUnitState('u1')).toEqual(st);    // idempotent
    srv.calls.length = 0; await syncNow();
    expect(srv.calls.some((c) => c.since === 0), 'the check from 0').toBe(true);
    expect([(await readUnitState('u1'))?.complete, (await readUnitState('u1'))?.scan]).toEqual([true, null]);
    srv.calls.length = 0; await syncNow();
    expect(srv.calls.every((c) => c.since >= 1), 'once complete, no more checks').toBe(true);
  });
  it('with another unit\'s records here the older cursor is not trusted: unit 1 starts from 0 and rebuilds; the other unit\'s data is untouched', async () => {
    const theirs = { ...advance('wx', 5, { unitId: 'u0' }), sync: 'synced' as const, serverSeq: 999 };
    const theirsPending = advance('wx', 6, { unitId: 'u0' });
    await db.records.bulkPut([theirs, theirsPending]);
    srv.store(order(56_000));
    await db.records.put({ ...srv.rows[0].rec });
    await db.meta.put({ key: LEGACY.cursor, value: 999 }); await db.meta.put({ key: LEGACY.view, value: { seePrices: true } });
    await syncNow();
    const st = (await readUnitState('u1'))!;
    expect([st.cursor, st.view]).toEqual([srv.seq, { seePrices: true }]);
    expect(srv.calls.some((c) => c.since === 0)).toBe(true);
    expect(await db.records.get(theirs.id)).toEqual(theirs);
    expect((await db.records.get(theirsPending.id))?.sync).toBe('pending');
  });
  it('moving older storage is all or nothing: cut off, nothing moved; run again, moved once', async () => {
    await db.meta.put({ key: LEGACY.cursor, value: 3 });
    await db.meta.put({ key: `${LEGACY.conflictPrefix}abc12345`, value: { reason: 'duplicate_id', same: false, at: 'x', attempt: advance('w1', 90_000, { id: 'abc12345' }) } });
    arm({ crashAt: 1 });
    await expect(ensureUnitState('u1')).rejects.toBeTruthy();
    disarm();
    expect(await readUnitState('u1')).toBeUndefined();
    expect((await db.meta.get(LEGACY.cursor))?.value).toBe(3);
    expect(await listEvidence('u1')).toEqual([]);
    await ensureUnitState('u1'); await ensureUnitState('u1');
    expect((await readUnitState('u1'))?.cursor).toBe(3);
    expect((await listEvidence('u1')).map((e) => (e.attempt.payload as AdvanceP).amountPaise)).toEqual([90_000]);
    expect(await db.meta.get(`${LEGACY.conflictPrefix}abc12345`)).toBeUndefined();
  });
  it('joining another unit with unsent entries: they stay pending and apart, unit 2 gets its own cursor, back on unit 1 they are sent', async () => {
    const early = srv.store(advance('wq', 3, { unitId: 'u2', by: 'op2' }));  // unit 2's record, older than unit 1's
    for (let i = 0; i < 3; i++) srv.store(advance('w0', 1, { by: 'owner', role: 'owner' }));
    await syncNow();
    const mine = advance('w1', 12_000);
    await db.records.put(mine);                                             // unsent, unit 1
    await joinUnit('u2', 'k'.repeat(43));
    expect(await db.meta.get('bunkar.auth'), 'unit 1 login dropped').toBeUndefined();
    await login('op2');
    await syncNow();
    expect(srv.calls.at(-1)!.pushed).toEqual([]);
    const u2 = await unitRows('u2');
    expect(u2.map((r) => r.id), 'the older unit-2 record is received').toEqual([early.id]);
    expect(getSyncState().pending).toBe(0);
    expect((await db.records.get(mine.id))?.sync, 'kept, unsent').toBe('pending');
    await joinUnit('u1', 'k'.repeat(43)); await login('op');
    await syncNow();
    expect((await db.records.get(mine.id))?.sync).toBe('synced');
    expect(advanceBalance(await unitRows('u1'), 'w1')).toBe(12_000);
    expect((await unitRows('u1')).some((r) => r.id === early.id)).toBe(false);
  });
});

describe('privacy of kept evidence', () => {
  it('evidence with the owner\'s prices is stripped when a login with hidden prices syncs, and only its author and the owner see it', async () => {
    await login('owner');
    const o = order(56_000); srv.store(o);
    await db.records.put({ ...o, payload: { ...(o.payload as OrderP), pricePaise: 99_000 } });
    await syncNow();
    expect((await listEvidence('u1')).map((e) => (e.attempt.payload as OrderP).pricePaise)).toEqual([99_000]);
    await login('op'); srv.views.set('op', { seePrices: false });
    await syncNow();
    const ev = await listEvidence('u1');
    expect(JSON.stringify(ev)).not.toMatch(/pricePaise|costPaise/);
    expect(JSON.stringify(await db.meta.toArray())).not.toMatch(/99000|56000/);
    expect(noStoredPrice(await unitRows())).toBe(true);
    expect([...evidenceReasons(ev, 'op', 'staff').keys()]).toEqual([]);
    expect([...evidenceReasons(ev, 'owner', 'owner').keys()]).toEqual([o.id]);
  });
});

describe('R2-01 on the device', () => {
  it('an owner order sent again without its price: the device keeps the server\'s ₹560, counted in the order totals, and keeps the attempt', async () => {
    await login('owner');
    const o = order(56_000); srv.store(o);
    await syncNow();
    const { pricePaise: _p, ...rest } = o.payload as OrderP;
    await db.records.put({ ...o, payload: rest, sync: 'pending' });
    await syncNow();
    const local = (await db.records.get(o.id))!;
    expect([local.sync, (local.payload as OrderP).pricePaise]).toEqual(['synced', 56_000]);
    expect(monthOrders(await unitRows(), '2026-12', '2026-12-10').find((r) => r.orderNo === 'ORD-1')?.amountPendingPaise).toBe(56_000);
    expect((await listEvidence('u1')).map((e) => [e.reason, (e.attempt.payload as OrderP).pricePaise])).toEqual([['duplicate_id', undefined]]);
    expect(srv.rows.filter((r) => r.rec.id === o.id)).toHaveLength(1);
  });
  it('with a server before #24 (no `known`) the device still works: the entry is marked synced as before', async () => {
    srv.old = true;
    const x = advance('w1', 40_000); await db.records.put(x);
    await syncNow(); await syncNow();
    expect((await db.records.get(x.id))?.sync).toBe('synced');
    expect(advanceBalance(await unitRows(), 'w1')).toBe(40_000);
  });
});
