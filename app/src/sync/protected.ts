// #24: the protected-field registry, the same file the server reads (shared/protected-fields.json). Redaction at the
// read boundary, scrubbing of stored copies and evidence, held entries and the account-switch check all use it.
import registry from '../../../shared/protected-fields.json';
import type { SyncView } from './types';

type Registry = { version: number; permission: string; fields: Record<string, string[]> };
function check(r: Registry): Readonly<Record<string, readonly string[]>> {
  if (r.version !== 1 || r.permission !== 'seePrices' || !r.fields) throw new Error('bad protected-fields registry');
  return Object.freeze(Object.fromEntries(Object.entries(r.fields).map(([t, k]) => [t, Object.freeze([...k])])));
}
/** Record type → payload fields removed for a login that may not see prices (SPEC-M13). */
export const PROTECTED_FIELDS = check(registry as Registry);
export const protectedFieldsOf = (type: string): readonly string[] => (Object.hasOwn(PROTECTED_FIELDS, type) ? PROTECTED_FIELDS[type] : []);
/** Types that carry protected fields (orders and catalogue carpets today). */
export const PROTECTED_TYPES: ReadonlySet<string> = new Set(Object.keys(PROTECTED_FIELDS));
const PIN_FIELDS = ['pinHash', 'pinSalt'];
/** Fields a stored (not pending) copy must not hold under this view: PIN fields always (SPEC-M11), protected ones while hidden. */
export const hiddenKeys = (type: string, view: SyncView): string[] => [...(type === 'user' ? PIN_FIELDS : []), ...(view.seePrices ? [] : protectedFieldsOf(type))];
/** #26: every field this app may have removed from a stored or refused copy of a record of this type. */
export const strippableFields = (type: string): string[] => hiddenKeys(type, { seePrices: false });
/** Does this payload carry a value in a protected field? */
export function carriesProtected(type: string, payload: unknown): boolean {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return false;
  return protectedFieldsOf(type).some((k) => (payload as Record<string, unknown>)[k] !== undefined);
}
