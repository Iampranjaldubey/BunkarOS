// #24 (R3-02): the read boundary. Every record a screen or an export gets passes through here, stripped of the
// protected fields the active login may not see (shared/protected-fields.json): stored copies, unsent entries of
// other logins, this login's own held entries and refused entries alike. Screens keep their own price checks as a
// second layer; this one does not depend on them.
import { db } from './db';
import type { Rec, Role, SettingP } from './types';
import { protectedFieldsOf } from '../sync/protected';

/** May this login see protected fields? The owner always; an operator only while the server and the unit setting both allow it. */
export async function viewerSeesPrices(unitId: string, role: Role | null): Promise<boolean> {
  if (role === 'owner') return true;
  if (role !== 'staff') return false;
  const st = (await db.meta.get(`sync.unit|${encodeURIComponent(unitId)}`))?.value as { view?: { seePrices?: boolean } | null } | undefined;
  if (st?.view?.seePrices === false || !st?.view) return false;
  let best: Rec | undefined;
  for (const r of await db.records.where('type').equals('setting').toArray()) if (r.unitId === unitId && r.sync !== 'rejected' && (!best || r.at > best.at)) best = r;
  return (best?.payload as SettingP | undefined)?.operatorPerms?.seePrices !== false;
}
export function redact(recs: Rec[], seesPrices: boolean): Rec[] {
  if (seesPrices) return recs;
  return recs.map((r) => {
    const keys = protectedFieldsOf(r.type);
    if (!keys.length || r.payload === null || typeof r.payload !== 'object' || !keys.some((k) => Object.hasOwn(r.payload as object, k))) return r;
    const payload = { ...(r.payload as Record<string, unknown>) };
    for (const k of keys) delete payload[k];
    return { ...r, payload };
  });
}
export async function redactForViewer(unitId: string, role: Role | null, recs: Rec[]): Promise<Rec[]> {
  return redact(recs, await viewerSeesPrices(unitId, role));
}
/**
 * #27: an entry the server refused exists on this device only. It is shown to its author and the owner, never to
 * another operator (refused attempts kept as evidence follow the same rule, sync/state.ts `evidenceReasons`).
 */
export function hideOthersRefused(recs: Rec[], userId: string | null, role: Role | null): Rec[] {
  if (role === 'owner') return recs;
  return recs.filter((r) => r.sync !== 'rejected' || (userId !== null && r.by === userId));
}
