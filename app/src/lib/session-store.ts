import type { Role } from '../db/types';

// Low-level persistence for the active session + device id.
// Kept in lib/ (no React/Dexie) so both db/repo.ts and app/session.tsx can use
// it without a circular import.
//
// #24 (R3-02): one active login per browser profile. The authority is the identity record in IndexedDB
// (`bunkar.identity`, sync/state.ts); localStorage holds a copy for synchronous reads. Each tab remembers, in its
// own sessionStorage, which identity generation it runs as. A tab whose generation is not the current one (another
// tab logged in as someone else, or logged out) gets no session and shows the login screen: it is never silently
// promoted to the other login, also not by a reload. A new tab takes the current login.

export interface StoredSession {
  userId: string;
  role: Role;
  unitId: string;
  /** Identity generation this session belongs to (#24). Absent in sessions written before #24. */
  gen?: number;
}

const SESSION_KEY = 'bunkar.session';
const TAB_KEY = 'bunkar.tab';
const DEVICE_KEY = 'bunkar.device';

/** Stable per-device id (created once, persisted). */
export function getDeviceId(): string {
  let id = localStorage.getItem(DEVICE_KEY);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(DEVICE_KEY, id);
  }
  return id;
}

function readShared(): StoredSession | null {
  const raw = localStorage.getItem(SESSION_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as StoredSession;
    return parsed?.userId && parsed?.role && parsed?.unitId ? parsed : null;
  } catch {
    return null;
  }
}
/** The identity generation this tab runs as, or null (never bound, or logged out). */
export function getTabBinding(): number | null {
  const v = sessionStorage.getItem(TAB_KEY);
  if (v === null || v === '') return null;
  const n = Number(v);
  return Number.isInteger(n) ? n : null;
}
/** Bind this tab to an identity generation (null: this tab logged out). */
export function bindTab(gen: number | null): void {
  if (gen === null) sessionStorage.setItem(TAB_KEY, '');
  else sessionStorage.setItem(TAB_KEY, String(gen));
}
/** True when this tab was bound to a login that is no longer the active one (another tab switched or logged out). */
export function tabWasSwitched(): boolean {
  const mine = getTabBinding();
  if (mine === null) return false;
  return readShared()?.gen !== mine;
}

/** The active session of this tab, or null if logged out here or another login is active in this browser profile. */
export function getStoredSession(): StoredSession | null {
  const shared = readShared();
  if (!shared) return null;
  if (typeof shared.gen !== 'number') return shared; // written before #24: sync/state.ts makes an identity from it
  const raw = sessionStorage.getItem(TAB_KEY);
  if (raw === null) { bindTab(shared.gen); return shared; } // a new tab takes the current login
  return getTabBinding() === shared.gen ? shared : null;
}

/** Persist the active session (shared by every tab of this browser profile). */
export function setStoredSession(session: StoredSession): void {
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  if (typeof session.gen === 'number') bindTab(session.gen);
  sessionStorage.removeItem(SESSION_KEY); // the per-tab copy of versions before #24
}

/** Clear the active session on logout (every tab of this browser profile). */
export function clearStoredSession(): void {
  sessionStorage.removeItem(SESSION_KEY);
  localStorage.removeItem(SESSION_KEY);
}
