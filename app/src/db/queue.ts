// #27: what this device still holds back, for one login of one unit. Every count is about this device only: other
// devices of the unit have their own queues, and the server's records are not counted here.
// - own: this login's entries still to send, plus the unit's photos still to upload (any login's sync sends those);
// - held / paused: this login's entries kept back for a permission (R3-01) or while the organisation is paused (#26);
// - others: other logins' unsent entries, by name (only their author can send them);
// - refused: entries the server did not accept, and entries whose photo it did not accept, shown only to their author
//   and the owner. "Seen" marks are kept per login and only quiet the alert; a refusal stays listed until it is gone.
import { db } from './db';
import type { Rec, Role, UserP } from './types';
import { PAUSE_REASON } from '../sync/state';

export interface RefusedItem { recordId: string; by: string; at: string; reason: string | null; photos: string[] }
export interface DeviceQueue {
  own: number; held: number; paused: number;
  others: { userId: string; name: string; n: number }[];
  refused: RefusedItem[]; unseen: number;
}
export const EMPTY_QUEUE: DeviceQueue = { own: 0, held: 0, paused: 0, others: [], refused: [], unseen: 0 };

const seenKey = (unitId: string, userId: string) => `sync.seen|${encodeURIComponent(unitId)}|${encodeURIComponent(userId)}`;
const signature = (x: RefusedItem) => `${x.recordId}|${x.reason ?? ''}|${[...x.photos].sort().join(',')}`;
/** The photo ids a record refers to: attached photos, a worker's photo, a carpet's photos. */
function photoRefs(r: Rec): string[] {
  const p = r.payload as { photoId?: unknown; photoIds?: unknown } | null;
  const out = [...(r.photoIds ?? [])];
  if (p && typeof p.photoId === 'string') out.push(p.photoId);
  if (p && Array.isArray(p.photoIds)) for (const id of p.photoIds) if (typeof id === 'string') out.push(id);
  return out;
}
const sees = (r: Rec, userId: string | null, role: Role | null) => role === 'owner' || (userId !== null && r.by === userId);

export async function readDeviceQueue(unitId: string, userId: string | null, role: Role | null): Promise<DeviceQueue> {
  const [pending, rejected, photos, refusedPhotos, seenRow] = await Promise.all([
    db.records.where('sync').equals('pending').filter((r) => r.unitId === unitId).toArray(),
    db.records.where('sync').equals('rejected').filter((r) => r.unitId === unitId).toArray(),
    db.photos.where('sync').equals('pending').filter((p) => !p.unitId || p.unitId === unitId).count(),
    db.photos.where('sync').equals('rejected').filter((p) => !p.unitId || p.unitId === unitId).primaryKeys(),
    userId ? db.meta.get(seenKey(unitId, userId)) : Promise.resolve(undefined),
  ]);
  const mine = (r: Rec) => userId === null || r.by === userId;
  const q: DeviceQueue = { ...EMPTY_QUEUE, others: [], refused: [] };
  q.own = pending.filter((r) => mine(r) && !r.held).length + photos;
  q.held = pending.filter((r) => mine(r) && r.held && r.held !== PAUSE_REASON).length;
  q.paused = pending.filter((r) => mine(r) && r.held === PAUSE_REASON).length;
  const otherCounts = new Map<string, number>();
  for (const r of pending) if (!mine(r)) otherCounts.set(r.by, (otherCounts.get(r.by) ?? 0) + 1);
  if (otherCounts.size) {
    const names = new Map<string, { at: string; name: string }>();
    for (const u of await db.records.where('type').equals('user').filter((r) => r.unitId === unitId && r.sync !== 'rejected').toArray()) {
      const p = u.payload as UserP; const cur = names.get(p.entityId);
      if (!cur || u.at > cur.at) names.set(p.entityId, { at: u.at, name: p.name });
    }
    q.others = [...otherCounts].map(([id, n]) => ({ userId: id, name: names.get(id)?.name ?? id.slice(0, 8), n })).sort((a, b) => a.name.localeCompare(b.name));
  }
  const items = new Map<string, RefusedItem>();
  for (const r of rejected) if (sees(r, userId, role)) items.set(r.id, { recordId: r.id, by: r.by, at: r.at, reason: r.rejectReason ?? 'rejected', photos: [] });
  if (refusedPhotos.length) {
    // A refused photo belongs to the latest record that refers to it (a master keeps its photo across versions).
    const wanted = new Set(refusedPhotos as string[]);
    const owner = new Map<string, Rec>();
    for (const r of await db.records.where('unitId').equals(unitId).toArray()) {
      for (const id of photoRefs(r)) if (wanted.has(id) && (!owner.get(id) || r.at > owner.get(id)!.at)) owner.set(id, r);
    }
    for (const [photoId, r] of owner) {
      if (!sees(r, userId, role)) continue;
      const item = items.get(r.id) ?? { recordId: r.id, by: r.by, at: r.at, reason: r.sync === 'rejected' ? (r.rejectReason ?? 'rejected') : null, photos: [] };
      item.photos.push(photoId);
      items.set(r.id, item);
    }
  }
  q.refused = [...items.values()].sort((a, b) => (a.at < b.at ? 1 : -1));
  const seen = new Set((seenRow?.value as string[] | undefined) ?? []);
  q.unseen = q.refused.filter((x) => !seen.has(signature(x))).length;
  return q;
}

/** Quiet the alert for these refusals, for this login only. Nothing about the entries changes. */
export async function markRefusedSeen(unitId: string, userId: string, items: RefusedItem[]): Promise<void> {
  await db.transaction('rw', db.meta, async () => {
    const key = seenKey(unitId, userId);
    const cur = new Set(((await db.meta.get(key))?.value as string[] | undefined) ?? []);
    for (const x of items) cur.add(signature(x));
    await db.meta.put({ key, value: [...cur] });
  });
}

/** #27: this login's unsent entries on this device (logout warns about them). Usage marks are not entries. */
export async function unsentOf(unitId: string, userId: string): Promise<number> {
  return db.records.where('sync').equals('pending').filter((r) => r.unitId === unitId && r.by === userId && r.type !== 'usage').count();
}
