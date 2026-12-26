// Sprint 3 (#30, #33): the server's copy of the history rules in app/src/domain/history.ts (same cases tested on both
// sides: app/src/domain/history.test.ts, server/test/history.test.mjs).
//  - A month uses the version of a worker's pay fields and of the unit's payroll settings in force at its end (latest
//    effective day on or before the month end; on one day the later entry). A month before the first recorded version
//    (backdated employment, history typed in later) uses the actual first recorded version: the earliest effective day,
//    then the earliest entry; no later version reaches back. Nothing else is filled in. Holidays are one list for every month.
//  - A worker or setting record, or a reversal of one, that would change the pay values of a locked month is refused
//    (`period_locked`). That includes a new worker whose joining date is on or before the end of a locked month.
//  - An item's unit is fixed once any movement names it, also one later reversed (`unit_locked`).

export const PAY_FIELDS = ['payType', 'salaryPaise', 'dailyRatePaise', 'pieceRatePaise', 'otRatePaise'];
const DEFAULT_OFF_DAY_POLICY = 'sundays_and_holidays';
const OFF_DAY_POLICIES = new Set(['none', 'sundays', 'sundays_and_holidays']);
const MOVE_TYPES = new Set(['stock_in', 'stock_out', 'stock_adjust', 'finished_in', 'delivery']);

const daysIn = (month) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };
const monthEnd = (month) => `${month}-${String(daysIn(month)).padStart(2, '0')}`;
const cmp = (a, b) => (a.day !== b.day ? (a.day < b.day ? -1 : 1) : a.at !== b.at ? (a.at < b.at ? -1 : 1) : a.i - b.i);

/** versions: [{ day, at, i, p }] */
export function versionAsOf(vs, month) {
  if (!vs.length) return undefined;
  const end = monthEnd(month);
  let best;
  for (const v of vs) if (v.day <= end && (!best || cmp(v, best) > 0)) best = v;
  if (best) return best.p;
  return firstRecorded(vs).p;
}
/** The actual first recorded version: earliest effective day, then earliest entry, then storage order (H-001 fallback). */
function firstRecorded(vs) {
  let first;
  for (const v of vs) if (!first || cmp(v, first) < 0) first = v;
  return first;
}
function latestByAt(vs) {
  let best;
  for (const v of vs) if (!best || v.at > best.at || (v.at === best.at && v.i > best.i)) best = v;
  return best?.p;
}
/**
 * A worker's pay values for `month`, or 'absent' when the month has no payroll for them (no worker, or not joined yet).
 * The joining day counts when it falls inside the month (paid off days start there); joining on or before the 1st is
 * the same for this month, so an earlier joining date leaves it as it was.
 */
function workerSignature(vs, month) {
  const joined = vs.length ? String(latestByAt(vs).joinedOn ?? '') : '';
  if (!vs.length || joined > monthEnd(month)) return 'absent';
  const v = versionAsOf(vs, month);
  const first = `${month}-01`;
  return JSON.stringify([joined > first ? joined : first, ...PAY_FIELDS.map((k) => v[k] ?? null)]);
}
function settingSignature(vs, month) {
  if (!vs.length) return 'none';
  const v = versionAsOf(vs, month);
  const hol = latestByAt(vs).holidays;
  const holidays = (Array.isArray(hol) ? hol : []).filter((d) => typeof d === 'string' && d.startsWith(month)).sort();
  return JSON.stringify([v.workingDaysPerMonth ?? 26, OFF_DAY_POLICIES.has(v.offDayPolicy) ? v.offDayPolicy : DEFAULT_OFF_DAY_POLICY, v.overtimeEnabled === true, holidays]);
}

/**
 * State for one push, from the unit's stored records (row-level security keeps it to this unit).
 * rows: stored records of types worker, setting, item and the movement types, in seq order; reversed: Set of ids.
 */
export function historyState(rows, reversed) {
  const st = { n: 0, workers: new Map(), settings: [], items: new Map(), moved: new Set(), byId: new Map() };
  for (const r of rows) addRecord(st, r, reversed.has(r.id));
  return st;
}
function addRecord(st, r, isReversed = false) {
  const p = r?.payload;
  if (!p || typeof p !== 'object') return;
  if (MOVE_TYPES.has(r.type)) { const itemId = r.type === 'delivery' ? p.finishedItemId : p.itemId; if (typeof itemId === 'string' && itemId) st.moved.add(itemId); return; } // a reversed one counts too
  if (isReversed) return;
  const v = { id: r.id, day: String(r.day ?? ''), at: String(r.at ?? ''), i: st.n++, p };
  if (r.type === 'setting') st.settings.push(v);
  else if ((r.type === 'worker' || r.type === 'item') && typeof p.entityId === 'string') {
    const map = r.type === 'worker' ? st.workers : st.items;
    map.set(p.entityId, [...(map.get(p.entityId) ?? []), v]);
  } else return;
  st.byId.set(r.id, { type: r.type, v });
}
/** After an accepted record: later records of the same push see it. */
export function applyHistory(st, rec, target) {
  if (!st) return;
  if (rec.type === 'reversal') {
    const hit = target && st.byId.get(target.id);
    if (!hit) return;
    const list = hit.type === 'setting' ? st.settings : (hit.type === 'worker' ? st.workers : st.items).get(hit.v.p.entityId) ?? [];
    const kept = list.filter((x) => x.id !== target.id);
    if (hit.type === 'setting') st.settings = kept; else (hit.type === 'worker' ? st.workers : st.items).set(hit.v.p.entityId, kept);
    st.byId.delete(target.id);
    return;
  }
  addRecord(st, rec);
}

/** Locked months whose pay values this record would change (empty = fine). */
export function lockedPayChange(st, rec, target, locked) {
  if (!st || !locked?.size) return [];
  let kind = rec.type; let list; let after;
  if (rec.type === 'reversal') {
    const hit = target && st.byId.get(target.id);
    if (!hit || (hit.type !== 'worker' && hit.type !== 'setting')) return [];
    kind = hit.type;
    list = kind === 'setting' ? st.settings : st.workers.get(hit.v.p.entityId) ?? [];
    after = list.filter((x) => x.id !== target.id);
  } else if (rec.type === 'worker' || rec.type === 'setting') {
    list = rec.type === 'setting' ? st.settings : st.workers.get(rec.payload?.entityId) ?? [];
    if (!list.length && rec.type === 'setting') return []; // a unit's first setting (no locks exist before it)
    after = [...list, { id: rec.id, day: String(rec.day), at: String(rec.at ?? ''), i: Number.MAX_SAFE_INTEGER, p: rec.payload }];
  } else return [];
  const sig = kind === 'worker' ? workerSignature : settingSignature;
  return [...locked].sort().filter((m) => sig(list, m) !== sig(after, m));
}

/** H-001 (#38): true when `month` ends before the unit's first recorded setting (its payroll uses that setting as a fallback). */
export function settingsFallback(st, month) {
  if (!st?.settings.length || typeof month !== 'string' || !/^\d{4}-\d{2}$/.test(month)) return false;
  const end = monthEnd(month);
  return !st.settings.some((v) => v.day <= end);
}

/** `unit_locked` when this item record (or the reversal of an item version) would change the unit of an item that has moved. */
export function unitProblem(st, rec, target) {
  if (!st) return '';
  let entityId; let before; let afterUnit;
  if (rec.type === 'item') {
    entityId = rec.payload?.entityId;
    before = latestByAt(st.items.get(entityId) ?? []);
    afterUnit = rec.payload?.unit;
  } else if (rec.type === 'reversal') {
    const hit = target && st.byId.get(target.id);
    if (!hit || hit.type !== 'item') return '';
    entityId = hit.v.p.entityId;
    const list = st.items.get(entityId) ?? [];
    before = latestByAt(list);
    afterUnit = latestByAt(list.filter((x) => x.id !== target.id))?.unit;
  } else return '';
  if (!before || !st.moved.has(entityId)) return '';
  return before.unit !== afterUnit ? 'unit_locked' : '';
}
