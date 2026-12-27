import type { Rec, PhotoRow } from '../db/types';

export interface SyncStateView {
  pending: number;
  lastSyncAt: string | null;
  online: boolean;
  error: string | null;
  syncing: boolean;
  /** 'ok' once a valid token is held; 'needs_login' when the server wants a fresh login. */
  authState: 'ok' | 'needs_login';
  /** SPEC-M13: true while the device clears and re-pulls its data because the owner changed what it may see. */
  resyncing?: boolean;
  /** SPEC-M18: the organisation's industry, modules and status from the last sync (kept for offline use). */
  org?: OrgInfo;
  /** #24: data on this device is being checked or refreshed (see UnitSyncState); some entries wait (domain/recovery.ts). */
  recovery?: RecoveryKind | null;
  /** #24: entries kept on this device until a permission returns (held). */
  held?: number;
  /** #26: entries kept on this device until the organisation is active again. */
  paused?: number;
  /**
   * #27: the unit a sync cycle last finished for in this tab, since it started or went offline (every push, pull and
   * photo upload answered). null after a failed or unfinished cycle. `lastSyncAt` is the end of the last finished one,
   * kept on the device per unit (`sync.last|<unitId>`), so it is known after a restart, also offline.
   */
  syncedUnit?: string | null;
  /** #24 (round 4): the server refused this app version (426); an update is needed before it syncs again. */
  outdated?: boolean;
  /** #24 (round 4): a newer version is active but this screen has unsaved input, so it was not reloaded. */
  updateReady?: boolean;
}
/** #24: `incomplete`: history on this device may be missing; `prices`: prices on this device may be missing. */
export type RecoveryKind = 'incomplete' | 'prices';
/** What the server removed for this token (SPEC-M13). Owner: everything visible. */
export interface SyncView { seePrices: boolean }
/** SPEC-M18: what the platform allows this unit. Set by the founders, never by the owner. */
export type ModuleId = 'attendance' | 'wages' | 'advances' | 'stock' | 'orders' | 'catalogue';
export interface OrgInfo { industry: string; modules: Record<ModuleId, boolean>; status: 'invited' | 'active' | 'paused' }
export interface SyncResponse {
  accepted: string[];
  rejected: { id: string; reason: string }[];
  records: Rec[];
  cursor: number;
  view?: SyncView;
  org?: OrgInfo;
  /**
   * #24: the stored copy, as this login may see it, of every pushed id the unit holds after the push (new records,
   * replays, and refusals of an id that is already stored). Absent from servers before #24 and from pulls.
   */
  known?: Rec[];
}
/**
 * #24: this device's sync position for one unit, in `meta` under `sync.unit|<unitId>` (sync/state.ts).
 * - `cursor`: the pull position; it only moves forward.
 * - `view`: what the server removes for the logins whose data is stored here; null = not known yet.
 * - `epoch`: goes up by one at every view change; an answer to a request made in an older epoch is not applied.
 * - `complete`: every record of the unit up to `cursor` is known to be stored here. Only a pull that covered the whole
 *   stream from 0 sets it; a cursor alone never does (an older version could have skipped records).
 * - `scan`: a pull from 0 that leaves `cursor` alone and replaces stored copies, at position `next` (all records with
 *   seq <= next are stored). `verify`: to make history complete; `prices`: to bring back prices after a looser view.
 */
export interface UnitSyncState {
  v: 2;
  unitId: string;
  cursor: number;
  view: SyncView | null;
  epoch: number;
  complete: boolean;
  scan: { next: number; reason: 'verify' | 'prices' } | null;
}
/**
 * #24: one attempt from this device that the server holds in another form (or refused), kept apart from the record,
 * which is the server's copy. Append-only: a row is never overwritten by a later answer; a second, identical attempt
 * with the same reason adds nothing. `attempt` never holds PIN fields or fields the unit's current view hides.
 */
export interface SyncEvidence {
  unitId: string;
  recordId: string;
  /** The attempt's author (`by`): the log shows the row to that user and to the owner only. */
  author: string;
  reason: string;
  at: string;
  attempt: Omit<Rec, 'sync' | 'serverSeq' | 'rejectReason' | 'reconcileCheckedAt'>;
}
export interface SyncDb {
  records: {
    where(index: string): {
      equals(value: string): {
        limit(n: number): { toArray(): Promise<Rec[]> };
        toArray(): Promise<Rec[]>;
        count(): Promise<number>;
      };
    };
    get(id: string): Promise<Rec | undefined>;
    put(rec: Rec): Promise<string>;
    update(id: string, changes: Partial<Rec>): Promise<number>;
  };
  photos: { where(index: string): { equals(value: string): { toArray(): Promise<PhotoRow[]> } }; update(id: string, changes: Partial<PhotoRow>): Promise<number>; };
  meta: { get(key: string): Promise<{ key: string; value: unknown } | undefined>; put(row: { key: string; value: unknown }): Promise<string>; };
}
