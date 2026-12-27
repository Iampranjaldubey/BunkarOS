import { db } from './db';
import type { Rec, RecordType, ReversalP, Role } from './types';
import { uuid, istDay } from '../domain/ids';
import { getDeviceId, getStoredSession, tabWasSwitched } from '../lib/session-store';
import { readUnitState, recoveryOf, tabIsCurrent } from '../sync/state';
import { MASTER_TYPES, writeBlock } from '../domain/recovery';
import { redactForViewer, hideOthersRefused } from './redact';
import { payrollChangeMonths, unitLocked, settingsFallbackFrom } from '../domain/history';
import { lockedMonths } from '../domain/locks';
import type { ItemP } from './types';

/** #24 (R3-03): the write waits until this device's data is checked or its prices are back (domain/recovery.ts). */
export class WriteBlockedError extends Error {
  readonly reason: 'incomplete' | 'prices';
  constructor(reason: 'incomplete' | 'prices') { super(`write_blocked_${reason}`); this.name = 'WriteBlockedError'; this.reason = reason; }
}
/** #24 (R3-02): this tab runs as a login that is no longer the active one in this browser profile. */
export class StaleTabError extends Error {
  constructor() { super('stale_tab'); this.name = 'StaleTabError'; }
}
/**
 * Sprint 3: the change would alter a locked month's pay values (#30, `period_locked`) or the unit of an item that has
 * stock movements (#33, `unit_locked`), or an operator pays a month that uses fallback rules (H-001, `owner_review`).
 * Nothing was stored; the same rule runs on the server.
 */
export class HistoryLockedError extends Error {
  readonly reason: 'period_locked' | 'unit_locked' | 'owner_review';
  constructor(reason: 'period_locked' | 'unit_locked' | 'owner_review') { super(reason); this.name = 'HistoryLockedError'; this.reason = reason; }
}
/**
 * #28: saving on this device failed (storage full, IndexedDB error). Nothing was stored. The screen says so
 * (app/AppLayout.tsx) and the form keeps what was typed.
 */
export class LocalSaveError extends Error {
  constructor(cause: unknown) { super('local_save_failed', { cause }); this.name = 'LocalSaveError'; }
}

// The sync client registers here so a save is pushed within a second when online
// (instead of waiting for the 30 s timer). Kept as a plain callback to avoid an import cycle.
let onWrite: (() => void) | null = null;
export function setOnLocalWrite(fn: (() => void) | null): void { onWrite = fn; }

export interface AddRecordOpts {
  photoIds?: string[];
  /** Business day (back-dating). Defaults to today in IST. */
  day?: string;
  /** Id of the record this one replaces (the caller reverses the old one). */
  replaces?: string;
  /** Override author (setup flow before a session exists). */
  as?: { by: string; role: Role | 'system'; unitId: string };
}

function resolveAuthor(opts?: AddRecordOpts) {
  if (opts?.as) return opts.as;
  const session = getStoredSession();
  if (!session && tabWasSwitched()) throw new StaleTabError(); // #24: another tab logged in as someone else, or out
  if (!session) throw new Error('addRecord: no active session');
  return { by: session.userId, role: session.role, unitId: session.unitId };
}

/** Append a record locally with sync:'pending'; the sync client pushes it later. */
export async function addRecord<P>(type: RecordType, payload: P, opts: AddRecordOpts = {}): Promise<Rec<P>> {
  const { by, role, unitId } = resolveAuthor(opts);
  const at = new Date().toISOString();
  const rec: Rec<P> = {
    id: uuid(), type, unitId, payload, by, role,
    device: getDeviceId(), at, day: opts.day ?? istDay(at), sync: 'pending',
    ...(opts.photoIds?.length ? { photoIds: opts.photoIds } : {}),
    ...(opts.replaces ? { replaces: opts.replaces } : {}),
  };
  // #24: one transaction checks who writes and whether this kind of entry may be saved now, and writes it.
  try {
    await db.transaction('rw', db.records, db.meta, async () => {
      if (!opts.as) {
        if (!(await tabIsCurrent(by, unitId))) throw new StaleTabError();
        const entityId = (payload as { entityId?: unknown } | null)?.entityId;
        const isEdit = MASTER_TYPES.has(type) && typeof entityId === 'string'
          && (await db.records.where('type').equals(type).filter((r) => r.unitId === unitId && r.sync !== 'rejected' && (r.payload as { entityId?: unknown })?.entityId === entityId).count()) > 0;
        const why = writeBlock(type, recoveryOf(await readUnitState(unitId)), isEdit);
        if (why) throw new WriteBlockedError(why);
        const locked = await historyProblem(rec as Rec);
        if (locked) throw new HistoryLockedError(locked);
      }
      await db.records.put(rec as Rec);
    });
  } catch (e) {
    if (e instanceof WriteBlockedError || e instanceof StaleTabError || e instanceof HistoryLockedError) throw e;
    throw new LocalSaveError(e); // #28: the device could not store it
  }
  onWrite?.();
  return rec;
}

/** Sprint 3 (#30, #33): checked inside the write transaction, on this unit's records only. */
async function historyProblem(rec: Rec): Promise<'period_locked' | 'unit_locked' | 'owner_review' | null> {
  if (rec.type === 'wage_payment') {
    if (rec.role === 'owner') return null;
    const recs = (await db.records.where('unitId').equals(rec.unitId).toArray()).filter((r) => r.sync !== 'rejected');
    return settingsFallbackFrom(recs, (rec.payload as { month?: string })?.month ?? '') ? 'owner_review' : null;
  }
  let kind: RecordType = rec.type;
  if (rec.type === 'reversal') {
    const target = await db.records.get((rec.payload as { targetId?: string })?.targetId ?? '');
    if (!target || target.unitId !== rec.unitId) return null;
    kind = target.type;
  }
  if (kind !== 'worker' && kind !== 'setting' && kind !== 'item') return null;
  const recs = (await db.records.where('unitId').equals(rec.unitId).toArray()).filter((r) => r.sync !== 'rejected');
  if (kind === 'item') {
    const id = rec.type === 'item' ? (rec.payload as ItemP).entityId : (recs.find((r) => r.id === (rec.payload as { targetId?: string }).targetId)?.payload as ItemP | undefined)?.entityId;
    if (!id || !unitLocked(recs, id)) return null;
    const versions = recs.filter((r) => r.type === 'item' && (r.payload as ItemP).entityId === id);
    const reversed = new Set(recs.filter((r) => r.type === 'reversal').map((r) => (r.payload as { targetId?: string }).targetId));
    const live = versions.filter((r) => !reversed.has(r.id) && (rec.type !== 'reversal' || r.id !== (rec.payload as { targetId?: string }).targetId));
    const latest = (list: Rec[]) => list.reduce<Rec | undefined>((b, r) => (!b || r.at >= b.at ? r : b), undefined);
    const before = latest(versions.filter((r) => !reversed.has(r.id)));
    if (!before) return null;
    const afterUnit = rec.type === 'item' ? (rec.payload as ItemP).unit : (latest(live)?.payload as ItemP | undefined)?.unit;
    return (before.payload as ItemP).unit !== afterUnit ? 'unit_locked' : null;
  }
  return payrollChangeMonths(recs, rec.type, rec.payload, rec.day, lockedMonths(recs), rec.at).length ? 'period_locked' : null;
}

/** Record a correction. Reversed records are ignored by every projection. */
export async function reverse(targetId: string, reason: string): Promise<Rec<ReversalP>> {
  return addRecord<ReversalP>('reversal', { targetId, reason });
}

/**
 * "Edit" an event: reverse the old record and append the new one in its place
 * (same day unless given). The log shows both, with the edit note.
 */
export async function replaceRecord<P>(old: Rec, type: RecordType, payload: P, opts: AddRecordOpts = {}): Promise<Rec<P>> {
  await reverse(old.id, 'edited');
  return addRecord<P>(type, payload, { day: old.day, ...opts, replaces: old.id });
}

export async function allRecords(): Promise<Rec[]> {
  const session = getStoredSession();
  if (!session) return [];
  const rows = hideOthersRefused(await db.records.where('unitId').equals(session.unitId).toArray(), session.userId, session.role);
  return redactForViewer(session.unitId, session.role, rows);
}
