// #24 (R3-03): which entries wait while this device's data is being checked (pure; enforced in db/repo.ts addRecord,
// inside the same IndexedDB transaction as the write, and shown on screen by the sync badge and banner).
import type { RecordType } from '../db/types.ts';
import type { RecoveryKind } from '../sync/types.ts';
import { PROTECTED_TYPES } from '../sync/protected.ts';

/** Versioned masters: a new version of an existing entityId is an edit of what the device may hold an old copy of. */
export const MASTER_TYPES: ReadonlySet<RecordType> = new Set<RecordType>(['user', 'setting', 'worker', 'item', 'buyer', 'order', 'carpet']);
/**
 * Entries whose correctness depends on the full history or on balances: payments and their corrections, month locks,
 * every reversal (an undo, release or correction), stock that leaves the store, deliveries, reservations, sales and
 * write-offs. They wait while history is `incomplete`.
 */
export const NEEDS_HISTORY: ReadonlySet<RecordType> = new Set<RecordType>([
  'wage_payment', 'period_lock', 'reversal', 'stock_out', 'stock_adjust', 'delivery', 'carpet_reserve', 'carpet_out',
]);

/**
 * Why this write waits, or null when it may be saved.
 * - `incomplete` (history not yet proven complete on this device): the types above, and edits of existing masters.
 *   Facts that add to history stay allowed: attendance, piece counts, advances, stock in, finished goods in,
 *   catalogue additions, order notes and status, new masters (a new worker, buyer, order, item or carpet).
 * - `prices` (prices are being brought back): edits of existing records that carry prices (orders, catalogue
 *   carpets), whose copy here may still lack the price; saving it would remove the price.
 */
export function writeBlock(type: RecordType, recovery: RecoveryKind | null, isEditOfExisting: boolean): 'incomplete' | 'prices' | null {
  if (!recovery) return null;
  if (recovery === 'incomplete') {
    if (NEEDS_HISTORY.has(type)) return 'incomplete';
    if (MASTER_TYPES.has(type) && isEditOfExisting) return 'incomplete';
    return null;
  }
  if (PROTECTED_TYPES.has(type) && isEditOfExisting) return 'prices';
  return null;
}
