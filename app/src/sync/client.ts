// Bunkar MVP — local-first sync client (copied from BunkarOS; device binding removed).
// Pushes pending records (+ their pending photos) and pulls server records on a
// 30 s timer / online event / explicit syncNow(). Never throws to the UI.
//
// Contracts:
//  - `db` from '../db/db' (Dexie): tables `records` (index `sync`, `day`, `at`),
//    `photos` (index `sync`), `meta` (keyed by `key`).
//  - unit credentials live in meta 'bunkar.unit' {unitId, unitKey}; pull cursor
//    in meta 'cursor'; unit registration flag in meta 'unitRegistered'.
//  - per-user auth token lives in meta 'bunkar.auth' {token, exp, userId}.
//  - server rules may reject a record → mark it sync:'rejected' + rejectReason.
//
// AUTH (C1/H1): once a unit has user records, /api/sync requires a valid Bearer
// token derived from a server-side PIN verification. The client requests a token
// at login when online (requestToken). Offline login works locally; sync then
// reports authState 'needs_login' until the next online login. A 401 'needs_login'
// from the server also flips authState to 'needs_login' and drops the stale token.
import { useSyncExternalStore } from 'react';
import { db } from '../db/db';
import type { Rec, PhotoRow } from '../db/types';
import type { OrgInfo, SyncResponse, SyncStateView, SyncView } from './types';
import {
  addEvidence, canon, captureContext, changeViewTx, ensureUnitState, envelope, hiddenKeys, holdReason, holdStamp, knownOrgStatus, latestSettingRec,
  liveState, orgStamp, pushPolicy, readIdentity, readUnitState, recoveryOf, sameView, storedCopy, saveUnitStateTx, withoutKeys,
  HOLD_REASONS, PAUSE_REASON, type PushPolicy, type Stale, type SyncContext,
} from './state';
import { getDeviceId } from '../lib/session-store';
import { setOnLocalWrite } from '../db/repo';
import { setRemotePhotoLoader } from '../db/photos';

const PUSH_BATCH = 200;
const PULL_LIMIT = 500; // == server PULL_LIMIT (routes.mjs)
const INTERVAL_MS = 30_000;
const BACKOFF_BASE_MS = 2_000;
const BACKOFF_MAX_MS = 5 * 60_000;

const AUTH_META_KEY = 'bunkar.auth';

const isBrowser = typeof window !== 'undefined';

interface AuthMeta {
  token: string;
  exp: number;
  userId: string;
}

/** Result of a token request. `reason` disambiguates a failure for the UI (SPEC-M11). */
export interface TokenResult {
  ok: boolean;
  /** wrong_pin = server said 401; rate_limited = 429; network = no answer; needs_login = no unit key / bad reply. */
  reason?: 'wrong_pin' | 'rate_limited' | 'network' | 'needs_login';
}

/**
 * Resolve this device's stable id. In the browser it comes from the localStorage
 * key `bunkar.device` (via session-store). In non-DOM contexts (tests, SSR)
 * localStorage is absent, so fall back to a per-process stable id so a device id
 * is always sent (the server requires 8..80 chars).
 */
let fallbackDeviceId: string | null = null;
function resolveDeviceId(): string {
  try {
    return getDeviceId();
  } catch {
    if (!fallbackDeviceId) {
      fallbackDeviceId =
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `dev-${Math.random().toString(36).slice(2)}-${Date.now()}`;
    }
    return fallbackDeviceId;
  }
}

// ---------------- observable state ----------------
let state: SyncStateView = {
  pending: 0,
  lastSyncAt: null,
  online: isBrowser && typeof navigator !== 'undefined' ? navigator.onLine : true,
  error: null,
  syncing: false,
  authState: 'ok',
};
const listeners = new Set<() => void>();
/** #27: set during a cycle when a pull or a photo upload got no usable answer; the cycle then did not finish. */
let cycleIncomplete = false;

function setState(patch: Partial<SyncStateView>): void {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function getSyncState(): SyncStateView {
  return state;
}

/** React hook: subscribe to sync state via useSyncExternalStore. */
export function useSyncState(): SyncStateView {
  return useSyncExternalStore(subscribe, getSyncState, getSyncState);
}

// ---------------- meta helpers ----------------
async function metaGet<T>(key: string): Promise<T | undefined> {
  const row = await db.meta.get(key);
  return row ? (row.value as T) : undefined;
}

async function metaSet(key: string, value: unknown): Promise<void> {
  await db.meta.put({ key, value });
}

async function metaDel(key: string): Promise<void> {
  await db.meta.delete(key);
}

async function credentials(): Promise<{ unitId: string; unitKey: string } | null> {
  // Foundation stores credentials as one object under 'bunkar.unit'; legacy flat keys are a fallback.
  const unit = await metaGet<{ unitId?: string; unitKey?: string; unitName?: string }>('bunkar.unit');
  const unitId = unit?.unitId ?? (await metaGet<string>('unitId'));
  const unitKey = unit?.unitKey ?? (await metaGet<string>('unitKey'));
  if (!unitId || !unitKey) return null;
  return { unitId, unitKey };
}

async function unitDisplayName(fallback: string): Promise<string> {
  const unit = await metaGet<{ unitName?: string }>('bunkar.unit');
  return unit?.unitName || (await metaGet<string>('unitName')) || fallback;
}

// ---------------- auth token ----------------
/** Read a non-expired stored token, or null. Expired/missing → null. */
async function storedToken(): Promise<AuthMeta | null> {
  const auth = await metaGet<AuthMeta>(AUTH_META_KEY);
  if (!auth || typeof auth.token !== 'string') return null;
  if (typeof auth.exp === 'number' && Date.now() >= auth.exp) return null;
  return auth;
}

async function clearToken(): Promise<void> {
  await metaDel(AUTH_META_KEY);
}

/**
 * Request a per-user Bearer token from the server (PIN verified server-side with
 * the same PBKDF2 params as app/src/lib/pin.ts). Sends this device's id so the
 * server can bind / takeover / refuse per SPEC-014. Called by the login flow
 * when online. On success stores {token, exp, userId} under meta 'bunkar.auth'
 * and sets authState 'ok'. On a 409 device_bound returns {ok:false,
 * reason:'device_bound', boundAt} WITHOUT starting a session or storing a token.
 * On any other failure returns {ok:false, reason:'needs_login'} and leaves
 * authState 'needs_login' (login still works locally and offline).
 */
export async function requestToken(unitId: string, userId: string, pin: string): Promise<TokenResult> {
  const creds = await credentials();
  const unitKey = creds?.unitKey;
  if (!unitKey) {
    setState({ authState: 'needs_login' });
    return { ok: false, reason: 'needs_login' };
  }
  const deviceId = resolveDeviceId();
  try {
    const res = await fetch('/api/auth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ unitId, unitKey, userId, pin, deviceId }),
    });
    if (!res.ok) {
      setState({ authState: 'needs_login' });
      if (res.status === 401) return { ok: false, reason: 'wrong_pin' };
      if (res.status === 429) return { ok: false, reason: 'rate_limited' };
      return { ok: false, reason: 'needs_login' };
    }
    const data = (await res.json()) as { token?: string; exp?: number };
    if (!data.token || typeof data.exp !== 'number') {
      setState({ authState: 'needs_login' });
      return { ok: false, reason: 'needs_login' };
    }
    await metaSet(AUTH_META_KEY, { token: data.token, exp: data.exp, userId } satisfies AuthMeta);
    setState({ authState: 'ok', error: null });
    return { ok: true };
  } catch {
    // Offline / network error: the caller may fall back to this phone's own PIN check.
    setState({ authState: 'needs_login' });
    return { ok: false, reason: 'network' };
  }
}

/** Drop the stored token (e.g. on logout). Sync will report needs_login next cycle. */
export async function clearAuthToken(): Promise<void> {
  await clearToken();
  setState({ authState: 'needs_login' });
}

/**
 * Authenticated fetch for owner-only server APIs (e.g. /api/devices). Attaches
 * the unit headers + the current Bearer token. Returns the raw Response (callers
 * handle status). Throws if credentials or a token are missing (caller is online
 * + logged in). Owned by the sync module so feature code never re-implements auth.
 */
export async function authedFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const creds = await credentials();
  if (!creds) throw new Error('no_credentials');
  const auth = await storedToken();
  const headers: Record<string, string> = {
    'x-unit-id': creds.unitId,
    'x-unit-key': creds.unitKey,
    ...((init.headers as Record<string, string>) ?? {}),
  };
  if (auth?.token) headers['Authorization'] = `Bearer ${auth.token}`;
  return fetch(path, { ...init, headers });
}

/**
 * Bootstrap the login screen on a freshly-joined device (two-device scenario).
 * A device that joined with the unit code + key holds no per-user token and its
 * local IndexedDB is empty, so `listLoginUsers` returns nothing and the user can
 * never pick an identity to log in with. This performs a unit-key-only,
 * token-less pull restricted to `user` records (the server permits exactly this
 * when the unit already has users — see server/routes.mjs handleSync bootstrap)
 * and stores any returned `user` records locally as `synced` so the login screen
 * can render. It does NOT advance the main pull `cursor` (the post-login full
 * sync re-pulls everything from `since:0`, idempotent by id). Never throws.
 *
 * @returns the number of `user` records now available locally for this unit.
 */
export async function bootstrapUsers(): Promise<number> {
  const creds = await credentials();
  if (!creds) return 0;
  if (isBrowser && typeof navigator !== 'undefined' && !navigator.onLine) return 0;
  try {
    const res = await fetch('/api/sync', {
      method: 'POST',
      headers: authHeaders(creds.unitId, creds.unitKey),
      body: JSON.stringify({ records: [], since: 0, limit: PULL_LIMIT }),
    });
    if (res.status === 426) { await markOutdated(); return 0; }
    if (!res.ok) return 0;
    const data = (await res.json()) as SyncResponse;
    if ((await credentials())?.unitId !== creds.unitId) return 0; // #24: the device joined another unit meanwhile
    await applyOrg(data.org);
    let count = 0;
    for (const incoming of data.records) {
      if (incoming.type !== 'user' || incoming.unitId !== creds.unitId) continue;
      const local = await db.records.get(incoming.id);
      if (!local) await db.records.put(storedCopy(incoming, { seePrices: false }));
      count += 1;
    }
    return count;
  } catch {
    // Offline / network error: login users simply remain whatever is local.
    return 0;
  }
}

function authHeaders(unitId: string, unitKey: string, token?: string): HeadersInit {
  const h: Record<string, string> = {
    'x-unit-id': unitId,
    'x-unit-key': unitKey,
    'Content-Type': 'application/json',
    'x-sync-protocol': '2', // #24: the server refuses sync from app versions before this protocol (426)
  };
  if (token) h['Authorization'] = `Bearer ${token}`;
  return h;
}

// ---------------- pending count ----------------
/** #27: the end of the last finished sync cycle of a unit on this device. */
const lastSyncKey = (unitId: string) => `sync.last|${encodeURIComponent(unitId)}`;
async function refreshPending(): Promise<void> {
  try {
    // #24: only this unit's entries (a device that joined another unit keeps the old unit's entries apart).
    const unitId = (await credentials())?.unitId;
    const rows = unitId ? await db.records.where('sync').equals('pending').filter((r) => r.unitId === unitId).toArray() : [];
    const st = unitId ? await readUnitState(unitId) : undefined;
    const last = unitId ? ((await metaGet<string>(lastSyncKey(unitId))) ?? null) : null;
    // #24: held entries are counted apart (they wait for a permission); recovery is shown before any network check.
    // #26: entries waiting for the organisation are counted apart from those.
    setState({
      pending: rows.filter((r) => !r.held).length, held: rows.filter((r) => r.held && r.held !== PAUSE_REASON).length,
      paused: rows.filter((r) => r.held === PAUSE_REASON).length, lastSyncAt: last,
      recovery: unitId ? recoveryOf(st) : null, resyncing: Boolean(unitId && recoveryOf(st)),
    });
  } catch {
    /* ignore — db may not be ready */
  }
}

// ---------------- unit registration ----------------
/** Register the unit on the server once (idempotent). Safe to call repeatedly. */
export async function registerUnitIfNeeded(): Promise<void> {
  try {
    const already = await metaGet<boolean>('unitRegistered');
    if (already) return;
    const creds = await credentials();
    if (!creds) return;
    const name = await unitDisplayName(creds.unitId);
    const res = await fetch('/api/units', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ unitId: creds.unitId, unitKey: creds.unitKey, name }),
    });
    if (res.ok) await metaSet('unitRegistered', true);
  } catch {
    /* offline — try again next cycle */
  }
}

// 401 from the server during a sync cycle.
class NeedsLoginError extends Error {
  constructor() {
    super('needs_login');
    this.name = 'NeedsLoginError';
  }
}

async function throwFor401(_res: Response): Promise<never> {
  throw new NeedsLoginError();
}

// #24 (review round 4): 426 from the server: this app version is too old to sync. Nothing of the request was read or
// written by the server and nothing of it is applied here: entries stay pending. The state is kept in meta, so it
// shows again after a restart (also offline), until a sync succeeds. The app never reloads itself because of it.
class ClientOutdatedError extends Error {
  constructor() { super('client_outdated'); this.name = 'ClientOutdatedError'; }
}
const OUTDATED_KEY = 'sync.outdated';
async function markOutdated(): Promise<void> {
  await metaSet(OUTDATED_KEY, { at: new Date().toISOString() });
  setState({ outdated: true });
}
async function clearOutdated(): Promise<void> {
  if (!state.outdated && !(await metaGet(OUTDATED_KEY))) return;
  await metaDel(OUTDATED_KEY);
  setState({ outdated: false });
}
/** Show a refused-version state remembered from an earlier start. */
export async function loadOutdated(): Promise<void> {
  if (await metaGet(OUTDATED_KEY)) setState({ outdated: true });
}
/** A newer version's service worker is active, but this screen has unsaved input: offer the reload instead of doing it. */
export function setUpdateReady(): void { setState({ updateReady: true }); }

// ---------------- push ----------------
/**
 * Upload EVERY pending photo of this unit — not only the ones referenced by the batch
 * being pushed. A photo whose upload failed earlier (patchy network) or one referenced
 * only from a payload field (e.g. a weaver's avatar) must still reach the server on a
 * later sync; otherwise it stays 'pending' forever and other phones never see it.
 * Network errors propagate (syncNow backs off and retries); a photo the server can never
 * accept (413 too large / 415 wrong type) is marked 'rejected' instead of retried forever.
 */
async function pushPendingPhotos(creds: { unitId: string; unitKey: string }, token?: string): Promise<void> {
  const pending: PhotoRow[] = await db.photos.where('sync').equals('pending').toArray();
  for (const photo of pending) {
    if (photo.unitId && photo.unitId !== creds.unitId) continue;
    const headers: Record<string, string> = { 'x-unit-id': creds.unitId, 'x-unit-key': creds.unitKey, 'Content-Type': photo.mime };
    if (token) headers['Authorization'] = `Bearer ${token}`; // SPEC-M11: photos need a user login
    const res = await fetch(`/api/photos/${encodeURIComponent(photo.id)}`, {
      method: 'PUT',
      headers,
      body: photo.blob,
    });
    if (res.ok) await db.photos.update(photo.id, { sync: 'synced' });
    // 413 too large / 415 wrong type / 409 id owned by another unit or already stored with other bytes (SPEC-M16 §6):
    // the server will never accept this upload, so stop retrying it.
    else if (res.status === 409 || res.status === 413 || res.status === 415) await db.photos.update(photo.id, { sync: 'rejected' });
    // #27: anything else (a server error, a login problem) leaves the photo waiting and this cycle unfinished.
    else cycleIncomplete = true;
  }
}

/** #24: what one push or pull led to. */
type Outcome = 'applied' | Stale;

/**
 * Push one batch of this unit's pending entries and apply the answer (applyAnswer). With a token, only the token
 * holder's entries go: another user's entries wait for their author (the server refuses a forged author). Entries of
 * another unit never go with this unit's key. Entries the current permissions do not allow are held, whole, and not
 * sent (R3-01): they go when the permission returns.
 */
async function pushPending(
  creds: { unitId: string; unitKey: string },
  token: string | undefined,
  authorId?: string,
): Promise<{ data: SyncResponse; ctx: SyncContext; outcome: Outcome; sent: number }> {
  const ctx = await captureContext(creds.unitId);
  const identity = await readIdentity();
  const policy = pushPolicy(token && identity && identity.userId === authorId ? identity.role : null, await readUnitState(creds.unitId), await latestSettingRec(creds.unitId), await knownOrgStatus());
  // Push in the order the entries were written. The index returns them by random id, and the server applies a
  // batch in order: an unlock must come before the reversal it allows, a reversal before the payment that replaces it.
  const allPending: Rec[] = (await db.records.where('sync').equals('pending').toArray())
    .filter((r) => r.unitId === creds.unitId)
    .sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  const mine = authorId ? allPending.filter((r) => r.by === authorId) : allPending;
  await markHeld(ctx, mine, policy);
  const pending = mine.filter((r) => !holdReason(r, policy)).slice(0, PUSH_BATCH);

  const res = await fetch('/api/sync', {
    method: 'POST',
    headers: authHeaders(creds.unitId, creds.unitKey, token),
    body: JSON.stringify({ records: pending.map(outbound), since: ctx.cursor }),
  });
  if (res.status === 401) await throwFor401(res);
  if (res.status === 426) throw new ClientOutdatedError();
  if (!res.ok) throw new Error(`sync_http_${res.status}`);
  const data = (await res.json()) as SyncResponse;
  await applyOrgFor(ctx, data.org);
  return { data, ctx, outcome: await applyAnswer(ctx, pending, data, policy), sent: pending.length };
}
/** Held entries of this author that the current permissions would now let go. */
async function releasableHeld(unitId: string, token: string | undefined, authorId: string): Promise<boolean> {
  const identity = await readIdentity();
  const policy = pushPolicy(token && identity && identity.userId === authorId ? identity.role : null, await readUnitState(unitId), await latestSettingRec(unitId), await knownOrgStatus());
  const held = (await db.records.where('sync').equals('pending').toArray()).filter((r) => r.unitId === unitId && r.by === authorId && r.held);
  return held.some((r) => !holdReason(r, policy));
}
/** An entry as it is sent: device-only bookkeeping (held marks) stays on the device. */
function outbound(r: Rec): Rec {
  const { held: _h, heldUnder: _u, ...rest } = r;
  return rest;
}
/** Set or clear held marks in one transaction, only on entries still pending and unchanged. */
async function markHeld(ctx: SyncContext, entries: Rec[], policy: PushPolicy): Promise<void> {
  const changes = entries.map((r) => [r, holdReason(r, policy)] as const).filter(([r, why]) => (r.held ?? null) !== (why ?? null) || (why && r.heldUnder !== holdStamp(why, policy)));
  if (!changes.length) return;
  await db.transaction('rw', db.records, db.meta, async () => {
    if (typeof (await liveState(ctx)) === 'string') return;
    for (const [r, why] of changes) {
      const local = await db.records.get(r.id);
      if (!local || local.sync !== 'pending' || canon(local) !== canon(r)) continue;
      if (why) await db.records.put({ ...local, held: why, heldUnder: holdStamp(why, policy) });
      else { const { held: _h, heldUnder: _u, ...rest } = local; await db.records.put(rest as Rec); }
    }
  });
}

// ---------------- PIN hashes (SPEC-M11) ----------------
/** Remove pinHash/pinSalt from one local `user` record once the server holds it. */
async function stripPinLocal(id: string): Promise<void> {
  const r = await db.records.get(id);
  if (!r || r.type !== 'user') return;
  const p = r.payload as Record<string, unknown>;
  if (!('pinHash' in p) && !('pinSalt' in p)) return;
  const { pinHash: _h, pinSalt: _s, ...rest } = p;
  await db.records.update(id, { payload: rest });
}
const SCRUB_KEY = 'scrub.pin.v1';
/**
 * One-time clean-up for phones that pulled PIN hashes before SPEC-M11: strip them from every
 * synced `user` record. Pending ones keep them (the server still needs them). Returns how many changed.
 */
export async function scrubPinHashes(): Promise<number> {
  if (await metaGet<boolean>(SCRUB_KEY)) return 0;
  const users = await db.records.where('type').equals('user').toArray();
  let n = 0;
  for (const r of users) {
    if (r.sync === 'pending') continue;
    const p = r.payload as Record<string, unknown>;
    if (!('pinHash' in p) && !('pinSalt' in p)) continue;
    await stripPinLocal(r.id); n += 1;
  }
  await metaSet(SCRUB_KEY, true);
  return n;
}

// ---------------- organisation (SPEC-M18) ----------------
const ORG_KEY = 'bunkar.org';
/** Keep the platform's word on industry, modules and status; the screens follow it. */
export async function applyOrg(org: OrgInfo | undefined): Promise<void> {
  if (!org || typeof org.industry !== 'string' || !org.modules) return;
  // #26: what is stored decides (another tab, or a test, may have changed it); the pause holds entries by it.
  const stored = await metaGet<OrgInfo>(ORG_KEY);
  if (!stored || JSON.stringify(stored) !== JSON.stringify(org)) await metaSet(ORG_KEY, org);
  if (!state.org || JSON.stringify(state.org) !== JSON.stringify(org)) setState({ org });
}
/** #24: apply the organisation from an answer only while the device is still on the unit it was asked for. */
async function applyOrgFor(ctx: SyncContext, org: OrgInfo | undefined): Promise<void> {
  if ((await credentials())?.unitId !== ctx.unitId) return;
  await applyOrg(org);
}
/** Load the last known organisation (offline start). */
export async function loadOrg(): Promise<void> {
  const org = await metaGet<OrgInfo>(ORG_KEY);
  if (org && !state.org) setState({ org });
}

// ---------------- applying answers (#24) ----------------
const now = () => new Date().toISOString();
/** Inside a transaction: the server's copy replaces a stored one; a refused copy that differs is kept as evidence. Unsent copies are left to their push answer. */
async function adoptInTx(unitId: string, incoming: Rec, view: SyncView): Promise<void> {
  if (incoming?.unitId !== unitId || typeof incoming.id !== 'string') return;
  const local = await db.records.get(incoming.id);
  if (local && local.unitId !== unitId) return;
  const copy = storedCopy(incoming, view);
  if (!local || local.sync === 'synced') { await db.records.put(copy); return; }
  if (local.sync === 'rejected') {
    const attempt = envelope(withoutKeys(local, hiddenKeys(local.type, view)));
    if (canon(attempt) !== canon(copy)) await addEvidence({ unitId, recordId: local.id, author: String(local.by), reason: local.rejectReason ?? 'duplicate_id', at: now(), attempt });
    await db.records.put(copy);
  }
}

/**
 * Apply a push or pull answer in one IndexedDB transaction, and only while the context it was requested under still
 * holds (same unit, same active identity and token user, same epoch): otherwise nothing is applied and entries stay
 * pending.
 * - A new view in the answer is applied first, in the same transaction, without deleting anything (changeViewTx):
 *   hidden fields are stripped in place, or a scan is scheduled to bring prices back. The epoch goes up, so answers
 *   asked under the old view are dropped. The answer's own records are already in the new view.
 * - `known` (the server's copies of what was pushed) replace this device's copies: an accepted replay never leaves a
 *   different local copy marked synced. A refused attempt that differs is kept as evidence (append-only).
 * - A refusal for lack of permission (`forbidden_price`, `forbidden_permission`) keeps the whole entry pending and
 *   held (R3-01); nothing of it is removed.
 * - An entry that changed on this device after it was sent is left pending and sent again.
 * - Without `known` (a server before #24), an entry still exactly as sent is marked synced or refused, as before.
 * - The page of records is stored; the cursor moves to the page's end, never back. A page asked from the scan's
 *   position also moves the scan; a short one ends it (history complete, prices back).
 */
async function applyAnswer(ctx: SyncContext, sent: Rec[], data: SyncResponse, policy?: PushPolicy, since = ctx.cursor): Promise<Outcome> {
  return db.transaction('rw', db.records, db.meta, async () => {
    let st = await liveState(ctx);
    if (typeof st === 'string') return st;
    if (data.view && (!st.view || !sameView(st.view, data.view))) st = await changeViewTx(ctx.unitId, st, data.view, 'server');
    // A token-less pull carries no view and only users: store them as the most restricted view would.
    const view: SyncView = st.view ?? { seePrices: false };
    const known = new Map((data.known ?? []).filter((r) => r?.unitId === ctx.unitId && typeof r.id === 'string').map((r) => [r.id, r]));
    const sentById = new Map(sent.map((r) => [r.id, r]));
    const seqInPage = new Map(data.records.map((r) => [r.id, r.serverSeq]));
    const stamp = policy ? `${policy.stamp.split('|')[0]}|${Number(view.seePrices)}` : '';
    for (const id of data.accepted ?? []) {
      const s = sentById.get(id); if (!s) continue;
      const local = await db.records.get(id);
      if (local && local.unitId !== ctx.unitId) continue;
      const unchanged = Boolean(local && local.sync === 'pending' && canon(local) === canon(s));
      const k = known.get(id);
      if (k) { if (!local || local.sync !== 'pending' || unchanged) await db.records.put(storedCopy(k, view)); }
      else if (local && unchanged) {
        const seq = seqInPage.get(id);
        await db.records.put({ ...(envelope(withoutKeys(local, hiddenKeys(local.type, view))) as Rec), sync: 'synced', ...(typeof seq === 'number' ? { serverSeq: seq } : {}) });
      }
    }
    for (const { id, reason } of data.rejected ?? []) {
      const s = sentById.get(id); if (!s) continue;
      const local = await db.records.get(id);
      if (local && local.unitId !== ctx.unitId) continue;
      const unchanged = Boolean(local && local.sync === 'pending' && canon(local) === canon(s));
      const k = known.get(id);
      if (HOLD_REASONS.has(reason) && !k) {
        if (local && unchanged) await db.records.put({ ...local, held: reason as Rec['held'], heldUnder: stamp });
        continue;
      }
      // #26: the server stores nothing while the organisation is not active; it decides this only for ids it does not
      // hold, and the answer's `org` comes from the same locked row. Kept whole until the status this device knows changes.
      if (reason === PAUSE_REASON && !k) {
        if (local && unchanged) await db.records.put({ ...local, held: PAUSE_REASON, heldUnder: orgStamp(data.org?.status) });
        continue;
      }
      if (k) {
        const copy = storedCopy(k, view);
        const attempt = envelope(withoutKeys(s, hiddenKeys(s.type, view)));
        if (canon(attempt) !== canon(copy)) await addEvidence({ unitId: ctx.unitId, recordId: id, author: String(s.by), reason, at: now(), attempt });
        if (!local || local.sync !== 'pending' || unchanged) await db.records.put(copy);
      } else if (local && unchanged) {
        await db.records.put({ ...(envelope(withoutKeys(local, hiddenKeys(local.type, view))) as Rec), sync: 'rejected', rejectReason: reason });
      }
    }
    for (const incoming of data.records) await adoptInTx(ctx.unitId, incoming, view);
    if (data.view && typeof data.cursor === 'number') {
      // Every record with since < seq <= end is now stored here.
      const end = Math.max(since, data.cursor);
      if (st.scan && st.scan.next === since) {
        st = { ...st, scan: { ...st.scan, next: end } };
        if (data.records.length < PULL_LIMIT) st = { ...st, scan: null, complete: true }; // the whole stream from 0
      }
      let cursor = st.cursor;
      if (since <= cursor) cursor = Math.max(cursor, end);           // contiguous with what the cursor covers
      if (st.scan && st.scan.next > cursor) cursor = st.scan.next;  // the scan has passed the cursor
      if (cursor !== st.cursor) st = { ...st, cursor };
    }
    await saveUnitStateTx(st);
    return 'applied';
  });
}

/** Refusals that mean "this id is already stored": the server may hold its own copy of the entry. */
const KNOWN_ID_REASONS = new Set(['duplicate_id', 'forged_author']);
/**
 * #24: a refused entry whose id the server may hold, but whose server copy this device never received (refused
 * before `known` existed, or by an older server, and behind the cursor). Search for it with a pull from 0 that leaves
 * the cursor alone, page by page, in the current context and view. Only a complete search marks the ids it did not
 * find (`reconcileCheckedAt`), so each is searched once; a search cut off part-way starts again in the next cycle.
 */
async function reconcileRefused(creds: { unitId: string; unitKey: string }, token: string | undefined): Promise<void> {
  if (!token) return;
  const open = (await db.records.where('sync').equals('rejected').toArray())
    .filter((r) => r.unitId === creds.unitId && KNOWN_ID_REASONS.has(r.rejectReason ?? '') && !r.reconcileCheckedAt);
  if (!open.length) return;
  const ctx = await captureContext(creds.unitId);
  if (!ctx.view) return;
  const want = new Set(open.map((r) => r.id));
  let since = 0;
  for (let page = 0; page < 1000 && want.size > 0; page++) {
    const data = await pull(creds, token, since);
    if (!data) return;
    if (!data.view || !sameView(ctx.view, data.view)) return; // the view changed: the next cycle applies it first
    const found = data.records.filter((r) => want.has(r.id));
    const last = data.records.length < PULL_LIMIT;
    const outcome = await db.transaction('rw', db.records, db.meta, async () => {
      const st = await liveState(ctx);
      if (typeof st === 'string') return st;
      for (const r of found) await adoptInTx(ctx.unitId, r, ctx.view!);
      if (last) {
        const at = now();
        for (const id of want) if (!found.some((r) => r.id === id) && (await db.records.get(id))?.sync === 'rejected') await db.records.update(id, { reconcileCheckedAt: at });
      }
      return 'applied' as const;
    });
    if (outcome !== 'applied') return;
    for (const r of found) want.delete(r.id);
    if (last) return;
    since = data.cursor;
  }
}

/** One pull-only request. null: no usable answer (network, server error); 401 throws. */
async function pull(creds: { unitId: string; unitKey: string }, token: string | undefined, since: number): Promise<SyncResponse | null> {
  const res = await fetch('/api/sync', {
    method: 'POST',
    headers: authHeaders(creds.unitId, creds.unitKey, token),
    body: JSON.stringify({ records: [], since, limit: PULL_LIMIT }),
  });
  if (res.status === 401) await throwFor401(res);
  if (res.status === 426) throw new ClientOutdatedError();
  if (!res.ok) { cycleIncomplete = true; return null; } // #27: this cycle did not get every page
  return (await res.json()) as SyncResponse;
}

/**
 * Drain all pages of remote records since the cursor until a short page is returned (H2), each applied under the
 * context it was requested in. An answer from an older epoch is dropped and the page is asked for again; a changed
 * unit or identity ends the cycle.
 */
async function drainPull(creds: { unitId: string; unitKey: string }, token: string | undefined): Promise<Outcome> {
  for (let guard = 0; guard < 100; guard++) {
    const ctx = await captureContext(creds.unitId);
    const data = await pull(creds, token, ctx.cursor);
    if (!data) return 'applied';
    await applyOrgFor(ctx, data.org);
    const outcome = await applyAnswer(ctx, [], data);
    if (outcome === 'stale_identity') return outcome;
    if (outcome === 'stale_epoch') continue;
    if (data.records.length < PULL_LIMIT) return 'applied';
  }
  return 'applied';
}

/**
 * #24: the scan from 0 that proves history complete, or brings prices back after a looser view (UnitSyncState.scan).
 * Each page is applied with its new scan position in one transaction, so a restart continues where it stopped. The
 * cursor is left alone (the scan only ever moves it forward, once it has passed it). Several tabs may scan at once:
 * a page applies only if the scan is still at the position it was asked from.
 */
async function runScan(creds: { unitId: string; unitKey: string }, token: string | undefined): Promise<Outcome> {
  if (!token) return 'applied';
  for (let guard = 0; guard < 1000; guard++) {
    const st = await readUnitState(creds.unitId);
    if (!st?.scan) return 'applied';
    const ctx = await captureContext(creds.unitId);
    const since = st.scan.next;
    const data = await pull(creds, token, since);
    if (!data) return 'applied';
    const outcome = await applyAnswer(ctx, [], data, undefined, since);
    if (outcome === 'stale_identity') return outcome;
  }
  return 'applied';
}

// ---------------- orchestration ----------------
let timer: ReturnType<typeof setTimeout> | null = null;
let running = false;
let backoff = BACKOFF_BASE_MS;
let rerunRequested = false;
let current: Promise<void> | null = null;

/**
 * Run a full sync cycle. Never throws. If a cycle is already running, the caller
 * waits for it and then one more cycle runs, so an entry saved during a sync (and a
 * "Sync now" tap) is always pushed before this promise resolves — instead of the call
 * silently returning while that entry stays pending.
 */
export async function syncNow(): Promise<void> {
  if (running) {
    rerunRequested = true;
    while (running && current) await current;
    return;
  }
  current = (async () => {
    do {
      rerunRequested = false;
      await syncCycle();
    } while (rerunRequested);
  })();
  try { await current; } finally { current = null; }
}

/** One full sync cycle. Never throws. */
async function syncCycle(): Promise<void> {
  if (running) return;
  running = true;
  cycleIncomplete = false;
  setState({ syncing: true });
  try {
    const creds = await credentials();
    if (!creds) {
      setState({ error: null, syncing: false });
      return;
    }
    // #24 (R3-03): this unit's state (made once from older keys) and what it means for the screens, before any
    // network check, so an offline start shows an unfinished check or price refresh and the write limits apply.
    await ensureUnitState(creds.unitId);
    await refreshPending();
    if (isBrowser && typeof navigator !== 'undefined' && !navigator.onLine) {
      setState({ online: false, syncing: false, syncedUnit: null });
      return;
    }

    await registerUnitIfNeeded();

    // Attach a per-user token if we hold a valid one. We do NOT refuse to sync
    // when it is absent: bootstrap (a unit with no server-side user records yet)
    // is accepted with the unit key alone, and the server returns 401
    // 'needs_login' for authenticated writes once the unit has users. That 401
    // is what flips authState → 'needs_login' (handled in catch below).
    const auth = await storedToken();
    const token = auth?.token;

    // Push (may be several batches if a lot is pending). With a token, only this user's records are pushed.
    // Each answer is applied only under the context it was asked in (applyAnswer).
    const authorId = auth?.userId;
    for (let guard = 0; guard < 50; guard++) {
      const { outcome, sent } = await pushPending(creds, token, authorId);
      if (outcome === 'stale_identity') return;          // logout, another user, or another unit: stop here
      if (outcome === 'stale_epoch') break;              // another tab changed the view meanwhile: the next cycle resends
      if (sent < PUSH_BATCH) break;                       // a short batch: nothing more to push
    }

    // H2: drain all remote pages until a short page (independent of pending pushes).
    if ((await drainPull(creds, token)) === 'stale_identity') return;

    // #24: the scan from 0 that proves history complete or brings prices back (resumes where it stopped).
    if ((await runScan(creds, token)) === 'stale_identity') return;

    // #24: refused entries whose server copy this device never received (refused by an older server).
    await reconcileRefused(creds, token);

    // #24 (R3-01): an answer in this cycle may have given the permission back (a new view or setting): send now what
    // was held, instead of in the next cycle.
    if (authorId && (await releasableHeld(creds.unitId, token, authorId))) rerunRequested = true;

    // Photos last: small, critical records (money, wool) never wait behind photo
    // uploads on a slow connection; every still-pending photo is (re)tried each cycle.
    await pushPendingPhotos(creds, token);

    await clearOutdated();
    if (cycleIncomplete) {
      // #27: a pull page or a photo upload got no usable answer. Entries stay as they are; this is not a finished
      // sync, so the badge does not say synced and the last finished time stays.
      backoff = Math.min(backoff * 2, BACKOFF_MAX_MS);
      setState({ online: true, authState: 'ok', error: 'sync_incomplete', syncedUnit: null });
      return;
    }
    backoff = BACKOFF_BASE_MS;
    const at = new Date().toISOString();
    if ((await credentials())?.unitId === creds.unitId) await metaSet(lastSyncKey(creds.unitId), at);
    setState({ online: true, authState: 'ok', error: null, lastSyncAt: at, syncedUnit: creds.unitId });
  } catch (err) {
    if (err instanceof ClientOutdatedError) {
      await markOutdated();
      backoff = Math.min(backoff * 2, BACKOFF_MAX_MS);
      setState({ online: true, error: 'client_outdated', syncedUnit: null });
    } else if (err instanceof NeedsLoginError) {
      // Stale/absent token: drop it and ask the user to log in again when online.
      await clearToken();
      setState({ online: true, authState: 'needs_login', syncedUnit: null });
    } else {
      const message = err instanceof Error ? err.message : 'sync_error';
      backoff = Math.min(backoff * 2, BACKOFF_MAX_MS);
      setState({ error: message, syncedUnit: null });
    }
  } finally {
    await refreshPending();
    setState({ syncing: false });
    running = false;
  }
}

function scheduleNext(delayMs: number): void {
  if (!isBrowser) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(async () => {
    await syncNow();
    // Use backoff after errors, else the steady interval.
    scheduleNext(state.error ? backoff : INTERVAL_MS);
  }, delayMs);
}

let autoStarted = false;
let writeTimer: ReturnType<typeof setTimeout> | null = null;
const WRITE_DEBOUNCE_MS = 800;

/** A local write happened: push soon (debounced so a burst of taps becomes one cycle). */
function syncSoon(): void {
  if (!isBrowser) return;
  if (writeTimer) clearTimeout(writeTimer);
  writeTimer = setTimeout(() => { writeTimer = null; void syncNow(); }, WRITE_DEBOUNCE_MS);
}

/** A photo uploaded by another phone of this unit (SPEC-M15: catalogue photos are seen on every phone). */
async function loadRemotePhoto(id: string): Promise<Blob | null> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;
  const res = await authedFetch(`/api/photos/${encodeURIComponent(id)}`);
  if (!res.ok) return null;
  return res.blob();
}

/** Start automatic syncing: online events + a 30 s loop + soon after every local write. Idempotent. */
export function startAutoSync(): () => void {
  if (!isBrowser || autoStarted) return () => undefined;
  autoStarted = true;
  void loadOrg();
  void loadOutdated();
  setOnLocalWrite(syncSoon);
  setRemotePhotoLoader(loadRemotePhoto);

  const onOnline = () => {
    setState({ online: true });
    void syncNow();
  };
  const onOffline = () => setState({ online: false, syncedUnit: null });

  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);

  void refreshPending(); // #24: recovery state and held count, also offline
  void syncNow();
  scheduleNext(INTERVAL_MS);

  return () => {
    window.removeEventListener('online', onOnline);
    window.removeEventListener('offline', onOffline);
    if (timer) clearTimeout(timer);
    timer = null;
    if (writeTimer) clearTimeout(writeTimer);
    writeTimer = null;
    setOnLocalWrite(null);
    setRemotePhotoLoader(null);
    autoStarted = false;
  };
}
