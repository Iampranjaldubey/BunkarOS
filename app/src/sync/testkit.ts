// Test helper (not used by the app): a scripted /api/sync for the sync client tests. It numbers records like the
// server (one seq for all units), keeps a digest of each submission and answers replays like server/replay.mjs,
// completes a hidden-price operator edit with the stored prices, and returns `known`. `old: true` answers like the
// server before #24 (every stored id accepted, no `known`).
import { vi } from 'vitest';
import type { Rec } from '../db/types';
import { canonicalJson } from './state';
import { PROTECTED_FIELDS } from './protected';

export type View = { seePrices: boolean };
const BOOK = ['sync', 'serverSeq', 'rejectReason', 'reconcileCheckedAt', 'held', 'heldUnder'];
const submission = (r: Rec, drop: readonly string[] = []) => {
  const o: Record<string, unknown> = { ...r };
  for (const k of BOOK) delete o[k];
  if (drop.length) { const p = { ...(r.payload as Record<string, unknown>) }; for (const k of drop) delete p[k]; o.payload = p; }
  return canonicalJson(o);
};
const strip = (r: Rec, keys: readonly string[]): Rec => { if (!keys.length) return r; const p = { ...(r.payload as Record<string, unknown>) }; for (const k of keys) delete p[k]; return { ...r, payload: p }; };
const prices = (type: string): readonly string[] => PROTECTED_FIELDS[type] ?? [];
const carries = (r: Rec) => prices(r.type).some((k) => (r.payload as Record<string, unknown>)?.[k] !== undefined);
/** The token the tests store for a user, and the user a token belongs to. */
export const tokenFor = (userId: string) => `t:${userId}`;
const userOf = (h: HeadersInit | undefined) => { const a = (h as Record<string, string> | undefined)?.Authorization ?? ''; return a.startsWith('Bearer t:') ? a.slice(9) : null; };
const unitOf = (h: HeadersInit | undefined) => (h as Record<string, string> | undefined)?.['x-unit-id'] ?? '';

export class FakeServer {
  rows: { rec: Rec; digest: string | null }[] = [];
  seq = 0;
  /** What each login may see; users not listed see everything. */
  views = new Map<string, View>();
  old = false;
  /** A business refusal for a new record (e.g. 'period_locked'), or undefined to store it. */
  refuse: (r: Rec) => string | undefined = () => undefined;
  /** Called before an answer is returned (to hold it back); `lose` drops the answer after the push is stored. */
  hold: ((body: { records?: Rec[]; since: number }, n: number) => Promise<void> | void) | null = null;
  lose = 0;
  /** Pull-only requests from this cursor fail (HTTP 500) until it is set back to -1. */
  failSince = -1;
  /**
   * #26: the organisation, sent in every answer when set (like server/routes.mjs `org`). While its status is not
   * `active`, every new record is refused `org_paused`, after the replay check (routes.mjs order).
   */
  org: { industry: string; modules: Record<string, boolean>; status: 'invited' | 'active' | 'paused' } | null = null;
  calls: { since: number; pushed: string[]; user: string | null }[] = [];
  private n = 0;

  viewFor(user: string | null): View { return (user && this.views.get(user)) || { seePrices: true }; }
  /** Store a record as if it had been pushed earlier (`digest: null` = stored before #24). */
  store(r: Rec, digest: string | null = submission(r)) { this.rows.push({ rec: { ...r, sync: 'synced', serverSeq: ++this.seq }, digest }); return this.rows.at(-1)!.rec; }
  get(id: string) { return this.rows.find((x) => x.rec.id === id); }
  shown(r: Rec, view: View): Rec { return strip(r, [...(r.type === 'user' ? ['pinHash', 'pinSalt'] : []), ...(view.seePrices ? [] : prices(r.type))]); }

  private replayProblem(r: Rec, row: { rec: Rec; digest: string | null }, user: string | null, view: View, unit: string): string {
    if (row.rec.unitId !== unit) return 'duplicate_id';
    if (r.payload === null || typeof r.payload !== 'object' || Array.isArray(r.payload)) return 'invalid_payload';
    if (user && r.by !== user) return 'forged_author';
    const hidden = view.seePrices ? [] : prices(r.type);
    if (hidden.length) return submission(r, hidden) === submission(row.rec, hidden) ? '' : 'duplicate_id';
    if (row.digest) return submission(r) === row.digest ? '' : 'duplicate_id';
    const lacking = r.type === 'user' ? ['pinHash', 'pinSalt'].filter((k) => !(k in (r.payload as object))) : [];
    return submission(r) === submission(row.rec, lacking) ? '' : 'duplicate_id';
  }

  fetch = vi.fn(async (_u: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as { records?: Rec[]; since: number; limit?: number };
    if ((init?.headers as Record<string, string> | undefined)?.['x-sync-protocol'] !== '2') return new Response('{"ok":false,"error":"client_outdated"}', { status: 426 });
    const user = userOf(init?.headers);
    const unit = unitOf(init?.headers);
    const view = this.viewFor(user);
    const recs = body.records ?? [];
    const nth = ++this.n;
    this.calls.push({ since: body.since, pushed: recs.map((r) => r.id), user });
    if (!recs.length && body.since === this.failSince) return new Response('{}', { status: 500 }); // until failSince is set back to -1
    const accepted: string[] = []; const rejected: { id: string; reason: string }[] = [];
    for (const r of recs) {
      const row = this.get(r.id);
      if (row) {
        const why = this.old ? (row.rec.unitId === unit ? '' : 'duplicate_id') : this.replayProblem(r, row, user, view, unit);
        if (why) rejected.push({ id: r.id, reason: why }); else accepted.push(r.id);
        continue;
      }
      if (this.org && this.org.status !== 'active') { rejected.push({ id: r.id, reason: 'org_paused' }); continue; }
      // Like server/routes.mjs: a record of a login that may not see prices may not carry one (forbidden_price).
      if (!view.seePrices && carries(r)) { rejected.push({ id: r.id, reason: 'forbidden_price' }); continue; }
      const why = this.refuse(r);
      if (why) { rejected.push({ id: r.id, reason: why }); continue; }
      let toStore = r;
      if (!view.seePrices && prices(r.type).length) { // an operator's edit keeps the stored prices (SPEC-M13)
        const prev = [...this.rows].reverse().find((x) => x.rec.type === r.type && (x.rec.payload as { entityId?: string }).entityId === (r.payload as { entityId?: string }).entityId);
        if (prev) toStore = { ...r, payload: { ...(r.payload as object), ...Object.fromEntries(prices(r.type).filter((k) => k in (prev.rec.payload as object)).map((k) => [k, (prev.rec.payload as Record<string, unknown>)[k]])) } };
      }
      this.store(toStore, submission(r));
      accepted.push(r.id);
    }
    if (this.lose > 0 && recs.length) { this.lose -= 1; throw new TypeError('fetch failed'); }
    const page = this.rows.map((x) => x.rec).filter((x) => (x.serverSeq ?? 0) > body.since && x.unitId === unit).slice(0, Math.min(body.limit ?? 500, 500));
    const known = this.old ? undefined : [...new Set(recs.map((r) => r.id))].map((id) => this.get(id)?.rec).filter((x): x is Rec => Boolean(x) && x!.unitId === unit).map((x) => this.shown(x, view));
    const res = { accepted, rejected, records: page.map((x) => this.shown(x, view)), cursor: page.length ? page[page.length - 1].serverSeq : body.since, view, ...(known ? { known } : {}), ...(this.org ? { org: { ...this.org } } : {}) };
    if (this.hold) await this.hold(body, nth);
    return new Response(JSON.stringify(res), { status: 200, headers: { 'Content-Type': 'application/json' } });
  });
}
