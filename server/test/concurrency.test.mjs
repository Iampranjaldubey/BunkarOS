// #24 (R01): pushes of one unit that write records run one at a time, and a pull never skips a committed record.
//
// How a push is held open without sleeps: a separate test connection inserts an uncommitted row with a chosen
// record id (the "barrier"). A push that carries that id stops at exactly that record's insert, after it has
// read and checked the unit's state, until the test rolls the row back. The tests then read pg_stat_activity
// and pg_blocking_pids to see whether a second request has already answered or is waiting behind the first.
import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import * as dbm from '../db.mjs';
import { startTestServer, bootstrapUnit, addStaff, makeRec, authHeaders, adminHeaders, UNIT_KEY, istToday } from './helpers.mjs';

const DB_URL = process.env.DATABASE_URL || 'postgres://bunkar:bunkar@localhost:5432/bunkar';
let srv; let observer;
const open = new Set(); const servers = [];

test.before(async () => {
  srv = await startTestServer(); servers.push(srv);
  observer = await connect();
});
test.after(async () => {
  for (const c of open) await c.end().catch(() => {}); // a held row still open after a failed test is rolled back here
  for (const s of servers) await s.stop();
});

async function connect() {
  const c = new pg.Client({ connectionString: DB_URL });
  c.on('error', () => {});
  await c.connect(); open.add(c);
  return c;
}
async function waitFor(what, fn, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 10)); // poll interval only; every step waits for a condition
  }
}
const blockedBy = async (pid) => (await observer.query('SELECT pid FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))', [pid])).rows.map((r) => r.pid);
function track(promise) { const t = { done: false }; t.promise = promise.finally(() => { t.done = true; }); return t; }
/** 'finished' once the request has answered, 'waiting' while it is queued behind session `pid`. */
const finishedOrWaiting = (t, pid) => waitFor('the second request to answer or wait', async () => (t.done ? 'finished' : (await blockedBy(pid)).length ? 'waiting' : null));

// ---------- units, records, requests ----------
async function newUnit(s = srv) {
  const u = await bootstrapUnit(s.base);
  const st = await addStaff(s.base, u.unitId, u.ownerId, u.token);
  return { s, base: s.base, schema: s.instance.db.schema, ...u, ...st };
}
const own = (u, type, payload, over = {}) => makeRec(type, payload, { unitId: u.unitId, by: u.ownerId, role: 'owner', day: istToday(), ...over });
const stf = (u, type, payload, over = {}) => makeRec(type, payload, { unitId: u.unitId, by: u.staffId, role: 'staff', day: istToday(), ...over });
async function push(u, token, records, { since = 0, limit } = {}) {
  const res = await fetch(`${u.base}/api/sync`, { method: 'POST', headers: authHeaders(u.unitId, UNIT_KEY, token), body: JSON.stringify({ records, since, ...(limit ? { limit } : {}) }) });
  return { status: res.status, body: await res.json() };
}
/** What the database holds for the unit, in seq order (read directly, not through the API). */
const stored = async (u) => (await observer.query(`SELECT seq::int AS seq, id, type, json FROM ${u.schema}.records WHERE unit_id = $1 ORDER BY seq`, [u.unitId])).rows;
const reversedIds = (rows) => new Set(rows.filter((r) => r.type === 'reversal').map((r) => r.json.payload.targetId));
const active = (rows, type) => { const rev = reversedIds(rows); return rows.filter((r) => r.type === type && !rev.has(r.id)); };
const payment = (workerId, month, paise = 100_000) => ({ workerId, month, grossPaise: paise, otPaise: 0, deductions: [], advanceRecoveredPaise: 0, netPaise: paise, roundingPaise: 0, paidPaise: paise, mode: 'cash', snapshot: { present: 26, half: 0, absent: 0, otHours: 0, pieces: 0, payType: 'monthly', ratePaise: paise } });
const worker = (entityId) => ({ entityId, name: entityId, jobTitle: 'weaver', payType: 'daily', dailyRatePaise: 40_000, otRatePaise: 0, joinedOn: '2026-01-01', active: true });

/** Hold an uncommitted row with record id `id` for the unit on a separate connection. */
async function holdId(u, id) {
  const c = await connect();
  await c.query('BEGIN');
  await c.query(`INSERT INTO ${u.schema}.records (id, unit_id, type, json, at, day) VALUES ($1, $2, 'usage', '{}', '', '')`, [id, u.unitId]);
  const pid = (await c.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  return { pid, release: async () => { await c.query('ROLLBACK'); await c.end(); open.delete(c); } };
}
/** Start a push whose last (or first) record is the barrier; returns once that push waits at the barrier. */
async function heldPush(u, records, { staff = false, since = 0, barrierFirst = false } = {}) {
  const barrier = (staff ? stf : own)(u, 'usage', { screen: 'barrier' });
  const h = await holdId(u, barrier.id);
  const t = track(push(u, staff ? u.staffToken : u.token, barrierFirst ? [barrier, ...records] : [...records, barrier], { since }));
  const [pid] = await waitFor('the push to reach the held record', async () => {
    if (t.done) throw new Error('the push answered before reaching the held record: ' + JSON.stringify(await t.promise));
    const b = await blockedBy(h.pid); return b.length ? b : null;
  });
  return { t, pid, barrier, release: h.release };
}

// ---------- pool hygiene ----------
const SETTINGS_SQL = "SELECT current_setting('lock_timeout') AS lock, current_setting('statement_timeout') AS statement, current_setting('idle_in_transaction_session_timeout') AS idle";
/** No connection left checked out, none inside an old transaction, none still carrying a push's timeouts. */
async function poolIsClean(s) {
  const pool = s.instance.db.pool;
  assert.equal(pool.waitingCount, 0, 'no request waits for a connection');
  assert.equal(pool.idleCount, pool.totalCount, 'every connection is back in the pool');
  const defaults = (await observer.query(SETTINGS_SQL)).rows[0];
  const clients = await Promise.all(Array.from({ length: pool.options.max }, () => pool.connect()));
  try {
    for (const c of clients) {
      const r = (await c.query(`${SETTINGS_SQL}, now() = statement_timestamp() AS fresh`)).rows[0];
      assert.deepEqual({ lock: r.lock, statement: r.statement, idle: r.idle }, defaults, 'no timeout setting left on a pooled connection');
      assert.equal(r.fresh, true, 'no pooled connection is still inside an earlier transaction');
    }
  } finally { for (const c of clients) c.release(); }
}

// ---------- the guarantee's building blocks ----------
test('every records insert needs the unit write lock; a unit without a row gets no lock; seq is handed out in order', async () => {
  assert.equal(typeof dbm.lockUnitForWrite, 'function', 'db.mjs exports lockUnitForWrite');
  const db = srv.instance.db;
  const r = (unitId) => ({ id: 'guard-' + Math.random().toString(36).slice(2, 12), unitId, type: 'usage', rec: { at: new Date().toISOString(), day: istToday() } });
  await dbm.withUnit(db, 'no-such-unit', async (x) => {
    assert.equal(await dbm.lockUnitForWrite(x, 'no-such-unit'), undefined, 'no row, no lock');
    await assert.rejects(dbm.insertRecord(x, r('no-such-unit')), /write_lock_required/);
  });
  const u = await newUnit();
  const rec = r(u.unitId);
  await assert.rejects(dbm.withUnit(db, u.unitId, (x) => dbm.insertRecord(x, rec)), /write_lock_required/, 'an insert without the lock is refused');
  await dbm.withUnit(db, u.unitId, async (x) => {
    assert.equal((await dbm.lockUnitForWrite(x, u.unitId)).unit_id, u.unitId);
    await assert.rejects(dbm.insertRecord(x, r('another-unit')), /write_lock_required/, 'the lock covers its own unit only');
  });
  assert.equal((await stored(u)).some((x) => x.id === rec.id), false);
  // The pull cursor relies on seq being handed out in time order: the sequence must not cache values per session.
  const cache = (await observer.query("SELECT cache_size::int AS n FROM pg_sequences WHERE schemaname = $1 AND sequencename = 'records_seq_seq'", [u.schema])).rows[0].n;
  assert.equal(cache, 1);
});

// ---------- Test 1 ----------
test('1. two devices pay the same worker for the same month: one payment is kept and totals count it once', async () => {
  const u = await newUnit();
  const payA = own(u, 'wage_payment', payment('w1', '2026-07'));
  const payB = stf(u, 'wage_payment', payment('w1', '2026-07'));
  const a = await heldPush(u, [payA]);                 // owner's PC: payment written, transaction still open
  const b = track(push(u, u.staffToken, [payB]));      // munshi's phone, a different record id
  const state = await finishedOrWaiting(b, a.pid);
  await a.release();
  const ra = await a.t.promise; const rb = await b.promise;
  assert.equal(ra.status, 200); assert.equal(rb.status, 200);
  assert.deepEqual(ra.body.accepted, [payA.id, a.barrier.id]);
  assert.deepEqual(rb.body.rejected, [{ id: payB.id, reason: 'duplicate_payment' }]);
  const pays = active(await stored(u), 'wage_payment').filter((r) => r.json.payload.workerId === 'w1' && r.json.payload.month === '2026-07');
  assert.deepEqual(pays.map((r) => r.id), [payA.id], 'one payment stored');
  assert.equal(pays.reduce((s, r) => s + r.json.payload.paidPaise, 0), 100_000, 'paid out once');
  assert.equal(state, 'waiting', 'the second payment waited for the first push');
});

// ---------- Test 2 ----------
const monthEntries = async (u, month) => (await stored(u)).filter((r) => r.type === 'attendance' && r.json.day.startsWith(month)).map((r) => r.id);

test('2a. a lock is being written while an entry for that month arrives: the entry is refused', async () => {
  const u = await newUnit(); const M = '2026-05';
  const lock = own(u, 'period_lock', { month: M });
  const att = stf(u, 'attendance', { workerId: 'w2', status: 'present', otHours: 0 }, { day: `${M}-12` });
  const a = await heldPush(u, [lock]);
  const b = track(push(u, u.staffToken, [att]));
  const state = await finishedOrWaiting(b, a.pid);
  await a.release();
  const ra = await a.t.promise; const rb = await b.promise;
  assert.deepEqual(ra.body.rejected, []);
  const rows = await stored(u);
  const lockSeq = rows.find((r) => r.id === lock.id).seq;
  assert.deepEqual(rows.filter((r) => r.type === 'attendance' && r.json.day.startsWith(M) && r.seq > lockSeq).map((r) => r.id), [], 'no entry of the month after its lock, in seq order');
  assert.deepEqual(rb.body.rejected, [{ id: att.id, reason: 'period_locked' }]);
  assert.equal(state, 'waiting', 'the entry waited for the lock push');
});

test('2b. an entry is being written while the owner locks its month: the lock answers only after the entry is final', async () => {
  const u = await newUnit(); const M = '2026-04';
  const att = stf(u, 'attendance', { workerId: 'w2', status: 'present', otHours: 0 }, { day: `${M}-12` });
  const lock = own(u, 'period_lock', { month: M });
  const b = await heldPush(u, [att], { staff: true });
  const a = track(push(u, u.token, [lock]));
  const atLock = a.promise.then(() => monthEntries(u, M)); // the month's entries when the owner is told "locked"
  const state = await finishedOrWaiting(a, b.pid);
  if (a.done) await atLock;
  await b.release();
  const ra = await a.promise; const rb = await b.t.promise;
  assert.deepEqual(ra.body.accepted, [lock.id]);
  assert.deepEqual(rb.body.rejected, []);
  const rows = await stored(u);
  assert.ok(rows.find((r) => r.id === att.id).seq < rows.find((r) => r.id === lock.id).seq, 'the entry comes before the lock');
  assert.deepEqual(await atLock, await monthEntries(u, M), 'nothing entered the month after the lock answered');
  assert.equal(state, 'waiting', 'the lock waited for the entry push');
});

// ---------- Test 3 ----------
test('3. two issues that do not fit the stock together: only one is accepted and the balance stays at or above zero', async () => {
  const u = await newUnit(); const item = 'yarn-3';
  assert.deepEqual((await push(u, u.token, [own(u, 'stock_in', { itemId: item, qty: 5000 })])).body.rejected, []);
  const outA = own(u, 'stock_out', { itemId: item, qty: 3000, purpose: 'production' });
  const outB = stf(u, 'stock_out', { itemId: item, qty: 3000, purpose: 'production' });
  const a = await heldPush(u, [outA]);
  const b = track(push(u, u.staffToken, [outB]));
  const state = await finishedOrWaiting(b, a.pid);
  await a.release();
  const ra = await a.t.promise; const rb = await b.promise;
  assert.deepEqual(ra.body.rejected, []);
  assert.deepEqual(rb.body.rejected, [{ id: outB.id, reason: 'insufficient_stock' }]);
  const rows = await stored(u);
  const balance = active(rows, 'stock_in').reduce((s, r) => s + r.json.payload.qty, 0) - active(rows, 'stock_out').reduce((s, r) => s + r.json.payload.qty, 0);
  assert.equal(balance, 2000);
  assert.equal(state, 'waiting', 'the second issue waited for the first push');
});

// ---------- Test 4 ----------
test('4. two reservations of the same carpets: accepted reservations stay within stock', async () => {
  const u = await newUnit();
  const carpet = { entityId: 'c4', design: 'Kashan', lengthMilli: 8000, widthMilli: 10000, sizeUnit: 'ft', mode: 'quantity', photoIds: [], active: true };
  const order = (entityId, orderNo) => ({ entityId, buyerId: 'b1', orderNo, design: 'Kashan', size: '8x10', qty: 4, dueDate: '2026-12-31', receivedOn: istToday() });
  assert.deepEqual((await push(u, u.token, [own(u, 'carpet', carpet), own(u, 'carpet_in', { carpetId: 'c4', qty: 5 }), own(u, 'order', order('o1', 'ORD-1')), own(u, 'order', order('o2', 'ORD-2'))])).body.rejected, []);
  const resA = own(u, 'carpet_reserve', { carpetId: 'c4', orderId: 'o1', qty: 3 });
  const resB = stf(u, 'carpet_reserve', { carpetId: 'c4', orderId: 'o2', qty: 3 });
  const a = await heldPush(u, [resA]);
  const b = track(push(u, u.staffToken, [resB]));
  const state = await finishedOrWaiting(b, a.pid);
  await a.release();
  const ra = await a.t.promise; const rb = await b.promise;
  assert.deepEqual(ra.body.rejected, []);
  assert.deepEqual(rb.body.rejected, [{ id: resB.id, reason: 'insufficient_stock' }]);
  const reserved = active(await stored(u), 'carpet_reserve').reduce((s, r) => s + r.json.payload.qty, 0);
  assert.ok(reserved <= 5, `reserved ${reserved} of 5`);
  assert.equal(state, 'waiting', 'the second reservation waited for the first push');
});

// ---------- Test 5 ----------
const device = (token) => ({ token, cursor: 0, ids: [] });
const take = (d, body) => { d.ids.push(...body.records.map((r) => r.id)); d.cursor = body.cursor; };
async function drain(u, d, limit = 2) {
  for (let page = 0; page < 100; page++) {
    const r = await push(u, d.token, [], { since: d.cursor, limit });
    assert.equal(r.status, 200);
    take(d, r.body);
    if (r.body.records.length < limit) return;
  }
  throw new Error('pull did not end');
}

test('5. pushes overlap while a third device pages through pulls: every device ends with every committed record exactly once', async () => {
  const u = await newUnit();
  assert.deepEqual((await push(u, u.token, Array.from({ length: 5 }, (_, i) => own(u, 'worker', worker(`w5-${i}`))))).body.rejected, []);
  const A = device(u.token); const B = device(u.staffToken); const C = device(u.token);
  for (const d of [A, B, C]) await drain(u, d);           // several pages of history first
  const r1 = own(u, 'advance', { workerId: 'w5-0', amountPaise: 10_000, mode: 'cash' });
  const r2 = stf(u, 'advance', { workerId: 'w5-1', amountPaise: 20_000, mode: 'upi' });
  const a = await heldPush(u, [r1], { since: A.cursor });   // r1 has its seq, not yet committed
  const b = track(push(u, u.staffToken, [r2], { since: B.cursor }));
  const state = await finishedOrWaiting(b, a.pid);
  await drain(u, C);                                       // the third device pulls in the middle
  await a.release();
  take(A, (await a.t.promise).body); take(B, (await b.promise).body);
  for (const d of [C, A, B]) await drain(u, d);
  const all = (await stored(u)).map((r) => r.id).sort();
  for (const [name, d] of [['A', A], ['B', B], ['C', C]]) {
    assert.equal(d.ids.length, new Set(d.ids).size, `device ${name} received no record twice`);
    assert.deepEqual([...d.ids].sort(), all, `device ${name} has every committed record`);
  }
  assert.equal(state, 'waiting', 'the second push waited for the first');
});

// ---------- Test 6 ----------
test('6. the same record sent again after a lost answer is accepted once, with one effect', async () => {
  const u = await newUnit();
  const adv = stf(u, 'advance', { workerId: 'w6', amountPaise: 50_000, mode: 'cash' });
  assert.deepEqual((await push(u, u.staffToken, [adv])).body.accepted, [adv.id]); // the phone never sees this answer
  const retry = await push(u, u.staffToken, [adv]);
  assert.equal(retry.status, 200);
  assert.deepEqual(retry.body.accepted, [adv.id]);
  assert.deepEqual(retry.body.rejected, []);
  const advances = active(await stored(u), 'advance').filter((r) => r.json.payload.workerId === 'w6');
  assert.deepEqual(advances.map((r) => r.id), [adv.id]);
  assert.equal(advances.reduce((s, r) => s + r.json.payload.amountPaise, 0), 50_000);
});

// ---------- Test 7 ----------
test('7. a push that fails inside its transaction leaves nothing behind, frees the lock, and the next push works', async () => {
  const u = await newUnit();
  const adv = own(u, 'advance', { workerId: 'w7', amountPaise: 30_000, mode: 'cash' });
  const a = await heldPush(u, [adv]);
  await observer.query('SELECT pg_cancel_backend($1)', [a.pid]); // the push's statement fails mid-transaction
  const ra = await a.t.promise;
  assert.equal(ra.status, 503); assert.equal(ra.body.error, 'busy', 'a retryable answer');
  assert.equal((await stored(u)).some((r) => r.id === adv.id), false, 'nothing from the failed push is stored');
  // The lock was released: another push of the same unit finishes while the test still holds its row.
  const other = stf(u, 'advance', { workerId: 'w7', amountPaise: 1_000, mode: 'cash' });
  assert.deepEqual((await push(u, u.staffToken, [other])).body.accepted, [other.id]);
  await a.release();
  const again = await push(u, u.token, [adv]);
  assert.deepEqual(again.body.accepted, [adv.id]);
  assert.equal((await stored(u)).filter((r) => r.id === adv.id).length, 1);
  await poolIsClean(srv);
});

// ---------- Test 8 ----------
test('8. while one unit\'s push is held, another unit writes and the first unit can still pull', async () => {
  const u = await newUnit(); const v = await newUnit();
  const a = await heldPush(u, [own(u, 'advance', { workerId: 'w8', amountPaise: 5_000, mode: 'cash' })]);
  const vAdv = own(v, 'advance', { workerId: 'w8', amountPaise: 7_000, mode: 'cash' });
  assert.deepEqual((await push(v, v.token, [vAdv])).body.accepted, [vAdv.id], 'the other unit is not blocked');
  const pull = await push(u, u.staffToken, []);
  assert.equal(pull.status, 200, 'a pull of the held unit is not blocked');
  assert.equal(pull.body.records.some((r) => r.type === 'advance'), false, 'it does not see the uncommitted entry');
  assert.equal(a.t.done, false, 'the held push is still open');
  await a.release();
  assert.deepEqual((await a.t.promise).body.rejected, []);
});

// ---------- Test 9 ----------
test('9. related records in one push see the earlier ones; refused records do not stop the rest', async () => {
  const u = await newUnit(); const item = 'yarn-9';
  const lock = own(u, 'period_lock', { month: '2026-02' });
  const recs = [
    own(u, 'stock_in', { itemId: item, qty: 2000 }),
    own(u, 'stock_out', { itemId: item, qty: 1500, purpose: 'production' }),
    own(u, 'stock_out', { itemId: item, qty: 1000, purpose: 'production' }),          // 500 left: refused
    own(u, 'wage_payment', payment('w9', '2026-03')),
    own(u, 'wage_payment', payment('w9', '2026-03')),                                  // second payment: refused
    lock,
    own(u, 'attendance', { workerId: 'w9', status: 'present', otHours: 0 }, { day: '2026-02-15' }), // locked: refused
    own(u, 'reversal', { targetId: lock.id, reason: 'reopen' }),                       // unlock in the same push
    own(u, 'attendance', { workerId: 'w9', status: 'present', otHours: 0 }, { day: '2026-02-16' }),
  ];
  const r = await push(u, u.token, recs);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.accepted, [0, 1, 3, 5, 7, 8].map((i) => recs[i].id));
  assert.deepEqual(r.body.rejected, [[2, 'insufficient_stock'], [4, 'duplicate_payment'], [6, 'period_locked']].map(([i, reason]) => ({ id: recs[i].id, reason })));
});

// ---------- Test 10 ----------
test('10. two tabs push the same record at once: one stored record, both answered accepted; a conflicting copy is refused', async () => {
  const u = await newUnit();
  const adv = own(u, 'advance', { workerId: 'w10', amountPaise: 70_000, mode: 'cash' });
  const a = await heldPush(u, [adv]);                  // tab 1
  const b = track(push(u, u.token, [adv]));            // tab 2, the same pending record
  const state = await finishedOrWaiting(b, a.pid);
  await a.release();
  const ra = await a.t.promise; const rb = await b.promise;
  assert.deepEqual(ra.body.rejected, []); assert.ok(ra.body.accepted.includes(adv.id));
  assert.deepEqual(rb.body.rejected, [], 'the second tab is not told "rejected"'); assert.deepEqual(rb.body.accepted, [adv.id]);
  let rows = await stored(u);
  assert.equal(rows.filter((r) => r.id === adv.id).length, 1);
  assert.equal(active(rows, 'advance').reduce((s, r) => s + r.json.payload.amountPaise, 0), 70_000);
  assert.equal(state, 'waiting', 'the second tab waited for the first');

  // The stored id with other content, or sent under another login, is refused; the stored record is unchanged.
  const changed = { ...adv, payload: { ...adv.payload, amountPaise: 90_000 } };
  assert.deepEqual((await push(u, u.token, [changed])).body.rejected, [{ id: adv.id, reason: 'duplicate_id' }]);
  assert.deepEqual((await push(u, u.staffToken, [adv])).body.rejected, [{ id: adv.id, reason: 'forged_author' }]);
  rows = await stored(u);
  assert.equal(rows.find((r) => r.id === adv.id).json.payload.amountPaise, 70_000);

  // Two tabs with different content under one id at the same time: the first is kept, the second refused.
  const adv2 = own(u, 'advance', { workerId: 'w10', amountPaise: 11_000, mode: 'cash' });
  const a2 = await heldPush(u, [adv2]);
  const b2 = track(push(u, u.token, [{ ...adv2, payload: { ...adv2.payload, amountPaise: 99_000 } }]));
  const state2 = await finishedOrWaiting(b2, a2.pid);
  await a2.release();
  assert.deepEqual((await a2.t.promise).body.rejected, []);
  assert.deepEqual((await b2.promise).body.rejected, [{ id: adv2.id, reason: 'duplicate_id' }]);
  assert.equal((await stored(u)).find((r) => r.id === adv2.id).json.payload.amountPaise, 11_000);
  assert.equal(state2, 'waiting', 'the conflicting tab waited for the first');

  // Another unit's id is refused and that unit's record is untouched.
  const v = await newUnit();
  const theirs = own(v, 'advance', { workerId: 'w10', amountPaise: 1_000, mode: 'cash' });
  assert.deepEqual((await push(v, v.token, [theirs])).body.rejected, []);
  const copy = own(u, 'advance', theirs.payload, { id: theirs.id });
  assert.deepEqual((await push(u, u.token, [copy])).body.rejected, [{ id: theirs.id, reason: 'duplicate_id' }]);
  assert.equal((await stored(v)).find((r) => r.id === theirs.id).json.unitId, v.unitId);

  // Records the server completes are still recognised on retry: a user edit keeps the stored PIN hash (SPEC-M11),
  // an operator edit keeps the stored prices while prices are hidden (SPEC-M13).
  const userEdit = own(u, 'user', { entityId: u.staffId, name: 'Munshi 2', phone: '', role: 'staff', active: true });
  assert.deepEqual((await push(u, u.token, [userEdit])).body.rejected, []);
  const userRetry = await push(u, u.token, [userEdit]);
  assert.deepEqual([userRetry.body.accepted, userRetry.body.rejected], [[userEdit.id], []]);
  const carpet = { entityId: 'c10', design: 'Kashan', lengthMilli: 8000, widthMilli: 10000, sizeUnit: 'ft', mode: 'quantity', photoIds: [], active: true };
  const setting = own(u, 'setting', { entityId: 'unit', unitName: 'Test Unit', ownerPhone: '9999999999', lang: 'hi', workingDaysPerMonth: 26, photoRequiredAbovePaise: 200000, holidays: [], operatorPerms: { addEntries: true, seePrices: false } });
  assert.deepEqual((await push(u, u.token, [own(u, 'carpet', { ...carpet, pricePaise: 500_000 }), setting])).body.rejected, []);
  const opEdit = stf(u, 'carpet', { ...carpet, notes: 'operator edit' });
  assert.deepEqual((await push(u, u.staffToken, [opEdit])).body.rejected, []);
  const opRetry = await push(u, u.staffToken, [opEdit]);
  assert.deepEqual([opRetry.body.accepted, opRetry.body.rejected], [[opEdit.id], []]);
});

// ---------- Test 11 ----------
const setStatus = async (u, status) => {
  const r = await fetch(`${u.base}/api/admin/units/${u.unitId}/org`, { method: 'POST', headers: adminHeaders(u.adminToken), body: JSON.stringify({ status, reason: 'test' }) });
  return { status: r.status, body: await r.json() };
};

test('11a. a founder pauses the unit while a push is open: the pause takes effect after that push, nothing is written after it', async () => {
  const u = await newUnit();
  const adv = stf(u, 'advance', { workerId: 'w11', amountPaise: 8_000, mode: 'cash' });
  const a = await heldPush(u, [adv], { staff: true, barrierFirst: true });
  const pause = track(setStatus(u, 'paused'));
  const atPause = pause.promise.then(async () => (await stored(u)).map((r) => r.id)); // what is stored when "paused" is answered
  const state = await finishedOrWaiting(pause, a.pid);
  if (pause.done) await atPause;
  await a.release();
  const ra = await a.t.promise; const rp = await pause.promise;
  assert.equal(rp.status, 200); assert.equal(rp.body.org.status, 'paused');
  assert.deepEqual(ra.body.rejected, [], 'the push ran before the pause');
  assert.deepEqual(await atPause, (await stored(u)).map((r) => r.id), 'nothing was written after the pause answered');
  assert.equal(state, 'waiting', 'the pause waited for the open push');
  // Paused behaviour is unchanged: new entries refused, pull allowed, a retry of a stored record still accepted.
  const later = stf(u, 'advance', { workerId: 'w11', amountPaise: 1_000, mode: 'cash' });
  const r = await push(u, u.staffToken, [later, adv]);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.rejected, [{ id: later.id, reason: 'org_paused' }]);
  assert.deepEqual(r.body.accepted, [adv.id]);
  assert.equal(r.body.org.status, 'paused');
  assert.ok(r.body.records.some((x) => x.id === adv.id));
});

test('11b. a push that waits for the unit while a pause commits reads the new status and writes nothing', async () => {
  const u = await newUnit();
  const holder = await connect();
  await holder.query('BEGIN');
  await holder.query(`UPDATE ${u.schema}.units SET status = 'paused' WHERE unit_id = $1`, [u.unitId]); // the founder's update, not yet committed
  const pid = (await holder.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  const adv = stf(u, 'advance', { workerId: 'w11', amountPaise: 2_000, mode: 'cash' });
  const b = track(push(u, u.staffToken, [adv])); // its key check still sees "active"
  const state = await finishedOrWaiting(b, pid);
  await holder.query('COMMIT'); await holder.end(); open.delete(holder);
  const rb = await b.promise;
  assert.deepEqual(rb.body.rejected, [{ id: adv.id, reason: 'org_paused' }]);
  assert.equal(rb.body.org.status, 'paused');
  assert.equal((await stored(u)).some((r) => r.id === adv.id), false);
  assert.equal((await setStatus(u, 'active')).status, 200);
  assert.equal(state, 'waiting', 'the push waited for the pause to commit');
  assert.deepEqual((await push(u, u.staffToken, [adv])).body.accepted, [adv.id], 'accepted once active again');
});

// ---------- Test 12 ----------
test('12a. a push that cannot get the unit in time gets 503 busy, writes nothing, leaks nothing, and the retry works', async () => {
  const s = await startTestServer({ writeLimits: { lockTimeoutMs: 300 } }); servers.push(s);
  const u = await newUnit(s);
  const holder = await connect();
  await holder.query('BEGIN');
  await holder.query(`SELECT 1 FROM ${u.schema}.units WHERE unit_id = $1 FOR NO KEY UPDATE`, [u.unitId]);
  const adv = own(u, 'advance', { workerId: 'w12', amountPaise: 4_000, mode: 'cash' });
  let r;
  try { r = await push(u, u.token, [adv]); } finally { await holder.query('ROLLBACK'); await holder.end(); open.delete(holder); }
  assert.equal(r.status, 503); assert.equal(r.body.error, 'busy');
  assert.equal((await stored(u)).some((x) => x.id === adv.id), false, 'nothing written');
  await poolIsClean(s);
  const retry = await push(u, u.token, [adv]);
  assert.deepEqual([retry.status, retry.body.accepted, retry.body.rejected], [200, [adv.id], []]);
  const next = own(u, 'advance', { workerId: 'w12', amountPaise: 1_000, mode: 'upi' });
  assert.deepEqual((await push(u, u.token, [next])).body.accepted, [next.id]);
  assert.equal((await push(u, u.token, [])).status, 200);
  assert.equal(active(await stored(u), 'advance').length, 2);
  await poolIsClean(s);
});

test('12b. a statement that runs past the push limit ends the push: 503 busy, rolled back, connection reusable', async () => {
  const s = await startTestServer({ writeLimits: { lockTimeoutMs: 5000, statementTimeoutMs: 300 } }); servers.push(s);
  const u = await newUnit(s);
  const adv = own(u, 'advance', { workerId: 'w12', amountPaise: 6_000, mode: 'cash' });
  const barrier = own(u, 'usage', { screen: 'barrier' });
  const h = await holdId(u, barrier.id);
  const t = track(push(u, u.token, [adv, barrier]));
  try { await waitFor('the statement limit to end the push', async () => t.done, 5000); } finally { await h.release(); }
  const r = await t.promise;
  assert.equal(r.status, 503); assert.equal(r.body.error, 'busy');
  assert.equal((await stored(u)).some((x) => x.id === adv.id), false, 'the record before the slow one was rolled back');
  await poolIsClean(s);
  assert.deepEqual((await push(u, u.token, [adv, barrier])).body.rejected, []);
});

test('a third writing push of one unit gets 503 busy at once instead of taking a pooled connection; other units go on', async () => {
  const u = await newUnit(); const v = await newUnit();
  const first = own(u, 'advance', { workerId: 'wc', amountPaise: 1_000, mode: 'cash' });
  const second = stf(u, 'advance', { workerId: 'wc', amountPaise: 2_000, mode: 'cash' });
  const third = own(u, 'advance', { workerId: 'wc', amountPaise: 3_000, mode: 'upi' });
  const a = await heldPush(u, [first]);
  const b = track(push(u, u.staffToken, [second]));
  assert.equal(await finishedOrWaiting(b, a.pid), 'waiting');
  const c = await push(u, u.token, [third]);
  assert.deepEqual([c.status, c.body.error], [503, 'busy'], 'the third push is turned away');
  assert.equal(a.t.done, false, 'it did not wait for the open push');
  const vAdv = own(v, 'advance', { workerId: 'wc', amountPaise: 4_000, mode: 'cash' });
  assert.deepEqual((await push(v, v.token, [vAdv])).body.accepted, [vAdv.id], 'another unit still writes');
  assert.equal((await push(u, u.token, [])).status, 200, 'a pull of the busy unit still works');
  await a.release();
  assert.deepEqual((await a.t.promise).body.rejected, []);
  assert.deepEqual((await b.promise).body.accepted, [second.id]);
  assert.deepEqual((await push(u, u.token, [third])).body.accepted, [third.id], 'the retry is accepted');
  assert.deepEqual(active(await stored(u), 'advance').map((r) => r.id).sort(), [first.id, second.id, third.id].sort());
  await poolIsClean(srv);
});

test('pushes leave no timeout setting or open transaction on pooled connections', async () => {
  const u = await newUnit();
  for (let i = 0; i < 10; i++) assert.equal((await push(u, u.token, [own(u, 'advance', { workerId: 'wp', amountPaise: 100 + i, mode: 'cash' })])).status, 200);
  await poolIsClean(srv);
});
