// #24: the protected-field registry (shared/protected-fields.json), read once at start. Server redaction (publicRec),
// replay comparison (replay.mjs) and the forbidden_price check (routes.mjs) all use this one list; the app reads the
// same file (app/src/sync/protected.ts).
import registry from '../shared/protected-fields.json' with { type: 'json' };

function check(r) {
  if (!r || r.version !== 1 || r.permission !== 'seePrices' || typeof r.fields !== 'object') throw new Error('bad protected-fields registry');
  for (const [type, keys] of Object.entries(r.fields)) if (!Array.isArray(keys) || !keys.length || keys.some((k) => typeof k !== 'string' || !k)) throw new Error(`bad protected fields for ${type}`);
  return Object.freeze(Object.fromEntries(Object.entries(r.fields).map(([t, keys]) => [t, Object.freeze([...keys])])));
}
/** Record type → payload fields removed for a login that may not see prices (SPEC-M13). */
export const PROTECTED_FIELDS = check(registry);
export const protectedFieldsOf = (type) => (typeof type === 'string' && Object.hasOwn(PROTECTED_FIELDS, type) ? PROTECTED_FIELDS[type] : []);
