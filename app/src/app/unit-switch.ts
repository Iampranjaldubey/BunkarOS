// #24: leaving one unit for another on this device. Kept out of session.tsx (a component module).
import { db, getMeta } from '../db/db';
import { carriesProtected } from '../sync/protected';
import { clearIdentity } from '../sync/state';
import { clearAuthToken } from '../sync';

/** #24: this device holds unsent entries with protected fields of a unit other than `unitId`: joining waits. */
export class JoinBlockedError extends Error {
  constructor() { super('join_blocked'); this.name = 'JoinBlockedError'; }
}
/** #24: unsent entries with protected fields of any unit other than `unitId` (all units when it is not known yet). */
export async function protectedUnsentElsewhere(unitId?: string): Promise<number> {
  return db.records.where('sync').equals('pending').filter((r) => r.unitId !== unitId && carriesProtected(r.type, r.payload)).count();
}
/** #24: leave the current unit for `unitId`. Refused while another unit's unsent entries carry protected fields. */
export async function leaveForUnit(unitId: string): Promise<void> {
  const prev = await getMeta<{ unitId?: string }>('bunkar.unit');
  if (!prev?.unitId || prev.unitId === unitId) return;
  if ((await protectedUnsentElsewhere(unitId)) > 0) throw new JoinBlockedError();
  // Another unit's login never carries over. Its other entries stay on this device, apart (never shown, counted or
  // sent with this unit's key), and sync again if that unit is joined again.
  await clearIdentity(); await clearAuthToken();
}
