// Sprint 3: a locked month keeps its pay values (#30); the worker page carries the worker's own earlier versions
// without the access code (#30); an item's unit is fixed after its first movement (#33). Units stay apart.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, bootstrapUnit, makeRec, sync, UNIT_KEY, authHeaders, addStaff } from './helpers.mjs';

let srv, A, B;
test.before(async () => {
  srv = await startTestServer();
  A = await bootstrapUnit(srv.base); // its setting is dated 2026-10-23 (makeRec default)
  B = await bootstrapUnit(srv.base);
});
test.after(async () => { await srv.stop(); });

const rec = (u, type, payload, day) => makeRec(type, payload, { unitId: u.unitId, by: u.ownerId, role: 'owner', day });
const push = async (u, recs) => (await sync(srv.base, u.unitId, UNIT_KEY, recs, 0, u.token)).body;
const reasons = (body) => body.rejected.map((x) => x.reason);
const setting = (over = {}) => ({ entityId: 'unit', unitName: 'Test Unit', ownerPhone: '9999999999', lang: 'hi', workingDaysPerMonth: 26, photoRequiredAbovePaise: 200000, holidays: [], ...over });
const daily = (over = {}) => ({ entityId: 'w-d', name: 'Daily', jobTitle: 'weaver', payType: 'daily', dailyRatePaise: 40000, otRatePaise: 0, joinedOn: '2026-10-01', active: true, accessCode: '4821', ...over });

test('#30: pay values of a locked month cannot change; later months can', async () => {
  const v1 = rec(A, 'worker', daily(), '2026-10-01');
  // w-l: employment backdated to 1 November, entered on 5 December before November was locked.
  const late = rec(A, 'worker', daily({ entityId: 'w-l', joinedOn: '2026-11-01' }), '2026-12-05');
  // w-s: entered on 5 December at ₹40 and changed the same day to ₹400; November uses the first recorded version (₹40).
  const sFirst = rec(A, 'worker', daily({ entityId: 'w-s', joinedOn: '2026-11-01', dailyRatePaise: 4000 }), '2026-12-05');
  const sSame = rec(A, 'worker', daily({ entityId: 'w-s', joinedOn: '2026-11-01' }), '2026-12-05');
  assert.deepEqual(reasons(await push(A, [v1, late, sFirst, sSame, rec(A, 'period_lock', { month: '2026-11' }, '2026-12-06')])), []);
  // While November is locked: undoing the same-day change leaves November as it is (accepted); undoing the first
  // version would change it (refused).
  assert.deepEqual(reasons(await push(A, [rec(A, 'reversal', { targetId: sFirst.id, reason: 'typo' }, '2026-12-06')])), ['period_locked']);
  assert.deepEqual(reasons(await push(A, [rec(A, 'reversal', { targetId: sSame.id, reason: 'not needed' }, '2026-12-06')])), []);

  // A December raise leaves November with its own version: accepted.
  const raise = rec(A, 'worker', daily({ dailyRatePaise: 45000 }), '2026-12-01');
  assert.deepEqual(reasons(await push(A, [raise])), []);
  // The same kind of change dated inside locked November: refused. A name-only edit there (carrying November's own
  // ₹400, as a phone offline since November would send it) changes no pay value: accepted.
  assert.deepEqual(reasons(await push(A, [rec(A, 'worker', daily({ dailyRatePaise: 46000 }), '2026-11-20')])), ['period_locked']);
  assert.deepEqual(reasons(await push(A, [rec(A, 'worker', daily({ dailyRatePaise: 40000, name: 'Daily Two' }), '2026-11-20')])), []);
  // Moving the joining date of an existing worker into the locked month changes it: refused.
  const later = rec(A, 'worker', daily({ entityId: 'w-j', joinedOn: '2026-12-01' }), '2026-12-01');
  assert.deepEqual(reasons(await push(A, [later])), []);
  assert.deepEqual(reasons(await push(A, [rec(A, 'worker', daily({ entityId: 'w-j', joinedOn: '2026-11-01' }), '2026-12-02')])), ['period_locked']);

  // Unit name and slip sections are not pay values: accepted even dated in November (with November's 26 days).
  assert.deepEqual(reasons(await push(A, [rec(A, 'setting', setting({ unitName: 'Renamed', slipSections: { signature: false } }), '2026-11-16')])), []);
  // Payroll settings: working days changed in December accepted; dated in November refused.
  assert.deepEqual(reasons(await push(A, [rec(A, 'setting', setting({ unitName: 'Renamed', workingDaysPerMonth: 30 }), '2026-12-02')])), []);
  assert.deepEqual(reasons(await push(A, [rec(A, 'setting', setting({ unitName: 'Renamed', workingDaysPerMonth: 25 }), '2026-11-20')])), ['period_locked']);
  // Holidays are one dated list: adding one inside locked November is refused, one in December accepted.
  assert.deepEqual(reasons(await push(A, [rec(A, 'setting', setting({ unitName: 'Renamed', workingDaysPerMonth: 30, holidays: ['2026-11-09'] }), '2026-12-03')])), ['period_locked']);
  assert.deepEqual(reasons(await push(A, [rec(A, 'setting', setting({ unitName: 'Renamed', workingDaysPerMonth: 30, holidays: ['2026-12-25'] }), '2026-12-03')])), []);

  // A new worker whose joining date reaches locked November would add a paid row to it: refused, on or before the
  // month end; a joining date after it is fine. Nothing is stored for the refused one.
  assert.deepEqual(reasons(await push(A, [rec(A, 'worker', daily({ entityId: 'w-new', joinedOn: '2026-10-15' }), '2026-12-07')])), ['period_locked']);
  assert.deepEqual(reasons(await push(A, [rec(A, 'worker', daily({ entityId: 'w-new', joinedOn: '2026-11-30' }), '2026-12-07')])), ['period_locked']);
  assert.deepEqual(reasons(await push(A, [rec(A, 'worker', daily({ entityId: 'w-new', joinedOn: '2026-12-01' }), '2026-12-07')])), []);
  const stored = (await sync(srv.base, A.unitId, UNIT_KEY, [], 0, A.token)).body.records.filter((r) => r.type === 'worker' && r.payload.entityId === 'w-new');
  assert.deepEqual(stored.map((r) => r.payload.joinedOn), ['2026-12-01']);
  // w-l: November uses the first recorded rate (₹400), so a December raise leaves it as it was: accepted.
  const lateRaise = rec(A, 'worker', daily({ entityId: 'w-l', joinedOn: '2026-11-01', dailyRatePaise: 50000 }), '2026-12-20');
  assert.deepEqual(reasons(await push(A, [lateRaise])), []);
  // Undoing the first recorded version, which locked November uses: refused. Undoing a December raise: accepted.
  assert.deepEqual(reasons(await push(A, [rec(A, 'reversal', { targetId: late.id, reason: 'mistake' }, '2026-12-21')])), ['period_locked']);
  assert.deepEqual(reasons(await push(A, [rec(A, 'reversal', { targetId: lateRaise.id, reason: 'mistake' }, '2026-12-21')])), []);
  assert.deepEqual(reasons(await push(A, [rec(A, 'reversal', { targetId: raise.id, reason: 'mistake' }, '2026-12-21')])), []);

  // Unlock in the same push, then the November-dated change goes through (the existing correction path).
  const lock = (await sync(srv.base, A.unitId, UNIT_KEY, [], 0, A.token)).body.records.find((r) => r.type === 'period_lock');
  const body = await push(A, [rec(A, 'reversal', { targetId: lock.id, reason: 'rate was wrong' }, '2026-12-22'), rec(A, 'worker', daily({ dailyRatePaise: 41000, name: 'Daily Two' }), '2026-11-20')]);
  assert.deepEqual(reasons(body), []);
});

test('#30: the worker page carries this worker\'s versions, without the access code, and nobody else\'s', async () => {
  const w = daily({ entityId: 'w-page', accessCode: '7777' });
  const other = daily({ entityId: 'w-other', name: 'Other', accessCode: '1111' });
  assert.deepEqual(reasons(await push(A, [rec(A, 'worker', w, '2026-10-01'), rec(A, 'worker', other, '2026-10-01'), rec(A, 'worker', { ...w, dailyRatePaise: 45000 }, '2026-12-01')])), []);
  // Unit B has a worker with the same entity id.
  assert.deepEqual(reasons(await push(B, [rec(B, 'worker', daily({ entityId: 'w-page', name: 'B worker', dailyRatePaise: 99900 }), '2026-10-01')])), []);
  const r = await fetch(`${srv.base}/api/worker-links`, { method: 'POST', headers: authHeaders(A.unitId, UNIT_KEY, A.token), body: JSON.stringify({ workerId: 'w-page' }) });
  const { token: wt } = await r.json();
  const raw = await (await fetch(`${srv.base}/api/w/${wt}`)).text();
  const body = JSON.parse(raw);
  assert.ok(Array.isArray(body.workerVersions), 'workerVersions is sent');
  assert.deepEqual(body.workerVersions.map((v) => v.payload.dailyRatePaise), [40000, 45000]);
  assert.ok(body.workerVersions.every((v) => v.type === 'worker' && v.payload.entityId === 'w-page' && v.unitId === A.unitId));
  assert.ok(!raw.includes('7777') && !raw.includes('1111') && !raw.includes('accessCode'), 'no access code anywhere in the answer');
  assert.ok(!raw.includes('B worker') && !raw.includes('99900'), 'nothing of unit B');
});

test('#33: an item\'s unit is fixed after its first movement, also a reversed one; units stay apart', async () => {
  const item = (over = {}) => ({ entityId: 'i-wool', name: 'Wool', kind: 'raw', unit: 'kg', lowStockQty: 0, active: true, ...over });
  assert.deepEqual(reasons(await push(A, [rec(A, 'item', item(), '2026-12-01')])), []);
  assert.deepEqual(reasons(await push(A, [rec(A, 'item', item({ unit: 'metre' }), '2026-12-01')])), [], 'no movement yet: the unit may change');
  const stockIn = rec(A, 'stock_in', { itemId: 'i-wool', qty: 25000 }, '2026-12-05');
  // In one push: the movement first, then a unit change → refused.
  assert.deepEqual(reasons(await push(A, [stockIn, rec(A, 'item', item({ unit: 'kg' }), '2026-12-05')])), ['unit_locked']);
  assert.deepEqual(reasons(await push(A, [rec(A, 'item', item({ unit: 'metre', name: 'Wool (fine)' }), '2026-12-06')])), [], 'same unit, other name: fine');
  assert.deepEqual(reasons(await push(A, [rec(A, 'reversal', { targetId: stockIn.id, reason: 'wrong' }, '2026-12-06')])), []);
  assert.deepEqual(reasons(await push(A, [rec(A, 'item', item({ unit: 'pcs' }), '2026-12-07')])), ['unit_locked'], 'a reversed movement still fixes the unit');
  // A delivery from a legacy finished item fixes its unit too.
  const fin = { entityId: 'i-fin', name: 'Kashan 8x10', kind: 'finished', unit: 'pcs', lowStockQty: 0, active: true };
  assert.deepEqual(reasons(await push(A, [rec(A, 'item', fin, '2026-12-01'), rec(A, 'finished_in', { itemId: 'i-fin', qty: 3000 }, '2026-12-02'),
    rec(A, 'order', { entityId: 'o-1', buyerId: 'b', orderNo: 'ORD-001', design: 'K', size: '8x10', qty: 3, dueDate: '2026-12-30', receivedOn: '2026-12-01' }, '2026-12-01')])), []);
  assert.deepEqual(reasons(await push(A, [rec(A, 'item', { ...fin, unit: 'kg' }, '2026-12-03')])), ['unit_locked']);
  // Undoing an item version so that an earlier unit would apply again: refused.
  const v = rec(A, 'item', item({ entityId: 'i-dye', name: 'Dye', unit: 'litre' }), '2026-12-01');
  const v2 = rec(A, 'item', item({ entityId: 'i-dye', name: 'Dye', unit: 'kg' }), '2026-12-01');
  assert.deepEqual(reasons(await push(A, [v, v2, rec(A, 'stock_in', { itemId: 'i-dye', qty: 1000 }, '2026-12-02')])), []);
  assert.deepEqual(reasons(await push(A, [rec(A, 'reversal', { targetId: v2.id, reason: 'x' }, '2026-12-03')])), ['unit_locked']);
  // Unit B: same entity id, no movement in B → B may change its unit.
  assert.deepEqual(reasons(await push(B, [rec(B, 'item', item(), '2026-12-01'), rec(B, 'item', item({ unit: 'pcs' }), '2026-12-02')])), []);
});

test('H-001 (#38): a month before the unit\'s first recorded setting is paid only by the owner', async () => {
  const { staffId, staffToken } = await addStaff(srv.base, B.unitId, B.ownerId, B.token); // B's first setting is dated 2026-10-23
  const pay = (month) => ({ workerId: 'w-pay', month, grossPaise: 100000, otPaise: 0, deductions: [], advanceRecoveredPaise: 0, netPaise: 100000, roundingPaise: 0, paidPaise: 100000, mode: 'cash' });
  const staffPay = (month, day) => makeRec('wage_payment', pay(month), { unitId: B.unitId, by: staffId, role: 'staff', day });
  const pushStaff = async (recs) => (await sync(srv.base, B.unitId, UNIT_KEY, recs, 0, staffToken)).body;
  assert.deepEqual(reasons(await pushStaff([staffPay('2026-09', '2026-10-25')])), ['owner_review']);
  assert.deepEqual(reasons(await pushStaff([staffPay('2026-10', '2026-10-31')])), [], 'the first setting is dated inside October');
  assert.deepEqual(reasons(await push(B, [rec(B, 'wage_payment', pay('2026-09'), '2026-10-25')])), [], 'the owner reviews and pays');
});

test('Sprint 3 blocker: a joining-date edit or undo that changes locked November is refused and stores no worker version', async () => {
  const C = await bootstrapUnit(srv.base);
  const { staffId, staffToken } = await addStaff(srv.base, C.unitId, C.ownerId, C.token);
  const pg = (await import('pg')).default;
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL }); await c.connect();
  const versions = async (id) => (await c.query(`SELECT json FROM ${srv.instance.db.schema}.records WHERE unit_id = $1 AND type = 'worker' AND json->'payload'->>'entityId' = $2 ORDER BY seq`, [C.unitId, id])).rows.map((r) => r.json.payload);
  try {
    const g = daily({ entityId: 'w-g', joinedOn: '2026-11-01' }); // ₹400 a day, no marks: November ₹2,000 under paid Sundays
    const r1 = rec(C, 'worker', daily({ entityId: 'w-r', joinedOn: '2026-11-01' }), '2026-11-01');
    const rMoved = rec(C, 'worker', daily({ entityId: 'w-r', joinedOn: '2026-11-20' }), '2026-11-25'); // before the lock
    assert.deepEqual(reasons(await push(C, [rec(C, 'setting', setting({ offDayPolicy: 'sundays' }), '2026-10-01'), rec(C, 'worker', g, '2026-11-01'), r1, rMoved,
      rec(C, 'period_lock', { month: '2026-11' }, '2026-12-01')])), []);

    // The reported change (joined 1 → 20 November: ₹2,000 → ₹800) and a move out of November: refused, nothing stored.
    assert.deepEqual(reasons(await push(C, [rec(C, 'worker', { ...g, joinedOn: '2026-11-20' }, '2026-12-03')])), ['period_locked']);
    assert.deepEqual(reasons(await push(C, [rec(C, 'worker', { ...g, joinedOn: '2026-12-02' }, '2026-12-03')])), ['period_locked']);
    assert.deepEqual((await versions('w-g')).map((p) => p.joinedOn), ['2026-11-01'], 'no worker version stored in PostgreSQL');
    // An operator: the same edit is refused the same way; a rate change keeps its own refusal.
    const st = (payload, day) => makeRec('worker', payload, { unitId: C.unitId, by: staffId, role: 'staff', day });
    const pushStaff = async (recs) => (await sync(srv.base, C.unitId, UNIT_KEY, recs, 0, staffToken)).body;
    assert.deepEqual(reasons(await pushStaff([st({ ...g, joinedOn: '2026-11-20' }, '2026-12-03')])), ['period_locked']);
    assert.deepEqual(reasons(await pushStaff([st({ ...g, joinedOn: '2026-11-20', dailyRatePaise: 50000 }, '2026-12-03')])), ['forbidden_rate_change']);
    assert.equal((await versions('w-g')).length, 1);

    // Legitimate: an earlier joining date (November still counts from its 1st) and a name-only edit are stored.
    assert.deepEqual(reasons(await push(C, [rec(C, 'worker', { ...g, joinedOn: '2026-10-15' }, '2026-12-04')])), []);
    const named = rec(C, 'worker', { ...g, joinedOn: '2026-10-15', name: 'Guddu Ram' }, '2026-12-05');
    assert.deepEqual(reasons(await push(C, [named])), []);
    assert.deepEqual((await versions('w-g')).map((p) => [p.joinedOn, p.name]), [['2026-11-01', 'Daily'], ['2026-10-15', 'Daily'], ['2026-10-15', 'Guddu Ram']]);

    // Reversals: undoing the version that moved w-r's joining date would put November back to the 1st: refused.
    // Undoing a name-only version changes nothing in November: accepted.
    assert.deepEqual(reasons(await push(C, [rec(C, 'reversal', { targetId: rMoved.id, reason: 'mistake' }, '2026-12-06')])), ['period_locked']);
    assert.deepEqual(reasons(await push(C, [rec(C, 'reversal', { targetId: named.id, reason: 'mistake' }, '2026-12-06')])), []);
    const reversals = (await c.query(`SELECT json FROM ${srv.instance.db.schema}.records WHERE unit_id = $1 AND type = 'reversal'`, [C.unitId])).rows.map((r) => r.json.payload.targetId);
    assert.deepEqual(reversals, [named.id], 'only the allowed reversal is stored');
  } finally { await c.end(); }
});
