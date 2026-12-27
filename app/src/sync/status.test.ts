// #27: what the header badge may say. A pure truth table for syncStatus(), and the sync client's side of it: a cycle
// whose pull or photo upload failed is not a finished sync, and the time of the last finished one is kept on the
// device per unit (also after a restart).
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
const store = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k), clear: () => m.clear() }; };
vi.stubGlobal('localStorage', store());
vi.stubGlobal('sessionStorage', store());
import { db } from '../db/db';
import type { Rec, AdvanceP } from '../db/types';
import { syncNow, getSyncState } from './client';
import { FakeServer, tokenFor } from './testkit';
import { switchIdentity } from './state';
import { syncStatus, type SyncStatusInput } from './status';

const base: SyncStatusInput = {
  online: true, outdated: false, authState: 'ok', error: null, syncedNow: true, lastSyncAt: '2026-12-25T10:00:00.000Z',
  recovery: null, own: 0, held: 0, paused: 0, refused: 0, unseen: 0, others: [],
};
const kinds = (i: Partial<SyncStatusInput>) => syncStatus({ ...base, ...i }).chips.map((c) => c.kind);
const synced = (i: Partial<SyncStatusInput>) => syncStatus({ ...base, ...i }).synced;

describe('#27: syncStatus() truth table', () => {
  it('"synced" only after a finished sync in this session with nothing of this device waiting or refused', () => {
    expect(kinds({})).toEqual(['synced']);
    expect(synced({})).toBe(true);
    const notSynced: Partial<SyncStatusInput>[] = [
      { syncedNow: false }, { error: 'sync_incomplete' }, { online: false }, { outdated: true }, { authState: 'needs_login' },
      { recovery: 'incomplete' }, { own: 1 }, { held: 1 }, { paused: 1 }, { refused: 1, unseen: 1 }, { refused: 1, unseen: 0 },
      { others: [{ userId: 'op', name: 'Munshi', n: 1 }] },
    ];
    for (const i of notSynced) { expect(synced(i), JSON.stringify(i)).toBe(false); expect(kinds(i), JSON.stringify(i)).not.toContain('synced'); }
  });
  it('before the first finished sync of this session: "syncing", never "synced"', () => {
    expect(kinds({ syncedNow: false })).toEqual(['syncing']);
    expect(kinds({ syncedNow: false, lastSyncAt: null })).toEqual(['syncing']);
  });
  it('a failed sync says so, with the time of the last finished one', () => {
    const s = syncStatus({ ...base, error: 'sync_http_500' });
    expect(s.chips[0]).toEqual({ kind: 'error', lastSyncAt: base.lastSyncAt });
    expect(kinds({ error: 'x', own: 2 })).toEqual(['error', 'pending']);
  });
  it('precedence: update needed, offline, sign in, error; a data check is shown also offline', () => {
    expect(kinds({ outdated: true, online: false })).toEqual(['outdated']);
    expect(kinds({ online: false, authState: 'needs_login', error: 'x' })).toEqual(['offline']);
    expect(kinds({ authState: 'needs_login', error: 'x' })).toEqual(['login']);
    expect(kinds({ online: false, recovery: 'prices' })).toEqual(['offline', 'checking']);
    expect(kinds({ outdated: true, recovery: 'incomplete', held: 1 })).toEqual(['outdated', 'checking', 'held']);
  });
  it('this login\'s waiting entries, refusals (seen or not), paused, held and other logins\' entries are each shown', () => {
    expect(kinds({ own: 2 })).toEqual(['pending']);
    expect(kinds({ refused: 2, unseen: 2, paused: 1, held: 1, others: [{ userId: 'op', name: 'Munshi', n: 3 }] })).toEqual(['refused', 'paused', 'held', 'others']);
    expect(syncStatus({ ...base, refused: 2, unseen: 0 }).chips).toEqual([{ kind: 'refused', n: 2, unseen: 0 }]);
    expect(syncStatus({ ...base, others: [{ userId: 'op', name: 'Munshi', n: 3 }, { userId: 'op2', name: 'Raju', n: 1 }] }).chips).toEqual([{ kind: 'others', n: 4, names: ['Munshi', 'Raju'] }]);
  });
});

let n = 0;
const advance = (amountPaise: number): Rec => ({ id: `ids-${++n}`, type: 'advance', unitId: 'u1', payload: { workerId: 'w1', amountPaise, mode: 'cash' } satisfies AdvanceP, by: 'owner', role: 'owner', device: 'pc', at: new Date(Date.UTC(2026, 11, 1) + n * 1000).toISOString(), day: '2026-12-01', sync: 'pending' });
const user = (id: string, role: 'owner' | 'staff'): Rec => ({ ...advance(0), type: 'user', payload: { entityId: id, name: id, phone: '', role, active: true } });
const tick = () => new Promise((r) => setTimeout(r, 5));

let srv: FakeServer;
beforeEach(async () => {
  vi.stubGlobal('navigator', { onLine: true });
  await db.records.clear(); await db.meta.clear(); await db.photos.clear();
  localStorage.clear(); sessionStorage.clear();
  await db.meta.put({ key: 'bunkar.unit', value: { unitId: 'u1', unitKey: 'k'.repeat(43), unitName: 'U' } });
  await db.meta.put({ key: 'unitRegistered', value: true });
  srv = new FakeServer();
  vi.stubGlobal('fetch', srv.fetch);
  srv.store(user('owner', 'owner'));
  await db.meta.put({ key: 'bunkar.auth', value: { token: tokenFor('owner'), exp: Date.now() + 3_600_000, userId: 'owner' } });
  await switchIdentity({ userId: 'owner', role: 'owner', unitId: 'u1' }, { seePrices: true });
});
afterEach(() => { vi.restoreAllMocks(); });

describe('#27: a cycle that did not finish is not a sync', () => {
  it('the push is answered but the pull fails (HTTP 500): error, the last sync time stays, kept on the device after a restart; the next good cycle clears it', async () => {
    await syncNow();
    const t1 = getSyncState().lastSyncAt;
    expect([getSyncState().error, getSyncState().syncedUnit, typeof t1]).toEqual([null, 'u1', 'string']);
    await db.records.put(advance(10_000));
    srv.failSince = srv.seq + 1;                        // the pull after this push fails
    await tick(); await syncNow();
    expect(srv.rows.at(-1)?.rec.type, 'the push itself was stored').toBe('advance');
    expect([getSyncState().error, getSyncState().lastSyncAt, getSyncState().syncedUnit]).toEqual(['sync_incomplete', t1, null]);
    // Closed and opened again offline: the last finished sync is still known, and this session has not synced.
    vi.stubGlobal('navigator', { onLine: false });
    vi.resetModules(); const app = await import('./client');
    await app.syncNow();
    expect([app.getSyncState().lastSyncAt, app.getSyncState().syncedUnit ?? null]).toEqual([t1, null]);
    vi.stubGlobal('navigator', { onLine: true }); srv.failSince = -1;
    await tick(); await app.syncNow();
    expect(app.getSyncState().error).toBeNull();
    expect(app.getSyncState().syncedUnit).toBe('u1');
    expect(app.getSyncState().lastSyncAt! > t1!).toBe(true);
  });

  it('a photo upload answered 500 leaves the photo waiting and the cycle unfinished', async () => {
    await db.photos.put({ id: 'p1', unitId: 'u1', blob: new Blob([new Uint8Array([0xff, 0xd8, 1])], { type: 'image/jpeg' }), mime: 'image/jpeg', w: 1, h: 1, at: '2026-12-01T00:00:00Z', sync: 'pending' });
    vi.stubGlobal('fetch', vi.fn(async (u: unknown, init?: RequestInit) => (String(u).startsWith('/api/photos/') ? new Response('{}', { status: 500 }) : srv.fetch(u, init))));
    await syncNow();
    expect((await db.photos.get('p1'))?.sync).toBe('pending');
    expect([getSyncState().error, getSyncState().lastSyncAt]).toEqual(['sync_incomplete', null]);
  });
});
