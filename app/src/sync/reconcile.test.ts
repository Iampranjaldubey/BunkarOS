// #24 review rounds 1 and 2 (S1-01, S1-02, S1-03): the server's copy of a record is the one the device counts, also
// when this device holds a refused or different copy under the same id; the attempt is kept apart as evidence;
// nothing hidden is kept. Real sync client + fake IndexedDB; the shared fake server (testkit) answers like the server.
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { db } from '../db/db';
import type { Rec, AdvanceP, CarpetP } from '../db/types';
import { syncNow } from './client';
import { FakeServer, tokenFor } from './testkit';
import { listEvidence, readUnitState, LEGACY } from './state';
import { advanceBalance } from '../domain/advances';
import { latestEntities } from '../domain/records';

const PRICES: Record<string, string[]> = { order: ['pricePaise'], carpet: ['costPaise', 'pricePaise'] };
let n = 0;
const rec = (type: Rec['type'], payload: unknown, over: Partial<Rec> = {}): Rec => ({ id: `id-${++n}-${Math.random().toString(36).slice(2, 8)}`, type, unitId: 'u1', payload, by: 'op', role: 'staff', device: 'pc', at: new Date(Date.UTC(2026, 11, 1) + n * 1000).toISOString(), day: '2026-12-01', sync: 'pending', ...over });
const advance = (workerId: string, amountPaise: number, over: Partial<Rec> = {}) => rec('advance', { workerId, amountPaise, mode: 'cash' } satisfies AdvanceP, over);
const carpet = (over: Partial<CarpetP> = {}): CarpetP => ({ entityId: 'c1', design: 'Kashan', lengthMilli: 8000, widthMilli: 10000, sizeUnit: 'ft', mode: 'quantity', photoIds: [], active: true, ...over });
const all = async () => (await db.records.toArray()).filter((r) => r.unitId === 'u1');
const evidence = async (id: string) => (await listEvidence('u1')).filter((e) => e.recordId === id);
const noPrice = (rows: Rec[]) => rows.filter((r) => r.sync !== 'pending').every((r) => !PRICES[r.type]?.some((k) => k in (r.payload as object)));
const cursor = async () => (await readUnitState('u1'))?.cursor;

/** A second copy of the app on the same IndexedDB: a restart, or another tab. */
async function freshApp() {
  vi.resetModules();
  return { db: (await import('../db/db')).db, syncNow: (await import('./client')).syncNow };
}

let srv: FakeServer;
beforeEach(async () => {
  await db.records.clear(); await db.meta.clear(); await db.photos.clear();
  await db.meta.put({ key: 'bunkar.unit', value: { unitId: 'u1', unitKey: 'k'.repeat(43), unitName: 'U' } });
  await db.meta.put({ key: 'unitRegistered', value: true });
  await db.meta.put({ key: 'bunkar.auth', value: { token: tokenFor('op'), exp: Date.now() + 3_600_000, userId: 'op' } });
  srv = new FakeServer();
  vi.stubGlobal('fetch', srv.fetch);
});

describe('the server copy under a stored id is the one that counts (S1-02)', () => {
  it('D: a different copy with other money gives way to the server copy in the push answer; the attempt is kept apart', async () => {
    const x = advance('w1', 70_000); srv.store(x);
    await db.records.put({ ...x, payload: { ...(x.payload as AdvanceP), amountPaise: 90_000 } });
    await syncNow();
    const local = (await db.records.get(x.id))!;
    expect([local.sync, (local.payload as AdvanceP).amountPaise, local.rejectReason]).toEqual(['synced', 70_000, undefined]);
    expect(advanceBalance(await all(), 'w1')).toBe(70_000);
    expect((await evidence(x.id)).map((e) => [e.reason, e.author, (e.attempt.payload as AdvanceP).amountPaise])).toEqual([['duplicate_id', 'op', 90_000]]);
    expect((await all()).filter((r) => r.id === x.id)).toHaveLength(1);
  });

  it('E: a copy refused earlier, whose server copy is already behind the cursor, is found and used; the cursor stays', async () => {
    const x = advance('w1', 70_000); srv.store(x); srv.store(advance('w2', 1)); srv.store(advance('w2', 2));
    await db.records.put({ ...x, payload: { ...(x.payload as AdvanceP), amountPaise: 90_000 }, sync: 'rejected', rejectReason: 'duplicate_id' });
    await db.meta.put({ key: LEGACY.cursor, value: srv.seq });   // left by an older version of the app
    expect(advanceBalance(await all(), 'w1')).toBe(0);           // the state a phone is left in before #24
    await syncNow();
    expect((await db.records.get(x.id))?.sync).toBe('synced');
    expect(advanceBalance(await all(), 'w1')).toBe(70_000);
    expect(await cursor()).toBe(srv.seq);
    expect((await evidence(x.id)).map((e) => e.reason)).toEqual(['duplicate_id']);
  });

  it('F: the server copy is outside the answer: in the push answer\'s `known`, or several pages back', async () => {
    for (let i = 0; i < 700; i++) srv.store(advance('w9', 1));
    const x = advance('w1', 70_000); srv.store(x);
    for (let i = 0; i < 500; i++) srv.store(advance('w9', 1));
    // (1) a pending different copy, cursor 0: `known` brings the server copy whatever page it is on.
    await db.records.put({ ...x, payload: { ...(x.payload as AdvanceP), amountPaise: 90_000 } });
    await syncNow();
    expect([(await db.records.get(x.id))?.sync, advanceBalance(await all(), 'w1')]).toEqual(['synced', 70_000]);
    // (2) a refused copy and a cursor at the end: x is found on page 2 of 3 of a search from the start.
    await db.records.put({ ...x, payload: { ...(x.payload as AdvanceP), amountPaise: 90_000 }, sync: 'rejected', rejectReason: 'duplicate_id' });
    srv.calls.length = 0;
    await syncNow();
    expect([(await db.records.get(x.id))?.sync, advanceBalance(await all(), 'w1')]).toEqual(['synced', 70_000]);
    expect(srv.calls.filter((c) => c.pushed.length === 0).map((c) => c.since)).toEqual([srv.seq, srv.seq, 0, 500]); // push (nothing pending), drain, then the search stops once found
    expect(await cursor()).toBe(srv.seq);
  });

  it('G: a search cut off part-way is repeated after a restart; an id the server does not hold stays refused and is searched once', async () => {
    for (let i = 0; i < 600; i++) srv.store(advance('w9', 1));
    const x = advance('w1', 70_000); srv.store(x);
    const gone = advance('w1', 5_000);
    await db.records.bulkPut([{ ...x, sync: 'rejected', rejectReason: 'duplicate_id' }, { ...gone, sync: 'rejected', rejectReason: 'duplicate_id' }]);
    await db.meta.put({ key: LEGACY.cursor, value: srv.seq });
    srv.failSince = 500;                               // page 2 of the search fails
    await syncNow();
    expect((await db.records.get(x.id))?.sync).toBe('rejected');
    expect((await db.records.get(gone.id))?.reconcileCheckedAt).toBeUndefined(); // not decided on half a search
    srv.failSince = -1;
    const app = await freshApp();                      // the app is closed and opened again
    await app.syncNow();
    expect((await app.db.records.get(x.id))?.sync).toBe('synced');
    expect(advanceBalance((await app.db.records.toArray()).filter((r) => r.unitId === 'u1'), 'w1')).toBe(70_000);
    const g = await app.db.records.get(gone.id);
    expect([g?.sync, typeof g?.reconcileCheckedAt]).toEqual(['rejected', 'string']);
    srv.calls.length = 0;
    await app.syncNow();
    expect(srv.calls.some((c) => c.since === 0)).toBe(false); // searched once, not every cycle
    expect(await evidence(x.id), 'the refused copy was the same as the server\'s: nothing disputed is kept').toEqual([]);
  });

  it('a business refusal is never turned into a stored record and starts no search', async () => {
    const y = advance('w1', 10_000);
    await db.records.put({ ...y, sync: 'rejected', rejectReason: 'period_locked' });
    srv.store(advance('w2', 1));
    // A unit whose history is already proven complete (no check from 0 is due), so a pull from 0 could only be a search.
    await db.meta.put({ key: 'sync.unit|u1', value: { v: 2, unitId: 'u1', cursor: srv.seq, view: { seePrices: true }, epoch: 0, complete: true, scan: null } });
    await syncNow();
    expect((await db.records.get(y.id))?.sync).toBe('rejected');
    expect(srv.calls.some((c) => c.since === 0 && c.pushed.length === 0)).toBe(false);
    expect(advanceBalance(await all(), 'w1')).toBe(0);
  });

  it('a new refusal with no stored copy on the server is kept as refused, with its reason', async () => {
    srv.refuse = (r) => (r.type === 'advance' ? 'period_locked' : undefined);
    const y = advance('w1', 10_000); await db.records.put(y);
    await syncNow();
    const local = await db.records.get(y.id);
    expect([local?.sync, local?.rejectReason]).toEqual(['rejected', 'period_locked']);
    expect(advanceBalance(await all(), 'w1')).toBe(0);
  });
});

describe('permissions change while an answer is lost (S1-01 on the device)', () => {
  it('A: prices hidden → edit stored, answer lost → prices shown → retry: one record, the device ends with the shown prices, also after a restart', async () => {
    srv.store(rec('carpet', carpet({ costPaise: 3_000_000, pricePaise: 4_500_000 }), { by: 'owner', role: 'owner' }));
    srv.views.set('op', { seePrices: false });
    await syncNow();
    const edit = rec('carpet', carpet({ notes: 'operator edit' }));
    await db.records.put(edit);
    srv.lose = 1;
    await syncNow();                                   // stored on the server, the answer never arrives
    expect((await db.records.get(edit.id))?.sync).toBe('pending');
    srv.views.set('op', { seePrices: true });          // the owner shows prices
    await syncNow(); await syncNow();
    expect(srv.rows.filter((r) => r.rec.id === edit.id)).toHaveLength(1);
    const latest = latestEntities<CarpetP>(await all(), 'carpet')[0];
    expect([latest.notes, latest.pricePaise]).toEqual(['operator edit', 4_500_000]);
    expect(await evidence(edit.id)).toEqual([]);
    const app = await freshApp();
    await app.syncNow();
    const rows = (await app.db.records.toArray()).filter((r) => r.unitId === 'u1');
    expect(latestEntities<CarpetP>(rows, 'carpet')[0].pricePaise).toBe(4_500_000);
    expect(rows.filter((r) => r.sync !== 'synced')).toEqual([]);
  });

  it('B: prices shown → edit with a price stored, answer lost → prices hidden → retry: accepted, the device keeps no price', async () => {
    srv.store(rec('carpet', carpet({ costPaise: 3_000_000, pricePaise: 4_500_000 }), { by: 'owner', role: 'owner' }));
    await syncNow();
    const edit = rec('carpet', carpet({ costPaise: 3_000_000, pricePaise: 5_100_000, notes: 'new price' }));
    await db.records.put(edit);
    srv.lose = 1;
    await syncNow();
    srv.views.set('op', { seePrices: false });         // the owner hides prices
    await syncNow(); await syncNow();
    const rows = await all();
    expect(rows.find((r) => r.id === edit.id)?.sync).toBe('synced');
    expect(latestEntities<CarpetP>(rows, 'carpet')[0].notes).toBe('new price');
    expect(noPrice(rows)).toBe(true);
    expect(await listEvidence('u1')).toEqual([]);
  });
});

describe('the device keeps only what this login may see (S1-03)', () => {
  it('I: a refused copy with a typed price, prices hidden: the server copy has none, the kept attempt has none; entries stay with their worker', async () => {
    srv.views.set('op', { seePrices: false });
    const c = rec('carpet', carpet({ notes: 'edit' })); srv.store({ ...c, payload: { ...(c.payload as CarpetP), pricePaise: 4_500_000 } });
    const a = advance('wA', 30_000); srv.store(a);
    await db.meta.put({ key: LEGACY.view, value: { seePrices: false } });
    await db.records.bulkPut([
      { ...c, payload: { ...(c.payload as CarpetP), pricePaise: 999 }, sync: 'rejected', rejectReason: 'duplicate_id' },
      { ...a, payload: { ...(a.payload as AdvanceP), workerId: 'wB' }, sync: 'rejected', rejectReason: 'duplicate_id' },
    ]);
    await db.meta.put({ key: LEGACY.cursor, value: srv.seq });
    await syncNow();
    const rows = await all();
    expect(noPrice(rows)).toBe(true);
    expect(JSON.stringify(await db.meta.toArray())).not.toMatch(/pricePaise|costPaise/);
    expect([advanceBalance(rows, 'wA'), advanceBalance(rows, 'wB')]).toEqual([30_000, 0]);
    expect((await evidence(a.id)).map((e) => (e.attempt.payload as AdvanceP).workerId)).toEqual(['wB']);
  });

  it('a view change keeps an entry refused only for lack of permission: whole, unsent, held (R3-01); stored copies lose prices', async () => {
    const r = rec('carpet', carpet({ pricePaise: 10 }), { sync: 'rejected', rejectReason: 'forbidden_price' });
    await db.records.bulkPut([r, rec('order', { entityId: 'o', orderNo: 'ORD-1', qty: 1, pricePaise: 5 }, { sync: 'synced', by: 'owner' })]);
    await db.meta.put({ key: LEGACY.view, value: { seePrices: true } });
    await db.meta.put({ key: 'bunkar.identity', value: { unitId: 'u1', userId: 'op', role: 'staff', gen: 1 } });
    srv.views.set('op', { seePrices: false });
    await syncNow(); await syncNow();
    const kept = (await db.records.get(r.id))!;
    expect([kept.sync, kept.held, kept.rejectReason, (kept.payload as CarpetP).pricePaise]).toEqual(['pending', 'forbidden_price', undefined, 10]);
    expect(srv.rows.some((x) => x.rec.id === r.id), 'not sent while prices are hidden').toBe(false);
    expect(noPrice(await all())).toBe(true);
  });
});

describe('two tabs of the app on one PC (J)', () => {
  it('both push the same pending entry; the server before #24 refused the second as duplicate_id: no permanent refusal, one entry, counted once', async () => {
    srv.old = true;
    srv.refuse = () => undefined;
    const x = advance('w1', 40_000);
    await db.records.put(x);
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
    // The server before #24 answered the second push of a stored id `duplicate_id`: emulate that answer.
    const orig = srv.fetch.getMockImplementation()!;
    srv.fetch.mockImplementation(async (u: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { records?: Rec[] };
      const res = await orig(u, init);
      if (body.records?.length && pushes === 2) {
        const j = await res.json() as { accepted: string[]; rejected: { id: string; reason: string }[] };
        return new Response(JSON.stringify({ ...j, accepted: [], rejected: j.accepted.map((id) => ({ id, reason: 'duplicate_id' })) }), { status: 200 });
      }
      return res;
    });
    const tabs = [syncNow(), tabB.syncNow()];
    await Promise.race(tabs);
    release();
    await Promise.all(tabs);
    expect(pushes).toBe(2);
    await syncNow();
    const rows = await all();
    expect(rows.filter((r) => r.id === x.id).map((r) => r.sync)).toEqual(['synced']);
    expect(srv.rows.filter((r) => r.rec.id === x.id)).toHaveLength(1);
    expect(advanceBalance(rows, 'w1')).toBe(40_000);
  });

  it('with the corrected server both tabs are answered accepted', async () => {
    const x = advance('w1', 40_000);
    await db.records.put(x);
    const tabB = await freshApp();
    await Promise.all([syncNow(), tabB.syncNow()]);
    expect((await db.records.get(x.id))?.sync).toBe('synced');
    expect(advanceBalance(await all(), 'w1')).toBe(40_000);
    expect(await listEvidence('u1')).toEqual([]);
  });
});
