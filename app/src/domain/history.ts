// Sprint 3 (#30–#33): which version of a master record applies to a month, who and what belongs in a month, and
// whether a change would alter a locked month (pure). The server applies the same rules (server/history.mjs).
//
// Version in force for a month: the active version with the latest effective day (`day`) on or before the month end;
// on the same day the later entry (`at`, then position) wins. A month before the first recorded version (backdated
// employment, or history typed in later) uses the actual first recorded version: the earliest effective day, then the
// earliest entry. No later version reaches back, not even one entered the same day; a wrong first version is corrected by
// undoing it. Nothing else is filled in: with no version there is no value (docs/decisions.md H-001).
import type { Rec, RecordType, WorkerP, ItemP, OrderP, SettingP, ReversalP } from '../db/types.ts';
import { activeRecords, latestEntities } from './records.ts';
import { monthDays } from './ids.ts';
import { stockLedger } from './stock.ts';
import { DEFAULT_OFF_DAY_POLICY, OFF_DAY_POLICIES } from './settings.ts';

/** Worker fields that set pay: they apply from the month they are entered (owner decision 2026-12-26). */
export const PAY_FIELDS = ['payType', 'salaryPaise', 'dailyRatePaise', 'pieceRatePaise', 'otRatePaise'] as const;
/** Unit settings that set pay. Holidays are dated facts: one list for every month (guarded per month instead). */
export const PAYROLL_SETTING_FIELDS = ['workingDaysPerMonth', 'offDayPolicy', 'overtimeEnabled'] as const;
/** Order fields an amendment changes from its date; number, buyer, design, size and received date stay as last corrected. */
export const ORDER_DATED_FIELDS = ['qty', 'pricePaise', 'dueDate'] as const;
/** Records that move an item's stock (a delivery only when it names a finished item). */
export const MOVE_TYPES: ReadonlySet<RecordType> = new Set<RecordType>(['stock_in', 'stock_out', 'stock_adjust', 'finished_in', 'delivery']);

export interface Version<P> { day: string; at: string; i: number; p: P }
const cmp = (a: Version<unknown>, b: Version<unknown>) => (a.day !== b.day ? (a.day < b.day ? -1 : 1) : a.at !== b.at ? (a.at < b.at ? -1 : 1) : a.i - b.i);
const monthEnd = (month: string) => monthDays(month).at(-1)!;

/** The version in force at the end of `month` (see the header). */
export function versionAsOf<P>(vs: Version<P>[], month: string): P | undefined {
  if (!vs.length) return undefined;
  const end = monthEnd(month);
  let best: Version<P> | undefined;
  for (const v of vs) if (v.day <= end && (!best || cmp(v, best) > 0)) best = v;
  if (best) return best.p;
  return firstRecorded(vs)!.p;
}
/** The actual first recorded version: earliest effective day, then earliest entry, then storage order (H-001 fallback). */
function firstRecorded<P>(vs: Version<P>[]): Version<P> | undefined {
  let first: Version<P> | undefined;
  for (const v of vs) if (!first || cmp(v, first) < 0) first = v;
  return first;
}
/** The latest entry by entry time (the same choice as `latestEntities`): names, joining date, active flag. */
function latestByAt<P>(vs: Version<P>[]): P | undefined {
  let best: Version<P> | undefined;
  for (const v of vs) if (!best || v.at > best.at || (v.at === best.at && v.i > best.i)) best = v;
  return best?.p;
}

// One index per record array and type (screens pass the same array until a record changes).
const cache = new WeakMap<Rec[], Map<RecordType, Map<string, Version<unknown>[]>>>();
function index<P>(recs: Rec[], type: RecordType): Map<string, Version<P>[]> {
  let byType = cache.get(recs);
  if (!byType) { byType = new Map(); cache.set(recs, byType); }
  let idx = byType.get(type);
  if (!idx) {
    idx = new Map();
    activeRecords(recs).forEach((r, i) => {
      if (r.type !== type) return;
      const id = type === 'setting' ? 'unit' : (r.payload as { entityId?: string })?.entityId;
      if (typeof id !== 'string') return;
      const list = idx!.get(id) ?? [];
      list.push({ day: r.day, at: r.at, i, p: r.payload });
      idx!.set(id, list);
    });
    byType.set(type, idx);
  }
  return idx as Map<string, Version<P>[]>;
}
function merge<P>(latest: P, asOf: P | undefined, fields: readonly string[]): P {
  if (!asOf) return latest;
  const out = { ...latest } as Record<string, unknown>;
  for (const k of fields) out[k] = (asOf as Record<string, unknown>)[k];
  return out as P;
}

/** A worker as shown for `month`: the latest name, joining date and photo, with the pay fields in force that month (#30). */
export function workerForMonth(recs: Rec[], workerId: string, month: string): WorkerP | undefined {
  const vs = index<WorkerP>(recs, 'worker').get(workerId);
  if (!vs?.length) return undefined;
  return merge(latestByAt(vs)!, versionAsOf(vs, month), PAY_FIELDS);
}
/** The unit settings for `month`: the latest of everything, with the payroll values in force that month (#30 R4). */
export function settingsForMonth(recs: Rec[], month: string): SettingP | undefined {
  const vs = index<SettingP>(recs, 'setting').get('unit');
  if (!vs?.length) return undefined;
  return merge(latestByAt(vs)!, versionAsOf(vs, month), PAYROLL_SETTING_FIELDS);
}
/** An order as it stood at the end of `month`: quantity, price and due date as amended by then (#32 R2). */
export function orderForMonth(recs: Rec[], orderId: string, month: string): OrderP | undefined {
  const vs = index<OrderP>(recs, 'order').get(orderId);
  if (!vs?.length) return undefined;
  return merge(latestByAt(vs)!, versionAsOf(vs, month), ORDER_DATED_FIELDS);
}

/**
 * H-001 (#38): a month that ends before the unit's first recorded setting uses that setting as a fallback (typically a
 * new unit back-filling months before its setup day). Returns that setting's day, so screens can say the figures are not
 * checked and the owner must review them; undefined when a setting is dated in or before the month.
 */
export function settingsFallbackFrom(recs: Rec[], month: string): string | undefined {
  const vs = index<SettingP>(recs, 'setting').get('unit');
  if (!vs?.length) return undefined;
  const end = monthEnd(month);
  return vs.some((v) => v.day <= end) ? undefined : firstRecorded(vs)!.day;
}

/** Was this master active at any time in `month`? Its state at the month start, or any version dated inside it. */
function activeInMonth(vs: Version<{ active: boolean }>[], month: string): boolean {
  const first = `${month}-01`; const end = monthEnd(month);
  let atStart: Version<{ active: boolean }> | undefined;
  for (const v of vs) if (v.day < first && (!atStart || cmp(v, atStart) > 0)) atStart = v;
  const start = atStart ? atStart.p.active : versionAsOf(vs, month)?.active;
  return start === true || vs.some((v) => v.day >= first && v.day <= end && v.p.active);
}

/**
 * #31: the workers a month shows (wage sheet, report, export, Home's wages): those who had joined by the month end and
 * were active at any time in it, and anyone with attendance, pieces, an advance or a payment for it. Deactivating a
 * worker never removes their past months. Sorted by name; each with the month's pay fields.
 */
export function workersForMonth(recs: Rec[], month: string): WorkerP[] {
  const idx = index<WorkerP>(recs, 'worker');
  const withEntries = new Set<string>();
  for (const r of activeRecords(recs)) {
    const p = r.payload as { workerId?: string; month?: string };
    if (typeof p?.workerId !== 'string') continue;
    if ((r.type === 'attendance' || r.type === 'piece_entry' || r.type === 'advance') && r.day.startsWith(month)) withEntries.add(p.workerId);
    else if (r.type === 'wage_payment' && p.month === month) withEntries.add(p.workerId);
  }
  const end = monthEnd(month);
  return latestEntities<WorkerP>(recs, 'worker')
    .filter((w) => withEntries.has(w.entityId) || (w.joinedOn <= end && activeInMonth(idx.get(w.entityId) ?? [], month)))
    .map((w) => workerForMonth(recs, w.entityId, month) ?? w)
    .sort((a, b) => a.name.localeCompare(b.name));
}
/** #31: the items a month's stock sheet shows: active at any time in it, or with an opening balance, or moved in it. */
export function itemsForMonth(recs: Rec[], month: string): ItemP[] {
  const idx = index<ItemP>(recs, 'item');
  return latestEntities<ItemP>(recs, 'item').filter((item) => {
    if (activeInMonth(idx.get(item.entityId) ?? [], month)) return true;
    const l = stockLedger(recs, item.entityId, month);
    return l.opening !== 0 || l.moves.length > 0;
  }).sort((a, b) => a.name.localeCompare(b.name));
}

// ---------- #30: a change must not alter a locked month ----------

const normPolicy = (p: unknown) => (typeof p === 'string' && (OFF_DAY_POLICIES as string[]).includes(p) ? p : DEFAULT_OFF_DAY_POLICY);
/**
 * A worker's pay values for `month`, or 'absent' when the month has no payroll for them (no worker, or not joined yet).
 * The joining day counts when it falls inside the month (paid off days start there); joining on or before the 1st is
 * the same for this month, so an earlier joining date leaves it as it was.
 */
function workerSignature(vs: Version<WorkerP>[], month: string): string {
  const joined = String(vs.length ? latestByAt(vs)!.joinedOn ?? '' : '');
  if (!vs.length || joined > monthEnd(month)) return 'absent';
  const v = versionAsOf(vs, month)! as unknown as Record<string, unknown>;
  const first = `${month}-01`;
  return JSON.stringify([joined > first ? joined : first, ...PAY_FIELDS.map((k) => v[k] ?? null)]);
}
function settingSignature(vs: Version<SettingP>[], month: string): string {
  if (!vs.length) return 'none';
  const v = versionAsOf(vs, month)!;
  const holidays = (latestByAt(vs)!.holidays ?? []).filter((d) => typeof d === 'string' && d.startsWith(month)).sort();
  return JSON.stringify([v.workingDaysPerMonth ?? 26, normPolicy(v.offDayPolicy), v.overtimeEnabled === true, holidays]);
}

/**
 * The locked months whose pay values a new `worker` or `setting` record, or a reversal of one, would change.
 * Non-empty → the change is refused (`period_locked`), on the device and on the server. A brand-new worker whose joining
 * date is on or before the end of a locked month would add a paid row to it, so it is refused too (H-001); one joining
 * later is allowed. Names, photos, slip sections, permissions and anything else that is not pay are always allowed.
 */
export function payrollChangeMonths(recs: Rec[], type: RecordType, payload: unknown, day: string, locked: Set<string>, at = '\uffff'): string[] {
  if (!locked.size) return [];
  let kind: RecordType = type; let id: string | undefined; let drop: string | undefined;
  if (type === 'reversal') {
    const target = recs.find((r) => r.id === (payload as ReversalP)?.targetId);
    if (!target) return [];
    kind = target.type; drop = target.id;
    id = kind === 'setting' ? 'unit' : (target.payload as { entityId?: string })?.entityId;
  } else id = type === 'setting' ? 'unit' : (payload as { entityId?: string })?.entityId;
  if ((kind !== 'worker' && kind !== 'setting') || typeof id !== 'string') return [];
  const before = activeRecords(recs).map((r, i) => ({ r, i })).filter(({ r }) => r.type === kind && (kind === 'setting' || (r.payload as { entityId?: string })?.entityId === id))
    .map(({ r, i }) => ({ id: r.id, v: { day: r.day, at: r.at, i, p: r.payload } }));
  if (!before.length && kind === 'setting') return []; // a unit's first setting (no locks exist before it)
  const after = drop ? before.filter((x) => x.id !== drop) : [...before, { id: '', v: { day, at, i: Number.MAX_SAFE_INTEGER, p: payload } }];
  const sig = kind === 'worker'
    ? (list: typeof before, m: string) => workerSignature(list.map((x) => x.v as Version<WorkerP>), m)
    : (list: typeof before, m: string) => settingSignature(list.map((x) => x.v as Version<SettingP>), m);
  return [...locked].sort().filter((m) => sig(before, m) !== sig(after, m));
}

/** #33: an item's unit is fixed once any movement names it, also one later reversed (a refused one does not count). */
export function unitLocked(recs: Rec[], itemId: string): boolean {
  return recs.some((r) => r.sync !== 'rejected' && MOVE_TYPES.has(r.type)
    && ((r.type === 'delivery' ? (r.payload as { finishedItemId?: string })?.finishedItemId : (r.payload as { itemId?: string })?.itemId) === itemId));
}
