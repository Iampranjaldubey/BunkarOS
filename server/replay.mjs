// #24: what a record pushed again under an id the server already stores is answered (replay classification).
// The server keeps a digest of each record exactly as it was submitted (records.submitted_digest), so a replay is
// compared with what the sender sent, never with fields the server added when it stored the record.
import { createHash } from 'node:crypto';
import { protectedFieldsOf } from './protected-fields.mjs';

/** Envelope fields that describe sync state on a device, not the submission. They are never part of a digest. */
export const BOOKKEEPING = Object.freeze(['sync', 'serverSeq', 'rejectReason', 'reconcileCheckedAt', 'held']);
const PIN_FIELDS = ['pinHash', 'pinSalt'];
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * Deterministic JSON (canonical form v1): object keys sorted by code unit, keys with undefined values left out
 * (as JSON.stringify does), arrays kept in order, numbers and strings as JSON.stringify writes them.
 * Two values that JSON-parse to the same data give the same text, whatever their key order.
 */
export function canonicalJson(v) {
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? 'null' : canonicalJson(x))).join(',')}]`;
  if (isObj(v)) {
    const keys = Object.keys(v).filter((k) => v[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(v[k])}`).join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

/** The record as submitted, without device bookkeeping; `drop` removes payload fields as well. */
function submission(rec, drop = []) {
  const out = { ...rec };
  for (const k of BOOKKEEPING) delete out[k];
  if (drop.length && isObj(out.payload)) { const p = { ...out.payload }; for (const k of drop) delete p[k]; out.payload = p; }
  return out;
}

/** SHA-256 (hex) of the canonical form of a submitted record. Stored at insert; never sent to a client. */
export function submissionDigest(rec) {
  return createHash('sha256').update(canonicalJson(submission(rec)), 'utf8').digest('hex');
}

/**
 * Why a pushed record whose id is already stored is not the same submission, or '' when it is (then it is answered
 * `accepted` and nothing is written). `row` is { unit_id, json, submitted_digest } of the stored record.
 * - Another unit's id, a non-object payload, or another author's record are refused first.
 * - While this login may not see this type's prices, they are left out on both sides. The answer is then the same
 *   for any price the resend carries, so it cannot be used to test a guess against a hidden value (also when the
 *   original submission carried prices). This compares with the stored record: the only fields the server adds
 *   are PIN fields (user records, which have no prices) and prices.
 * - Otherwise a stored digest must match exactly. The digest is of the submission, so a resend that drops or
 *   changes a field the sender supplied, a price included, is refused, while a retry of a hidden-price edit after
 *   prices are shown again still matches.
 * - Legacy rows (stored before the digest existed) carry no record of the submission and none is assumed: they must
 *   match the stored record exactly, except that a user record's PIN fields, which the server adds to every edit
 *   that lacks them and never sends out, are not required. Anything else ambiguous is refused; the phone then takes
 *   the stored copy from `known` and keeps its own copy as evidence.
 */
export function replayProblem(rec, row, { unitId, auth, view }) {
  if (row.unit_id !== unitId) return 'duplicate_id';
  if (!isObj(rec) || !isObj(rec.payload)) return 'invalid_payload';
  if (auth && rec.by !== auth.userId) return 'forged_author';
  const stored = row.json;
  if (!isObj(stored) || !isObj(stored.payload)) return 'duplicate_id';
  const hidden = view && view.seePrices === false ? protectedFieldsOf(rec.type) : [];
  if (hidden.length) return canonicalJson(submission(rec, hidden)) === canonicalJson(submission(stored, hidden)) ? '' : 'duplicate_id';
  if (typeof row.submitted_digest === 'string' && row.submitted_digest) return submissionDigest(rec) === row.submitted_digest ? '' : 'duplicate_id';
  const lacking = rec.type === 'user' ? PIN_FIELDS.filter((k) => !Object.hasOwn(rec.payload, k)) : [];
  return canonicalJson(submission(rec)) === canonicalJson(submission(stored, lacking)) ? '' : 'duplicate_id';
}
