// #24 review round 3: the Dexie version 2 upgrade on a database written by the app before #24. It moves the older
// single sync keys into the unit's state, turns permission refusals into held entries, keeps every record, and can be
// cut off at any write (the browser rolls the whole upgrade back). An older build can still open the upgraded
// database (a client rollback), and what it leaves behind is checked again when the new build returns.
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import Dexie from 'dexie';
import type { Rec } from '../db/types';

const STORES = { records: '&id, type, unitId, sync, day, at', photos: '&id, sync', meta: '&key' };
const NAME = 'bunkar-mvp';
const r = (id: string, over: Partial<Rec>): Rec => ({ id, type: 'advance', unitId: 'u1', payload: { workerId: 'w', amountPaise: 100, mode: 'cash' }, by: 'op', role: 'staff', device: 'd', at: `2026-12-01T00:00:0${id.length % 10}Z`, day: '2026-12-01', sync: 'synced', ...over });
const SEED: Rec[] = [
  r('synced-1', { serverSeq: 3 }),
  r('order-1', { type: 'order', payload: { entityId: 'o1', orderNo: 'O1', qty: 1 }, serverSeq: 5 }),
  r('pending-1', { sync: 'pending' }),
  r('held-old', { type: 'order', payload: { entityId: 'o9', orderNo: 'O9', qty: 1, pricePaise: 90_000 }, sync: 'rejected', rejectReason: 'forbidden_price' }),
  r('locked-1', { sync: 'rejected', rejectReason: 'period_locked' }),
];
/** A database exactly as the app before #24 left it (version 1, single cursor and view keys, a round-1 conflict copy). */
async function seedV1() {
  await Dexie.delete(NAME);
  const old = new Dexie(NAME); old.version(1).stores(STORES); await old.open();
  await old.table('records').bulkPut(SEED);
  await old.table('meta').bulkPut([
    { key: 'bunkar.unit', value: { unitId: 'u1', unitKey: 'k'.repeat(43), unitName: 'U' } },
    { key: 'cursor', value: 5 }, { key: 'sync.view', value: { seePrices: false } },
    { key: 'sync.conflict.c1', value: { reason: 'duplicate_id', same: false, at: 't', attempt: r('c1', { payload: { workerId: 'w', amountPaise: 900, mode: 'cash' } }) } },
  ]);
  old.close();
}
async function rawVersion(): Promise<number> {
  return new Promise((res) => { const q = indexedDB.open(NAME); q.onsuccess = () => { const v = q.result.version; q.result.close(); res(v); }; });
}
async function snapshot() {
  const d = new Dexie(NAME); d.version(1).stores(STORES); await d.open();
  const out = { records: await d.table('records').toArray(), meta: await d.table('meta').toArray() };
  d.close();
  return out;
}
async function newApp() {
  vi.resetModules();
  const { db } = await import('../db/db');
  return db;
}

// Count IndexedDB write requests; throw at write `crashAt` (the tab closes there).
const ctl = { on: false, writes: 0, crashAt: 0 };
beforeAll(() => {
  const G = globalThis as unknown as Record<string, { prototype: Record<string, unknown> }>;
  for (const [cls, names] of [['IDBObjectStore', ['put', 'add', 'delete', 'clear']], ['IDBCursor', ['update', 'delete']]] as const) {
    for (const name of names) {
      const proto = G[cls].prototype; const orig = proto[name] as (...a: unknown[]) => unknown;
      proto[name] = function (this: unknown, ...a: unknown[]) {
        if (ctl.on) { ctl.writes += 1; if (ctl.crashAt && ctl.writes === ctl.crashAt) throw new DOMException('tab closed', 'AbortError'); }
        return orig.apply(this, a);
      };
    }
  }
});
beforeEach(async () => { ctl.on = false; ctl.writes = 0; ctl.crashAt = 0; await seedV1(); });

describe('Dexie version 2', () => {
  it('upgrades once: per-unit state from the older keys, history to be checked, refusals for permission held, nothing lost', async () => {
    const db = await newApp();
    await db.open();
    expect(db.verno).toBe(2);
    const st = (await db.meta.get('sync.unit|u1'))?.value;
    expect(st).toEqual({ v: 2, unitId: 'u1', cursor: 5, view: { seePrices: false }, epoch: 0, complete: false, scan: { next: 0, reason: 'verify' } });
    expect(await db.meta.get('cursor'), 'the older cursor key is consumed').toBeUndefined();
    expect((await db.meta.get('sync.view'))?.value, 'the older view key stays, for an older build').toEqual({ seePrices: false });
    const recs = await db.records.toArray();
    expect(recs.map((x) => x.id).sort()).toEqual(SEED.map((x) => x.id).sort());
    const held = recs.find((x) => x.id === 'held-old')!;
    expect([held.sync, held.held, held.rejectReason, (held.payload as { pricePaise: number }).pricePaise]).toEqual(['pending', 'forbidden_price', undefined, 90_000]);
    expect(recs.find((x) => x.id === 'locked-1')?.sync, 'a business refusal stays refused').toBe('rejected');
    const ev = (await db.meta.toArray()).filter((m) => m.key.startsWith('sync.evidence|'));
    expect(ev.map((m) => (m.value as { attempt: { payload: { amountPaise: number } } }).attempt.payload.amountPaise)).toEqual([900]);
    expect(await db.meta.get('sync.conflict.c1')).toBeUndefined();
    db.close();
    const again = await newApp(); await again.open();
    expect((await again.meta.get('sync.unit|u1'))?.value, 'opening again changes nothing').toEqual(st);
    again.close();
  });

  it('cut off at every write of the upgrade: version 1 and every key stay as they were; the next start upgrades', async () => {
    const before = await snapshot();
    ctl.on = true; { const db = await newApp(); await db.open(); db.close(); } const writes = ctl.writes; ctl.on = false;
    expect(writes).toBeGreaterThan(3);
    for (let k = 1; k <= writes; k++) {
      await seedV1();
      ctl.on = true; ctl.writes = 0; ctl.crashAt = k;
      const db = await newApp();
      await expect(db.open(), `write ${k} of ${writes}`).rejects.toBeTruthy();
      ctl.on = false; ctl.crashAt = 0; db.close();
      expect(await rawVersion(), 'still Dexie version 1 (IndexedDB stores 10 x the Dexie number)').toBe(10);
      expect(await snapshot()).toEqual(before);
      const next = await newApp(); await next.open();
      const st = (await next.meta.get('sync.unit|u1'))!.value as { cursor: number };
      expect(st.cursor).toBe(5);
      next.close();
    }
  });

  it('a client rollback: the older build opens the upgraded database and its entries; when the new build returns it checks again', async () => {
    const db = await newApp(); await db.open(); db.close();
    // The older build (version 1 declared) opens it, reads its pending entries and the view it expects.
    const old = new Dexie(NAME); old.version(1).stores(STORES); await old.open();
    expect((await old.table('records').where('sync').equals('pending').primaryKeys()).sort()).toEqual(['held-old', 'pending-1']);
    expect((await old.table('meta').get('sync.view'))?.value).toEqual({ seePrices: false });
    // It syncs the way it did: a cursor key, the held entry refused for its price, a new entry.
    await old.table('meta').put({ key: 'cursor', value: 9 });
    await old.table('records').update('held-old', { sync: 'rejected', rejectReason: 'forbidden_price' });
    await old.table('records').put(r('old-new', { sync: 'pending' }));
    old.close();
    // The new build again.
    const back = await newApp();
    const { ensureUnitState } = await import('./state');
    const st = await ensureUnitState('u1');
    expect([st.complete, st.scan, st.cursor]).toEqual([false, { next: 0, reason: 'verify' }, 5]);
    const held = (await back.records.get('held-old'))!;
    expect([held.sync, held.held, (held.payload as { pricePaise: number }).pricePaise]).toEqual(['pending', 'forbidden_price', 90_000]);
    expect((await back.records.get('old-new'))?.sync).toBe('pending');
    back.close();
  });
});
