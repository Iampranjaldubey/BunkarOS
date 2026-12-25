// #27: what this device still holds back, per login: this login's waiting entries, other logins' entries, refusals
// (entries and photos) shown only to their author and the owner, and "seen" marks that never hide a refusal.
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import { db } from './db';
import type { Rec } from './types';
import { readDeviceQueue, markRefusedSeen } from './queue';

let n = 0;
const rec = (type: Rec['type'], payload: unknown, over: Partial<Rec> = {}): Rec => ({ id: `idq-${++n}`, type, unitId: 'u1', payload, by: 'owner', role: 'owner', device: 'pc', at: new Date(Date.UTC(2026, 11, 1) + n * 1000).toISOString(), day: '2026-12-01', sync: 'pending', ...over });
const advance = (amountPaise: number, over: Partial<Rec> = {}) => rec('advance', { workerId: 'w1', amountPaise, mode: 'cash' }, over);
const OP = { by: 'op', role: 'staff' as const };
const photo = (id: string, sync: 'pending' | 'rejected' | 'synced', unitId = 'u1') => ({ id, unitId, blob: new Blob([new Uint8Array([1])], { type: 'image/jpeg' }), mime: 'image/jpeg', w: 1, h: 1, at: '2026-12-01T00:00:00Z', sync });

beforeEach(async () => {
  await db.records.clear(); await db.meta.clear(); await db.photos.clear();
  await db.records.bulkPut([
    rec('user', { entityId: 'owner', name: 'Shubham', phone: '', role: 'owner', active: true }, { sync: 'synced' }),
    rec('user', { entityId: 'op', name: 'Munshi Ji', phone: '', role: 'staff', active: true }, { sync: 'synced' }),
  ]);
});

describe('#27: the device queue of one login', () => {
  it('this login\'s waiting entries and photos, held apart, paused apart, and other logins\' entries by name; other units ignored', async () => {
    await db.records.bulkPut([
      advance(100), advance(200, { held: 'forbidden_permission' }), advance(300, { held: 'org_paused' }),
      advance(400, OP), advance(500, { ...OP, held: 'org_paused' }),
      advance(600, { unitId: 'u2' }), advance(700, { sync: 'synced' }),
    ]);
    await db.photos.bulkPut([photo('ph-a', 'pending'), photo('ph-b', 'pending', 'u2'), photo('ph-c', 'synced')]);
    const owner = await readDeviceQueue('u1', 'owner', 'owner');
    expect([owner.own, owner.held, owner.paused]).toEqual([2, 1, 1]); // 1 entry + 1 photo of this unit
    expect(owner.others).toEqual([{ userId: 'op', name: 'Munshi Ji', n: 2 }]);
    const op = await readDeviceQueue('u1', 'op', 'staff');
    expect([op.own, op.held, op.paused]).toEqual([2, 0, 1]);
    expect(op.others).toEqual([{ userId: 'owner', name: 'Shubham', n: 3 }]);
  });

  it('refused entries are shown to their author and the owner only; a refused photo counts on the entry it belongs to', async () => {
    const mine = advance(50_000, { sync: 'rejected', rejectReason: 'period_locked' });
    const theirs = advance(20_000, { ...OP, sync: 'rejected', rejectReason: 'duplicate_payment' });
    const withPhoto = advance(90_000, { ...OP, sync: 'synced', photoIds: ['ph-r'] });
    const worker = rec('worker', { entityId: 'w9', name: 'Rafiq', payType: 'daily', dailyRatePaise: 50_000, photoId: 'ph-w' }, { sync: 'synced' });
    const otherUnit = advance(1, { unitId: 'u2', sync: 'rejected', rejectReason: 'period_locked' });
    await db.records.bulkPut([mine, theirs, withPhoto, worker, otherUnit]);
    await db.photos.bulkPut([photo('ph-r', 'rejected'), photo('ph-w', 'rejected')]);
    const owner = await readDeviceQueue('u1', 'owner', 'owner');
    expect(owner.refused.map((x) => [x.recordId, x.reason, x.photos]).sort()).toEqual([
      [mine.id, 'period_locked', []], [theirs.id, 'duplicate_payment', []], [withPhoto.id, null, ['ph-r']], [worker.id, null, ['ph-w']],
    ].sort());
    const op = await readDeviceQueue('u1', 'op', 'staff');
    expect(op.refused.map((x) => x.recordId).sort()).toEqual([theirs.id, withPhoto.id].sort());
    expect(op.unseen).toBe(2);
  });

  it('"seen" removes the alert for that login only and never the refusal; a new refusal is unseen again', async () => {
    const a = advance(50_000, { sync: 'rejected', rejectReason: 'period_locked' });
    await db.records.put(a);
    let q = await readDeviceQueue('u1', 'owner', 'owner');
    await markRefusedSeen('u1', 'owner', q.refused);
    q = await readDeviceQueue('u1', 'owner', 'owner');
    expect([q.refused.length, q.unseen]).toEqual([1, 0]);
    expect((await db.records.get(a.id))?.sync, 'the entry stays as it is').toBe('rejected');
    await db.records.put(advance(10_000, { sync: 'rejected', rejectReason: 'insufficient_stock' }));
    q = await readDeviceQueue('u1', 'owner', 'owner');
    expect([q.refused.length, q.unseen]).toEqual([2, 1]);
    // The same entry refused again for another reason counts as new.
    await db.records.put({ ...a, rejectReason: 'duplicate_payment' });
    expect((await readDeviceQueue('u1', 'owner', 'owner')).unseen).toBe(2);
  });
});
