import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Lang, Role, SettingP, UserP } from '../db/types';
import { db, setMeta, getMeta } from '../db/db';
import { addRecord } from '../db/repo';
import { uuid } from '../domain/ids';
import { hashPin, verifyPin, generateUnitKey } from '../lib/pin';
import { clearStoredSession, getStoredSession, tabWasSwitched } from '../lib/session-store';
import { clearIdentity, latestSettingRec, protectedUnsentOfOthers, readIdentity, switchIdentity } from '../sync/state';
import { leaveForUnit } from './unit-switch';
import { getLang } from '../i18n';
import { setUnitName } from './unit-name';
import { requestToken, clearAuthToken, syncNow } from '../sync';

export interface UnitMeta { unitId: string; unitKey: string; unitName: string; }
export interface SessionUser { id: string; name: string; role: Role; }

interface SessionContextValue {
  user: SessionUser | null;
  role: Role | null;
  unitId: string | null;
  lang: Lang;
  hasUnit: boolean;
  ready: boolean;
  logout: (opts?: { skipSync?: boolean }) => Promise<void>;
  refreshUnit: () => Promise<void>;
  /** #24: this tab was logged in, and another tab of this browser profile has since logged in as someone else or out. */
  switched: boolean;
}
const SessionContext = createContext<SessionContextValue | null>(null);

export async function getUnitMeta(): Promise<UnitMeta | null> {
  return (await getMeta<UnitMeta>('bunkar.unit')) ?? null;
}

export const DEFAULT_SETTINGS: Omit<SettingP, 'unitName' | 'ownerPhone' | 'lang'> = {
  entityId: 'unit',
  workingDaysPerMonth: 26,
  photoRequiredAbovePaise: 200_000,
  holidays: [],
};

/** Create a unit: unit meta + first `setting` + owner `user` (hashed PIN). */
export async function createUnit(input: { unitName: string; ownerName: string; ownerPhone: string; pin: string }) {
  const unitId = uuid();
  const unitKey = generateUnitKey();
  const userId = uuid();
  await setMeta('bunkar.unit', { unitId, unitKey, unitName: input.unitName } satisfies UnitMeta);
  setUnitName(input.unitName);
  const { pinHash, pinSalt } = await hashPin(input.pin);
  const author = { by: userId, role: 'owner' as const, unitId };
  const setting: SettingP = { ...DEFAULT_SETTINGS, unitName: input.unitName, ownerPhone: input.ownerPhone, lang: getLang() };
  await addRecord<SettingP>('setting', setting, { as: author });
  const owner: UserP = { entityId: userId, name: input.ownerName, phone: input.ownerPhone, role: 'owner', pinHash, pinSalt, active: true };
  await addRecord<UserP>('user', owner, { as: author });
  await storePinVerifier(userId, input.pin); // first login on this phone works offline (SPEC-M11)
  return { unitId, unitKey, userId };
}

export async function joinUnit(unitId: string, unitKey: string): Promise<void> {
  await leaveForUnit(unitId);
  await setMeta('bunkar.unit', { unitId, unitKey, unitName: '' } satisfies UnitMeta);
}

/**
 * #24: a session written by a version before #24 (no identity generation) becomes the active identity once, when
 * the device token, if any, belongs to the same user. Otherwise (two tabs had logged in as different users) the
 * token wins only if it matches; else there is no identity and the next login decides.
 */
async function adoptLegacySession(unitId: string | undefined): Promise<void> {
  const raw = localStorage.getItem('bunkar.session');
  if (!raw || !unitId) return;
  let s: { userId?: string; role?: Role; unitId?: string; gen?: number } | null = null;
  try { s = JSON.parse(raw); } catch { s = null; }
  if (!s?.userId || !s.role || s.unitId !== unitId || typeof s.gen === 'number' || (await readIdentity())) return;
  const tokenUser = ((await db.meta.get('bunkar.auth'))?.value as { userId?: string } | undefined)?.userId;
  if (tokenUser && tokenUser !== s.userId) { clearStoredSession(); return; }
  await switchIdentity({ userId: s.userId, role: s.role, unitId }, await expectedView(unitId, s.role));
}

/** Latest active `user` per entityId. */
export async function listLoginUsers(unitId: string): Promise<UserP[]> {
  const recs = await db.records.where('unitId').equals(unitId).toArray();
  const latest = new Map<string, { at: string; p: UserP }>();
  for (const r of recs) {
    if (r.type !== 'user') continue;
    const p = r.payload as UserP;
    const prev = latest.get(p.entityId);
    if (!prev || r.at > prev.at) latest.set(p.entityId, { at: r.at, p });
  }
  return [...latest.values()].map((v) => v.p).filter((u) => u.active);
}

// ---------- per-user lockout (escalating, persisted in IndexedDB meta) ----------
const MAX_ATTEMPTS = 5;
const LADDER_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000];
interface UserLock { attempts: number; until: number; rounds: number; }
const lockMirror = new Map<string, UserLock>();
let lastAttemptUserId: string | null = null;
const emptyLock = (): UserLock => ({ attempts: 0, until: 0, rounds: 0 });
async function readUserLock(userId: string): Promise<UserLock> {
  const stored = await getMeta<UserLock>('bunkar.lock.' + userId);
  const lock = stored && typeof stored.attempts === 'number' ? stored : emptyLock();
  lockMirror.set(userId, lock);
  return lock;
}
async function writeUserLock(userId: string, lock: UserLock): Promise<void> {
  lockMirror.set(userId, lock);
  await setMeta('bunkar.lock.' + userId, lock);
}
export function lockoutSecondsLeft(): number {
  if (!lastAttemptUserId) return 0;
  const lock = lockMirror.get(lastAttemptUserId);
  if (!lock) return 0;
  const left = Math.ceil((lock.until - Date.now()) / 1000);
  return left > 0 ? left : 0;
}

// ---------- device PIN verifier (SPEC-M11) ----------
// The server never sends PIN hashes. A phone can check a PIN offline only for users who logged
// in on it before (or the owner on the phone that created the unit): a fresh-salt hash kept here.
interface PinVerifier { hash: string; salt: string; }
const verifierKey = (userId: string) => 'bunkar.pin.' + userId;
export async function storePinVerifier(userId: string, pin: string): Promise<void> {
  const { pinHash, pinSalt } = await hashPin(pin);
  await setMeta(verifierKey(userId), { hash: pinHash, salt: pinSalt } satisfies PinVerifier);
}
async function checkOffline(user: UserP, pin: string): Promise<'ok' | 'wrong' | 'none'> {
  const v = await getMeta<PinVerifier>(verifierKey(user.entityId));
  if (v?.hash && v.salt) return (await verifyPin(pin, v.hash, v.salt)) ? 'ok' : 'wrong';
  // The setup phone's own owner record may still be pending (never synced) and carry its hash.
  if (user.pinHash && user.pinSalt) return (await verifyPin(pin, user.pinHash, user.pinSalt)) ? 'ok' : 'wrong';
  return 'none';
}

export type LoginFailure = 'wrong_pin' | 'locked' | 'rate_limited' | 'needs_internet' | 'other_unsent';

/** #24: the view a login is expected to have on this device before the server answers (owner: all; staff: the unit setting). */
async function expectedView(unitId: string, role: Role): Promise<{ seePrices: boolean }> {
  if (role === 'owner') return { seePrices: true };
  const s = await latestSettingRec(unitId);
  return { seePrices: s?.payload?.operatorPerms?.seePrices !== false };
}

/**
 * Online: the server checks the PIN (the only place that holds every hash). Offline or no answer:
 * this phone's own verifier. Wrong PINs count toward the per-user lockout either way.
 */
export async function loginWithPin(user: UserP, pin: string, unitId: string): Promise<{ ok: boolean; reason?: LoginFailure }> {
  lastAttemptUserId = user.entityId;
  // #24 (decision 2): a login other than the owner waits while another login's unsent entries with protected fields
  // are on this device; their author logs in and sends them first. Nothing is deleted.
  if (user.role !== 'owner' && (await protectedUnsentOfOthers(unitId, user.entityId)) > 0) return { ok: false, reason: 'other_unsent' };
  const lock = await readUserLock(user.entityId);
  if (lock.until > Date.now()) return { ok: false, reason: 'locked' };

  const wrong = async (): Promise<{ ok: false; reason: LoginFailure }> => {
    const attempts = lock.attempts + 1;
    if (attempts >= MAX_ATTEMPTS) {
      const rounds = lock.rounds + 1;
      await writeUserLock(user.entityId, { attempts: 0, until: Date.now() + LADDER_MS[Math.min(rounds - 1, LADDER_MS.length - 1)], rounds });
      return { ok: false, reason: 'locked' };
    }
    await writeUserLock(user.entityId, { attempts, until: 0, rounds: lock.rounds });
    return { ok: false, reason: 'wrong_pin' };
  };

  const online = typeof navigator === 'undefined' || navigator.onLine;
  let verified = false;
  if (online) {
    try { await syncNow(); } catch { /* never throws; registers the unit + pushes a pending owner record */ }
    let result = await requestToken(unitId, user.entityId, pin);
    // A brand-new unit's owner record may need one more push before the server knows the user.
    if (!result.ok && result.reason === 'wrong_pin' && user.pinHash) {
      try { await syncNow(); } catch { /* ignore */ }
      result = await requestToken(unitId, user.entityId, pin);
    }
    if (result.ok) verified = true;
    else if (result.reason === 'wrong_pin') {
      // A login created on this phone that has not reached the server yet: its own pending record still has
      // the hash. If that matches, the server simply does not know the user yet → log in locally.
      const pendingOk = Boolean(user.pinHash && user.pinSalt) && (await verifyPin(pin, user.pinHash!, user.pinSalt!));
      if (!pendingOk) return wrong();
    }
    else if (result.reason === 'rate_limited') return { ok: false, reason: 'rate_limited' };
    // network / needs_login → fall through to the offline check
  }
  if (!verified) {
    await clearAuthToken(); // never keep another user's token on a phone that logs in offline
    const offline = await checkOffline(user, pin);
    if (offline === 'wrong') return wrong();
    if (offline === 'none') return { ok: false, reason: 'needs_internet' };
  }

  await writeUserLock(user.entityId, emptyLock());
  await storePinVerifier(user.entityId, pin);
  // #24: this login becomes the one active identity of this browser profile (other tabs lock), with its expected view.
  await switchIdentity({ userId: user.entityId, role: user.role, unitId }, await expectedView(unitId, user.role));
  if (verified) { try { await syncNow(); } catch { /* never throws */ } } // pull the unit's data now, not on the 30 s timer
  return { ok: true };
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [unitId, setUnitId] = useState<string | null>(null);
  const [hasUnit, setHasUnit] = useState(false);
  const [ready, setReady] = useState(false);
  const [switched, setSwitched] = useState(false);
  const [lang] = useState<Lang>(() => getLang());

  const loadFromStorage = useCallback(async () => {
    const meta = await getUnitMeta();
    setHasUnit(Boolean(meta));
    if (meta?.unitName) setUnitName(meta.unitName);
    if (meta?.unitId) {
      const recs = await db.records.where('unitId').equals(meta.unitId).toArray();
      let latestAt = '';
      for (const r of recs) if (r.type === 'setting' && r.at > latestAt) { latestAt = r.at; setUnitName((r.payload as SettingP).unitName); }
    }
    await adoptLegacySession(meta?.unitId);
    let stored = getStoredSession();
    // #24: a session of another unit than the one this device is joined to is not used (and is dropped).
    if (stored && meta?.unitId && stored.unitId !== meta.unitId) { clearStoredSession(); stored = null; }
    setSwitched(!stored && tabWasSwitched());
    if (stored) {
      const users = await listLoginUsers(stored.unitId);
      const u = users.find((x) => x.entityId === stored.userId);
      setUser(u ? { id: u.entityId, name: u.name, role: u.role } : null);
      setUnitId(stored.unitId);
    } else {
      setUser(null);
      setUnitId(meta?.unitId ?? null);
    }
    setReady(true);
  }, []);

  useEffect(() => {
    void loadFromStorage();
    const onStorage = () => void loadFromStorage();
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [loadFromStorage]);

  const logout = useCallback(async (opts?: { skipSync?: boolean }) => {
    // Push this user's pending entries while their token is still valid: after logout nobody else can push
    // them (the server only accepts records from their author). Bounded so logout never hangs.
    // #27: the logout guard (app/LogoutGuard.tsx) has already tried, and asked about what is still unsent.
    if (opts?.skipSync !== true && (typeof navigator === 'undefined' || navigator.onLine)) {
      await Promise.race([syncNow().catch(() => undefined), new Promise((r) => setTimeout(r, 4000))]);
    }
    await clearIdentity(); // #24: every tab of this profile locks; unsent entries stay
    await clearAuthToken();
    setUser(null);
    void loadFromStorage();
  }, [loadFromStorage]);

  const value = useMemo<SessionContextValue>(() => ({
    user, role: user?.role ?? null, unitId, lang, hasUnit, ready, logout, refreshUnit: loadFromStorage, switched,
  }), [user, unitId, lang, hasUnit, ready, logout, loadFromStorage, switched]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used within <SessionProvider>');
  return ctx;
}
