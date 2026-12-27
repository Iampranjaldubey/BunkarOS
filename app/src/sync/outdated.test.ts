// #24 review round 4, blocker 2: a 426 answer (this app version is too old) on the real sync client and fake IndexedDB.
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { db } from '../db/db';
import type { Rec } from '../db/types';
import { syncNow, getSyncState } from './client';

const pending = (id: string): Rec => ({ id, type: 'advance', unitId: 'u1', payload: { workerId: 'w', amountPaise: 30_000, mode: 'cash' }, by: 'op', role: 'staff', device: 'd', at: '2026-12-24T10:00:00Z', day: '2026-12-24', sync: 'pending' });
let status = 426;
const calls: string[] = [];
beforeEach(async () => {
  await db.records.clear(); await db.meta.clear();
  await db.meta.put({ key: 'bunkar.unit', value: { unitId: 'u1', unitKey: 'k'.repeat(43), unitName: 'U' } });
  await db.meta.put({ key: 'unitRegistered', value: true });
  await db.meta.put({ key: 'bunkar.auth', value: { token: 't', exp: Date.now() + 3_600_000, userId: 'op' } });
  status = 426; calls.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: unknown) => {
    calls.push(String(url));
    if (status === 426) return new Response('{"ok":false,"error":"client_outdated"}', { status: 426 });
    return new Response(JSON.stringify({ accepted: [], rejected: [], records: [], cursor: 0, view: { seePrices: true } }), { status: 200 });
  }));
});

describe('426: this app version is too old to sync', () => {
  it('sets an explicit state, kept across a restart, leaves pending entries as they are, and never reloads by itself', async () => {
    const a = pending('p-426');
    await db.records.put(a);
    const reload = vi.fn();
    vi.stubGlobal('location', { reload });
    await syncNow();
    expect([getSyncState().outdated, getSyncState().error]).toEqual([true, 'client_outdated']);
    expect(await db.records.get(a.id), 'the pending entry is untouched').toEqual(a);
    expect((await db.meta.get('sync.outdated'))?.value).toBeTruthy();
    await syncNow(); await syncNow();                      // still refused: no loop of reloads, only the backoff
    expect(reload).not.toHaveBeenCalled();
    // A restart, offline: the state shows before any request.
    vi.resetModules();
    const app = await import('./client');
    const before = calls.length;
    await app.loadOutdated();
    expect(app.getSyncState().outdated).toBe(true);
    expect(calls.length, 'no request needed to show it').toBe(before);
    // The new version syncs (the server answers normally): the state is cleared.
    status = 200;
    await app.syncNow();
    expect(app.getSyncState().outdated).toBe(false);
    expect(await db.meta.get('sync.outdated')).toBeUndefined();
  });
});

describe('a new version and the Update action', () => {
  it('a service worker taking over never reloads, it only shows the banner; a confirmed Update waits for the new worker and reloads once', async () => {
    const reload = vi.fn();
    vi.stubGlobal('location', { reload });
    vi.stubGlobal('window', { location: { reload } });
    const listeners: (() => void)[] = [];
    const installing = { state: 'installed', addEventListener: (_t: string, f: () => void) => listeners.push(f), removeEventListener: () => undefined };
    const reg = { installing: null as unknown, waiting: null, update: vi.fn(async () => { reg.installing = installing; }) };
    vi.stubGlobal('navigator', { serviceWorker: { getRegistration: async () => reg } });
    vi.resetModules();
    const update = await import('../app/update');
    const client = await import('./client');
    update.onNewVersionActive();                    // own update, the hourly check, controllerchange or another tab
    update.onNewVersionActive();
    expect([reload.mock.calls.length, client.getSyncState().updateReady]).toEqual([0, true]);
    const done = update.reloadForUpdate();          // the user tapped Update and confirmed
    await vi.waitFor(() => expect(listeners.length).toBe(1));
    expect(reload, 'not before the new worker is active').not.toHaveBeenCalled();
    installing.state = 'activated'; listeners[0]();
    await done;
    expect([reg.update.mock.calls.length, reload.mock.calls.length]).toEqual([1, 1]);
  });
});
