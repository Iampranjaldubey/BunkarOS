// #27: what the header sync badge may say, as one pure function of what this device knows. "Synced" is shown only
// when a sync cycle of this unit finished in this tab (every request answered) and nothing of this device waits or
// was refused for this login. Every count describes entries on this device only, never other devices of the unit.
import type { RecoveryKind } from './types';

export interface OtherLogin { userId: string; name: string; n: number }
export interface SyncStatusInput {
  online: boolean;
  outdated: boolean;
  authState: 'ok' | 'needs_login';
  /** The last cycle's error, or null when it finished. */
  error: string | null;
  /** A cycle of the active unit finished in this tab since it started or was last offline. */
  syncedNow: boolean;
  /** The end of the last finished cycle of this unit on this device (kept across restarts), or null. */
  lastSyncAt: string | null;
  recovery: RecoveryKind | null;
  /** This login's entries and the unit's photos still to send (not held). */
  own: number;
  /** This login's entries held for a permission. */
  held: number;
  /** This login's entries held while the organisation is paused. */
  paused: number;
  /** Refused entries and photos this login may see (its own; every one for the owner). */
  refused: number;
  /** Of those, the ones this login has not marked as seen. */
  unseen: number;
  /** Other logins' unsent entries on this device (this login cannot send them). */
  others: OtherLogin[];
}
export type StatusChip =
  | { kind: 'outdated' } | { kind: 'offline' } | { kind: 'login' }
  | { kind: 'error'; lastSyncAt: string | null } | { kind: 'syncing' }
  | { kind: 'checking'; recovery: RecoveryKind }
  | { kind: 'pending'; n: number }
  | { kind: 'refused'; n: number; unseen: number }
  | { kind: 'paused'; n: number } | { kind: 'held'; n: number }
  | { kind: 'others'; n: number; names: string[] }
  | { kind: 'synced' };
export interface SyncStatus { synced: boolean; chips: StatusChip[] }

/**
 * The chips, in order. First at most one about the connection: update needed, offline, sign in, sync stopped (with
 * the last finished time), or still syncing. Then the data check, and what waits or was refused on this device.
 * A refusal marked as seen is still shown (quieter), so the badge never says synced while one is on the device.
 */
export function syncStatus(i: SyncStatusInput): SyncStatus {
  const chips: StatusChip[] = [];
  if (i.outdated) chips.push({ kind: 'outdated' });
  else if (!i.online) chips.push({ kind: 'offline' });
  else if (i.authState === 'needs_login') chips.push({ kind: 'login' });
  else if (i.error) chips.push({ kind: 'error', lastSyncAt: i.lastSyncAt });
  else if (!i.syncedNow) chips.push({ kind: 'syncing' });
  if (i.recovery) chips.push({ kind: 'checking', recovery: i.recovery });
  if (i.own > 0) chips.push({ kind: 'pending', n: i.own });
  if (i.refused > 0) chips.push({ kind: 'refused', n: i.refused, unseen: i.unseen });
  if (i.paused > 0) chips.push({ kind: 'paused', n: i.paused });
  if (i.held > 0) chips.push({ kind: 'held', n: i.held });
  const others = i.others.reduce((s, o) => s + o.n, 0);
  if (others > 0) chips.push({ kind: 'others', n: others, names: i.others.map((o) => o.name) });
  if (chips.length === 0) return { synced: true, chips: [{ kind: 'synced' }] };
  return { synced: false, chips };
}
