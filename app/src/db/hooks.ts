import { useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from './db';
import type { Rec } from './types';
import { getStoredSession } from '../lib/session-store';
import { evidenceReasons, listEvidence } from '../sync/state';
import { hideOthersRefused, redact, viewerSeesPrices } from './redact';
import { EMPTY_QUEUE, readDeviceQueue, type DeviceQueue } from './queue';

export { useSession } from '../app/session';

/**
 * #27: what this device still holds back for the logged-in user (db/queue.ts): own waiting entries, held, paused,
 * other logins' entries, refusals this login may see. Live: follows every write to records, photos and seen marks.
 */
export function useDeviceQueue(): DeviceQueue {
  const q = useLiveQuery(async () => {
    const s = getStoredSession();
    return s ? readDeviceQueue(s.unitId, s.userId, s.role) : EMPTY_QUEUE;
  }, []);
  return q ?? EMPTY_QUEUE;
}

/** Live list of every record of the active unit, sorted by `at` ascending. */
export function useRecords(): Rec[] {
  const rows = useLiveQuery(async () => {
    const session = getStoredSession();
    if (!session) return [];
    // #27: an entry the server refused is shown only to its author and the owner (it exists on this device only).
    const rows = hideOthersRefused(await db.records.where('unitId').equals(session.unitId).toArray(), session.userId, session.role);
    rows.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
    return rows;
  }, []);
  // #24 (R3-02): the read boundary. Who may see prices is its own live query (it reads sync state in `meta`, which the
  // sync client writes often); the record list keeps its identity until records or that answer change, so forms that
  // copy a record into their fields are not reset while someone types. Until it is known, prices are hidden.
  const sees = useLiveQuery(async () => {
    const session = getStoredSession();
    return session ? viewerSeesPrices(session.unitId, session.role) : false;
  }, []);
  return useMemo(() => redact(rows ?? [], sees === true), [rows, sees]);
}

export function usePendingCount(): number {
  const count = useLiveQuery(async () => {
    // #24: this unit's queue only (entries of a unit this device belonged to before stay apart).
    const unitId = ((await db.meta.get('bunkar.unit'))?.value as { unitId?: string } | undefined)?.unitId;
    if (!unitId) return 0;
    const [recs, photos] = await Promise.all([
      db.records.where('sync').equals('pending').filter((r) => r.unitId === unitId && !r.held).count(), // #24: held entries are shown apart
      db.photos.where('sync').equals('pending').filter((p) => !p.unitId || p.unitId === unitId).count(),
    ]);
    return recs + photos;
  }, []);
  return count ?? 0;
}

/**
 * #24: reasons for entries whose server copy replaced a different attempt from this device (kept as evidence, see
 * sync/state.ts). Only this unit's rows, and only the attempt's author and the unit's owner see them.
 */
export function useRefusedCopies(unitId: string | null, userId: string | null, role: string | null): Map<string, string> {
  const rows = useLiveQuery(async () => (unitId ? listEvidence(unitId) : []), [unitId]);
  return evidenceReasons(rows ?? [], userId, role);
}
