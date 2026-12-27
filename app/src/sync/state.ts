// #24: this device's sync state, kept per unit, the active identity, and the rules every answer is applied under.
// Everything here that changes state runs inside one IndexedDB transaction (Dexie), so a tab that is closed
// part-way leaves either the old state or the new one, never a mix.
import type { Table } from 'dexie';
import { db, type MetaRow } from '../db/db';
import type { Rec, OperatorPerms, Role, SettingP } from '../db/types';
import { uuid } from '../domain/ids';
import { hiddenKeys, carriesProtected, strippableFields } from './protected';
import type { OrgInfo, RecoveryKind, SyncEvidence, SyncView, UnitSyncState } from './types';
import { bindTab, getTabBinding, setStoredSession, clearStoredSession } from '../lib/session-store';

// ---------------- keys ----------------
const enc = encodeURIComponent;
export const UNIT_STATE_PREFIX = 'sync.unit|';
export const EVIDENCE_PREFIX = 'sync.evidence|';
export const IDENTITY_KEY = 'bunkar.identity';
export const unitStateKey = (unitId: string) => UNIT_STATE_PREFIX + enc(unitId);
/** Prefix of a unit's evidence rows, or of one record's rows when `recordId` is given. */
export const evidencePrefix = (unitId: string, recordId?: string) => `${EVIDENCE_PREFIX}${enc(unitId)}|${recordId === undefined ? '' : `${enc(recordId)}|`}`;
/** Keys written by app versions before #24: one cursor and one view for the whole browser, and round-1 conflicts. */
export const LEGACY = { cursor: 'cursor', view: 'sync.view', conflictPrefix: 'sync.conflict.' } as const;
/** Refusals that mean "not allowed under the permissions of the moment": the entry is held, never dropped (R3-01). */
export const HOLD_REASONS = new Set(['forbidden_price', 'forbidden_permission']);
/** #26: the organisation is not active. The entry is held, for every login, until an answer says it is active. */
export const PAUSE_REASON = 'org_paused';
/** #26: what an entry held because of the organisation is held under (compared with the status this device knows). */
export const orgStamp = (status: string | null | undefined) => `org:${status ?? 'unknown'}`;
export { hiddenKeys } from './protected';

// ---------------- records ----------------
const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
export function withoutKeys<T extends Pick<Rec, 'payload'>>(r: T, keys: readonly string[]): T {
  if (!isObj(r.payload) || !keys.some((k) => Object.hasOwn(r.payload as object, k))) return r;
  const payload = { ...r.payload };
  for (const k of keys) delete payload[k];
  return { ...r, payload };
}
export const sameView = (a: SyncView, b: SyncView) => a.seePrices === b.seePrices;
/** Deterministic JSON: sorted keys, undefined left out (the same form as server/replay.mjs canonicalJson). */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? 'null' : canonicalJson(x))).join(',')}]`;
  if (isObj(v)) return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(v[k])}`).join(',')}}`;
  return JSON.stringify(v) ?? 'null';
}
/** A record without device bookkeeping: what was submitted. */
export function envelope(r: Rec): SyncEvidence['attempt'] {
  const { sync: _s, serverSeq: _q, rejectReason: _r, reconcileCheckedAt: _c, held: _h, heldUnder: _u, ...rest } = r;
  return rest;
}
export const canon = (r: Rec | SyncEvidence['attempt']) => canonicalJson(envelope(r as Rec));
/** The server's copy as this device stores it: in this view, synced, with its seq. */
export function storedCopy(incoming: Rec, view: SyncView): Rec {
  const r = envelope(withoutKeys(incoming, hiddenKeys(incoming.type, view))) as Rec;
  return { ...r, sync: 'synced', ...(typeof incoming.serverSeq === 'number' ? { serverSeq: incoming.serverSeq } : {}) };
}

// ---------------- identity (one per browser profile) ----------------
/** The one active login of this browser profile. `gen` goes up at every login, logout and unit change. */
export interface Identity { unitId: string; userId: string; role: Role; gen: number }
export async function readIdentity(): Promise<Identity | null> {
  const v = (await db.meta.get(IDENTITY_KEY))?.value as Identity | null | undefined;
  return v && typeof v.userId === 'string' && typeof v.gen === 'number' ? v : null;
}
async function nextGen(): Promise<number> {
  const v = (await db.meta.get(IDENTITY_KEY))?.value as { gen?: number } | null | undefined;
  const g = (await db.meta.get('bunkar.identity.gen'))?.value as number | undefined;
  return Math.max(typeof v?.gen === 'number' ? v.gen : 0, typeof g === 'number' ? g : 0) + 1;
}
/**
 * Make `next` the active identity, in one transaction with its expected view (#24): a staff login whose local rules
 * hide prices strips them from stored copies at once (offline too); a login that may see more starts a price scan.
 * This tab is bound to the new identity; other tabs see the change and lock (app/session.tsx).
 */
export async function switchIdentity(next: Omit<Identity, 'gen'>, expected: SyncView): Promise<Identity> {
  const id = await db.transaction('rw', db.records, db.meta, async () => {
    const gen = await nextGen();
    const identity: Identity = { ...next, gen };
    await db.meta.put({ key: IDENTITY_KEY, value: identity });
    await db.meta.put({ key: 'bunkar.identity.gen', value: gen });
    const st = await ensureUnitStateTx(next.unitId);
    await saveUnitStateTx(await changeViewTx(next.unitId, st, expected, 'expected'));
    return identity;
  });
  bindTab(id.gen);
  setStoredSession({ userId: id.userId, role: id.role, unitId: id.unitId, gen: id.gen });
  return id;
}
/** Logout or another unit: no active identity; every tab locks. Entries stay. */
export async function clearIdentity(): Promise<void> {
  await db.transaction('rw', db.meta, async () => {
    const gen = await nextGen();
    await db.meta.put({ key: IDENTITY_KEY, value: null });
    await db.meta.put({ key: 'bunkar.identity.gen', value: gen });
  });
  bindTab(null);
  clearStoredSession();
}

// ---------------- request context ----------------
async function activeUnitId(): Promise<string | undefined> {
  const u = (await db.meta.get('bunkar.unit'))?.value as { unitId?: string } | undefined;
  return u?.unitId ?? ((await db.meta.get('unitId'))?.value as string | undefined);
}
/** The user whose token this device holds now, or null (no token, expired, logged out). */
async function tokenUserId(): Promise<string | null> {
  const a = (await db.meta.get('bunkar.auth'))?.value as { token?: unknown; exp?: unknown; userId?: unknown } | undefined;
  if (!a || typeof a.token !== 'string' || typeof a.userId !== 'string') return null;
  if (typeof a.exp === 'number' && Date.now() >= a.exp) return null;
  return a.userId;
}
/** What a request was made under. Its answer is applied only while all of it is still true. */
export interface SyncContext { unitId: string; userId: string | null; gen: number; epoch: number; cursor: number; view: SyncView | null }
export async function readUnitState(unitId: string): Promise<UnitSyncState | undefined> {
  const v = (await db.meta.get(unitStateKey(unitId)))?.value as UnitSyncState | { v: 1 } | undefined;
  return v && (v as UnitSyncState).v === 2 ? (v as UnitSyncState) : undefined;
}
export async function captureContext(unitId: string): Promise<SyncContext> {
  return db.transaction('r', db.meta, async () => {
    const st = await readUnitState(unitId);
    return { unitId, userId: await tokenUserId(), gen: (await readIdentity())?.gen ?? 0, epoch: st?.epoch ?? 0, cursor: st?.cursor ?? 0, view: st?.view ?? null };
  });
}
export type Stale = 'stale_identity' | 'stale_epoch';
/** Inside a transaction: the unit's state if the answer to a request made under `ctx` may still be applied. */
export async function liveState(ctx: SyncContext): Promise<UnitSyncState | Stale> {
  if ((await activeUnitId()) !== ctx.unitId) return 'stale_identity';   // the device joined another unit
  if ((await tokenUserId()) !== ctx.userId) return 'stale_identity';    // logout, or another user logged in
  const id = await readIdentity();
  if ((id?.gen ?? 0) !== ctx.gen) return 'stale_identity';               // the active identity changed since
  if (id && ctx.userId !== null && id.userId !== ctx.userId) return 'stale_identity';
  const st = await readUnitState(ctx.unitId);
  if (!st || st.epoch !== ctx.epoch) return 'stale_epoch';              // the view changed since (this or another tab)
  return st;
}

// ---------------- unit state and migration ----------------
/**
 * Inside a transaction: store the unit's state. For the active unit the older `sync.view` key is kept equal to its
 * view, so an app version before #24 (a client rollback) finds the view it expects and does not delete and re-pull
 * (its rebuild was not safe). The older `cursor` key is not written: when it appears, an older app ran here.
 */
export async function saveUnitStateTx(st: UnitSyncState, t: Tables = dbTables()): Promise<void> {
  await t.meta.put({ key: unitStateKey(st.unitId), value: st });
  if (st.view && ((await t.meta.get('bunkar.unit'))?.value as { unitId?: string } | undefined)?.unitId === st.unitId) {
    await t.meta.put({ key: LEGACY.view, value: { seePrices: st.view.seePrices } });
  }
}
type Tables = { records: Table<Rec, string>; meta: Table<MetaRow, string> };
const dbTables = (): Tables => ({ records: db.records, meta: db.meta });
const fresh = (unitId: string, cursor = 0, view: SyncView | null = null): UnitSyncState =>
  ({ v: 2, unitId, cursor, view, epoch: 0, complete: false, scan: { next: 0, reason: 'verify' } });
/**
 * Inside a transaction: the unit's state, made once from what older versions kept.
 * - Older single keys (`cursor`, `sync.view`) are given to this unit only when no record from the server here belongs
 *   to another unit; otherwise the unit starts from 0 with an unknown view.
 * - A round-2 state (v 1) keeps its cursor, view and epoch.
 * - In every case history counts as not proven complete: a full scan from 0 must reach the end first. A cursor alone
 *   never proves it (an older version could have skipped records or deleted them in a rebuild).
 * - Round-1 conflict copies become evidence rows; refusals that are only a matter of permission become held entries.
 * - Older keys showing up again after the state exists mean an older app ran here: history is checked again.
 */
export async function migrateUnitStateTx(t: Tables, unitId: string): Promise<UnitSyncState> {
  const existing = (await t.meta.get(unitStateKey(unitId)))?.value as (Partial<UnitSyncState> & { v?: number; rebuild?: unknown }) | undefined;
  const legacyCursor = (await t.meta.get(LEGACY.cursor))?.value;
  const legacyView = (await t.meta.get(LEGACY.view))?.value as SyncView | undefined;
  const hadLegacy = legacyCursor !== undefined || (existing === undefined && legacyView !== undefined);
  if (legacyCursor !== undefined) await t.meta.delete(LEGACY.cursor);
  let st: UnitSyncState;
  if (existing?.v === 2) {
    st = existing as UnitSyncState;
    if (legacyCursor !== undefined) st = { ...st, complete: false, scan: { next: 0, reason: 'verify' } }; // an older app ran here
  } else if (existing?.v === 1) {
    st = { ...fresh(unitId, Number.isInteger(existing.cursor) ? existing.cursor! : 0, existing.view ?? null), epoch: (existing.epoch ?? 0) + 1 };
  } else {
    st = fresh(unitId);
    if (hadLegacy) {
      const foreign = await t.records.filter((r) => r.unitId !== unitId && (r.sync === 'synced' || typeof r.serverSeq === 'number')).count();
      if (foreign === 0) {
        st.cursor = typeof legacyCursor === 'number' && Number.isInteger(legacyCursor) && legacyCursor >= 0 ? legacyCursor : 0;
        st.view = legacyView && typeof legacyView.seePrices === 'boolean' ? { seePrices: legacyView.seePrices } : { seePrices: true }; // no view yet = all visible (SPEC-M13)
      }
    }
  }
  for (const row of await t.meta.where('key').startsWith(LEGACY.conflictPrefix).toArray()) {
    const c = row.value as { reason?: string; same?: boolean; at?: string; attempt?: Rec };
    const a = c?.attempt;
    if (a && typeof a.unitId === 'string' && typeof a.id === 'string' && c.same !== true) {
      await addEvidenceTx(t, { unitId: a.unitId, recordId: a.id, author: String(a.by ?? ''), reason: c.reason ?? 'duplicate_id', at: c.at ?? new Date().toISOString(), attempt: envelope(a) });
    }
    await t.meta.delete(row.key);
  }
  await holdRefusalsTx(t, unitId);
  await saveUnitStateTx(st, t);
  return st;
}
/**
 * Inside a transaction: refused entries that only lacked permission become pending again, whole, and held.
 * #26: an entry an older app refused with `org_paused` (it was never stored: the server checks the pause only for ids
 * it does not hold) becomes pending again and held until the organisation is active, but only when it is sure to be
 * the entry as it was written (`intactRefusal`), it was not reversed on this device, and the same entry was not
 * entered again later (`enteredAgain`). Anything else stays refused and listed; nothing missing is filled in. Each
 * one is checked once (`reconcileCheckedAt`).
 */
export async function holdRefusalsTx(t: Tables, unitId: string): Promise<number> {
  const n = await t.records.where('sync').equals('rejected').filter((r) => r.unitId === unitId && HOLD_REASONS.has(r.rejectReason ?? '')).modify((r) => {
    r.held = r.rejectReason as Rec['held']; r.heldUnder = 'refused'; r.sync = 'pending'; delete r.rejectReason;
  });
  const paused = await t.records.where('sync').equals('rejected').filter((r) => r.unitId === unitId && r.rejectReason === PAUSE_REASON && !r.reconcileCheckedAt).toArray();
  if (!paused.length) return n;
  const unit = await t.records.where('unitId').equals(unitId).toArray();
  const reversed = new Set(unit.filter((r) => r.type === 'reversal' && r.sync !== 'rejected').map((r) => (r.payload as { targetId?: string })?.targetId));
  let m = 0;
  for (const r of paused) {
    if (intactRefusal(r) && !reversed.has(r.id) && !enteredAgain(r, unit)) {
      const { rejectReason: _r, reconcileCheckedAt: _c, ...rest } = r;
      await t.records.put({ ...rest, sync: 'pending', held: PAUSE_REASON, heldUnder: 'refused' });
      m += 1;
    } else {
      await t.records.put({ ...r, reconcileCheckedAt: new Date().toISOString() });
    }
  }
  return n + m;
}
/**
 * #26: a refused copy is the entry as written only when nothing could have been removed from it. Before #26 the app
 * removed PIN fields and hidden prices from refused copies, always all of a type's fields at once. So a type with no
 * such field is whole, and a copy that still has at least one of them was never stripped. A copy with none of them
 * may have lost an amount (an order's price, a carpet's cost) and is never sent again.
 */
export function intactRefusal(r: Rec): boolean {
  if (!isObj(r.payload)) return false;
  const fields = strippableFields(r.type);
  return fields.length === 0 || fields.some((k) => (r.payload as Record<string, unknown>)[k] !== undefined);
}
/** Free-text and generated fields left out when deciding whether an entry was entered again. */
const REENTRY_IGNORED = new Set(['entityId', 'note', 'notes', 'accessCode']);
const reentryKey = (r: Rec) => canonicalJson({ type: r.type, payload: isObj(r.payload) ? Object.fromEntries(Object.entries(r.payload).filter(([k]) => !REENTRY_IGNORED.has(k))) : r.payload });
/**
 * #26: the user entered the same thing again after it was refused (same type and content, a later time; for entries
 * of a day, the same day). Sending the refused one too would count it twice, for example an advance paid out once.
 */
function enteredAgain(r: Rec, unit: Rec[]): boolean {
  const key = reentryKey(r);
  return unit.some((x) => x.id !== r.id && x.type === r.type && x.sync !== 'rejected' && x.at > r.at && (isObj(r.payload) && 'entityId' in r.payload ? true : x.day === r.day) && reentryKey(x) === key);
}
async function ensureUnitStateTx(unitId: string): Promise<UnitSyncState> {
  const st = (await db.meta.get(unitStateKey(unitId)))?.value as { v?: number } | undefined;
  if (st?.v === 2 && !(await db.meta.get(LEGACY.cursor))) { await holdRefusalsTx(dbTables(), unitId); return st as UnitSyncState; }
  return migrateUnitStateTx(dbTables(), unitId);
}
export async function ensureUnitState(unitId: string): Promise<UnitSyncState> {
  return db.transaction('rw', db.records, db.meta, () => ensureUnitStateTx(unitId));
}
/** What the device is still checking: `incomplete` history (a scan to prove it), or `prices` (a scan to bring them back). */
export function recoveryOf(st: UnitSyncState | undefined): RecoveryKind | null {
  if (!st || !st.complete) return 'incomplete';
  return st.scan ? 'prices' : null;
}

// ---------------- view changes (never delete) ----------------
/**
 * Inside a transaction: the unit's state after a change to `view`. Nothing is deleted.
 * - A view that hides more (or an unknown one replaced by one that hides): protected fields are removed in place from
 *   every copy that is not an unsent entry (stored copies, refused entries, evidence). Unsent entries are never touched.
 * - A view that shows more: a scan from 0 replaces stored copies so the prices come back; until it ends, `recoveryOf`
 *   says `prices` and edits of priced records wait (domain/recovery.ts).
 * - `server` changes come from an answer and raise the epoch, so answers asked under the old view are dropped.
 *   `expected` changes come from a login on this device (the server has not answered yet) and only ever hide more,
 *   or schedule the scan.
 */
export async function changeViewTx(unitId: string, st: UnitSyncState, view: SyncView, source: 'server' | 'expected'): Promise<UnitSyncState> {
  const before = st.view;
  if (before && sameView(before, view)) return st;
  if (source === 'expected' && before && !before.seePrices && view.seePrices && st.scan) return st; // a scan is already due
  const hidesMore = !view.seePrices && (before === null || before.seePrices);
  const showsMore = view.seePrices && (before === null || !before.seePrices);
  const out: UnitSyncState = { ...st };
  if (hidesMore) {
    const keysFor = (type: string) => hiddenKeys(type, view);
    await db.records.where('unitId').equals(unitId).filter((r) => r.sync !== 'pending' && carriesProtected(r.type, r.payload)).modify((r) => {
      r.payload = withoutKeys(r, keysFor(r.type)).payload;
    });
    await scrubEvidence(unitId, view);
    if (out.scan?.reason === 'prices') out.scan = null;
  }
  if (showsMore) out.scan = { next: 0, reason: out.complete ? 'prices' : 'verify' };
  if (source === 'server' || hidesMore) out.view = { seePrices: view.seePrices };
  if (source === 'server') out.epoch = st.epoch + 1;
  return out;
}

// ---------------- held entries (R3-01) ----------------
/**
 * What the current login may send, from the server's last view, the latest unit setting on this device and (#26) the
 * organisation's status from the last answer.
 */
export interface PushPolicy { role: Role | null; seePrices: boolean; addEntries: boolean; stamp: string; org: OrgInfo['status'] | null }
export function pushPolicy(role: Role | null, st: UnitSyncState | undefined, setting: { at: string; payload: SettingP } | undefined, org: OrgInfo['status'] | null = null): PushPolicy {
  const perms: Partial<OperatorPerms> = setting?.payload?.operatorPerms ?? {};
  const owner = role === 'owner';
  return {
    role,
    seePrices: owner || (st?.view?.seePrices !== false && perms.seePrices !== false),
    addEntries: owner || perms.addEntries !== false,
    stamp: `${setting?.at ?? ''}|${st?.view ? Number(st.view.seePrices) : '-'}`,
    org,
  };
}
/** #26: the organisation's status as this device last heard it (`bunkar.org`, kept for offline use), or null. */
export async function knownOrgStatus(): Promise<OrgInfo['status'] | null> {
  const v = (await db.meta.get('bunkar.org'))?.value as Partial<OrgInfo> | undefined;
  return v?.status === 'active' || v?.status === 'paused' || v?.status === 'invited' ? v.status : null;
}
/**
 * Why this unsent entry is held instead of sent, or null.
 * - #26: while this device knows the organisation is paused, every login's entries wait (the server would refuse
 *   them). An entry the server refused as paused waits until the status this device knows changes.
 * - The owner, and a device with no login yet (bootstrap), are never held for permissions. An entry the server
 *   refused for lack of permission stays held until the setting or the view changes.
 */
export function holdReason(r: Rec, p: PushPolicy): Rec['held'] | null {
  if (p.org === 'paused') return PAUSE_REASON;
  if (r.held === PAUSE_REASON && r.heldUnder === orgStamp(p.org)) return PAUSE_REASON;
  if (!p.role || p.role === 'owner') return null;
  if (r.held && r.held !== PAUSE_REASON && r.heldUnder === p.stamp) return r.held; // refused by the server under these exact rules: wait for a change
  if (!p.addEntries) return 'forbidden_permission';
  if (!p.seePrices && carriesProtected(r.type, r.payload)) return 'forbidden_price';
  return null;
}
/** What an entry held for `why` is held under. */
export const holdStamp = (why: NonNullable<Rec['held']>, p: PushPolicy) => (why === PAUSE_REASON ? orgStamp(p.org) : p.stamp);
/** Unsent entries of another login than `userId` that carry protected fields (they block a switch to a non-owner). */
export async function protectedUnsentOfOthers(unitId: string, userId: string | null): Promise<number> {
  return db.records.where('sync').equals('pending').filter((r) => r.unitId === unitId && r.by !== userId && carriesProtected(r.type, r.payload)).count();
}
/** Latest `setting` record of the unit on this device (its `at` stamps held entries). */
export async function latestSettingRec(unitId: string): Promise<{ at: string; payload: SettingP } | undefined> {
  let best: Rec | undefined;
  for (const r of await db.records.where('type').equals('setting').toArray()) if (r.unitId === unitId && r.sync !== 'rejected' && (!best || r.at > best.at)) best = r;
  return best ? { at: best.at, payload: best.payload as SettingP } : undefined;
}

// ---------------- evidence (append-only) ----------------
/**
 * Inside a transaction: keep one attempt. Rows are never changed by an answer; a row with the same author, reason
 * and content already kept means nothing is added. Each row has its own random key, so two different attempts are
 * never merged into one. Returns true when a row was added.
 */
async function addEvidenceTx(t: Tables, e: SyncEvidence): Promise<boolean> {
  const prefix = evidencePrefix(e.unitId, e.recordId);
  const c = canonicalJson(e.attempt);
  for (const row of await t.meta.where('key').startsWith(prefix).toArray()) {
    const v = row.value as SyncEvidence;
    if (v.author === e.author && v.reason === e.reason && canonicalJson(v.attempt) === c) return false;
  }
  await t.meta.put({ key: prefix + uuid(), value: e });
  return true;
}
export const addEvidence = (e: SyncEvidence) => addEvidenceTx(dbTables(), e);
/** Inside a transaction: remove fields the new view hides from every evidence row of the unit (privacy first). */
export async function scrubEvidence(unitId: string, view: SyncView): Promise<void> {
  for (const row of await db.meta.where('key').startsWith(evidencePrefix(unitId)).toArray()) {
    const v = row.value as SyncEvidence;
    const attempt = withoutKeys(v.attempt as Rec, hiddenKeys(v.attempt.type, view));
    if (attempt !== v.attempt) await db.meta.put({ key: row.key, value: { ...v, attempt } });
  }
}
export async function listEvidence(unitId: string): Promise<SyncEvidence[]> {
  return (await db.meta.where('key').startsWith(evidencePrefix(unitId)).toArray()).map((r) => r.value as SyncEvidence);
}
/**
 * The refusal reason per record that this login may see: rows of the attempt's author, or every row for the owner.
 * The latest row wins when there are several.
 */
export function evidenceReasons(rows: SyncEvidence[], userId: string | null, role: string | null): Map<string, string> {
  const out = new Map<string, string>();
  for (const e of [...rows].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))) if (role === 'owner' || (userId !== null && e.author === userId)) out.set(e.recordId, e.reason);
  return out;
}

// ---------------- the identity this tab runs as ----------------
/** Inside a transaction: is the active identity the one this tab is bound to? */
export async function tabIsCurrent(by: string, unitId: string): Promise<boolean> {
  const id = await readIdentity();
  return Boolean(id && id.gen === getTabBinding() && id.userId === by && id.unitId === unitId);
}
