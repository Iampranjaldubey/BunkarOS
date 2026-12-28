// Sprint 4A delivery integrity (L-001): every delivery within the order's pending quantity (#35), order versions and
// their undos never below what was delivered (#44), an order undo inside one push seen by the rest of it (#47), and an
// undo of an entry the server refused in the same push gives nothing back. Checked on the answers and on the rows
// PostgreSQL holds.
import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { startTestServer, bootstrapUnit, addStaff, makeRec, sync, UNIT_KEY, istToday } from './helpers.mjs';

let srv, unitId, ownerId, token, adminToken, staff, c;
test.before(async () => {
  srv = await startTestServer();
  ({ unitId, ownerId, token, adminToken } = await bootstrapUnit(srv.base));
  staff = await addStaff(srv.base, unitId, ownerId, token, 'op-del');
  c = new pg.Client({ connectionString: process.env.DATABASE_URL }); await c.connect();
});
test.after(async () => { await c?.end(); await srv.stop(); });

let tick = 0;
const later = () => new Date(Date.now() + 1000 * ++tick).toISOString();
const o = (type, payload, day = istToday()) => makeRec(type, payload, { unitId, by: ownerId, role: 'owner', day, at: later() });
const op = (type, payload, day = istToday()) => makeRec(type, payload, { unitId, by: staff.staffId, role: 'staff', day, at: later() });
const push = async (recs, tok = token) => (await sync(srv.base, unitId, UNIT_KEY, recs, 0, tok)).body;
const reasons = (b) => b.rejected.map((x) => x.reason);
const order = (entityId, qty, over = {}) => ({ entityId, buyerId: 'b1', orderNo: entityId.toUpperCase(), design: 'Kashan', size: '8x10', qty, dueDate: '2027-01-31', receivedOn: istToday(), ...over });
const deliver = (orderId, qty, extra = {}) => o('delivery', { orderId, qty, ...extra });
const undo = (rec, reason = 'ग़लत एंट्री') => o('reversal', { targetId: rec.id, reason });

const S = () => srv.instance.db.schema;
/** Active delivered quantity of an order in PostgreSQL: delivery rows not targeted by a stored reversal. */
const pgDelivered = async (orderId) => Number((await c.query(
  `SELECT COALESCE(SUM((r.json->'payload'->>'qty')::int), 0) AS n FROM ${S()}.records r
   WHERE r.unit_id = $1 AND r.type = 'delivery' AND r.json->'payload'->>'orderId' = $2
     AND NOT EXISTS (SELECT 1 FROM ${S()}.records v WHERE v.unit_id = $1 AND v.type = 'reversal' AND v.json->'payload'->>'targetId' = r.id)`,
  [unitId, orderId])).rows[0].n);
const pgHas = async (id) => (await c.query(`SELECT count(*)::int AS n FROM ${S()}.records WHERE id = $1`, [id])).rows[0].n;
const pgOrderQty = async (orderId) => (await c.query(
  `SELECT r.json->'payload'->>'qty' AS q FROM ${S()}.records r WHERE r.unit_id = $1 AND r.type = 'order' AND r.json->'payload'->>'entityId' = $2
     AND NOT EXISTS (SELECT 1 FROM ${S()}.records v WHERE v.unit_id = $1 AND v.type = 'reversal' AND v.json->'payload'->>'targetId' = r.id)
   ORDER BY r.json->>'at' DESC, r.seq DESC LIMIT 1`, [unitId, orderId])).rows[0]?.q;

test('#35 plain deliveries: exact fulfilment accepted, anything above the pending quantity refused', async () => {
  assert.deepEqual(reasons(await push([o('order', order('p1', 20))])), []);
  assert.deepEqual(reasons(await push([deliver('p1', 12)])), []);
  assert.deepEqual(reasons(await push([deliver('p1', 9)])), ['exceeds_order'], '9 of 8 pending');
  assert.deepEqual(reasons(await push([deliver('p1', 8)])), [], 'exactly the pending 8');
  assert.deepEqual(reasons(await push([deliver('p1', 1)])), ['exceeds_order'], 'nothing pending');
  assert.equal(await pgDelivered('p1'), 20);
});

test('#35 legacy finished-item deliveries are limited by the order; the stock rule is unchanged', async () => {
  assert.deepEqual(reasons(await push([o('item', { entityId: 'fin', name: 'Kashan 8x10', kind: 'finished', unit: 'pcs', lowStockQty: 0, active: true }), o('finished_in', { itemId: 'fin', qty: 30_000 }), o('order', order('l1', 5))])), []);
  assert.deepEqual(reasons(await push([deliver('l1', 6, { finishedItemId: 'fin' })])), ['exceeds_order'], '30 in stock, 5 ordered');
  assert.deepEqual(reasons(await push([deliver('l1', 5, { finishedItemId: 'fin' })])), []);
  assert.deepEqual(reasons(await push([o('order', order('l2', 50)), deliver('l2', 40, { finishedItemId: 'fin' })])), ['insufficient_stock'], '25 in stock: the stock rule runs first');
  assert.equal(await pgDelivered('l1'), 5);
  assert.equal(await pgDelivered('l2'), 0);
});

test('#35 catalogue deliveries keep their limits and still respect the order', async () => {
  const carpet = { entityId: 'kc', design: 'Kashan 101', lengthMilli: 8000, widthMilli: 10000, sizeUnit: 'ft', mode: 'quantity', photoIds: [], active: true };
  assert.deepEqual(reasons(await push([o('carpet', carpet), o('carpet_in', { carpetId: 'kc', qty: 5 }), o('order', order('c1', 3))])), []);
  assert.deepEqual(reasons(await push([deliver('c1', 4, { carpetId: 'kc' })])), ['exceeds_order']);
  assert.deepEqual(reasons(await push([o('order', order('c2', 9)), deliver('c2', 6, { carpetId: 'kc' })])), ['insufficient_stock'], '5 in stock');
  assert.deepEqual(reasons(await push([deliver('c1', 2), deliver('c1', 2, { carpetId: 'kc' })])), ['exceeds_order'], 'a plain delivery counts toward the same order');
  assert.deepEqual(reasons(await push([deliver('c1', 1, { carpetId: 'kc' })])), []);
  assert.equal(await pgDelivered('c1'), 3);
});

test('#35 unknown orders and orders whose versions were all undone are refused', async () => {
  const ghost = deliver('nope', 1);
  assert.deepEqual(reasons(await push([ghost, deliver('nope', 1, { finishedItemId: 'fin' })])), ['unknown_order', 'unknown_order']);
  const v = o('order', order('u1', 4));
  assert.deepEqual(reasons(await push([v])), []);
  assert.deepEqual(reasons(await push([undo(v)])), []);
  assert.deepEqual(reasons(await push([deliver('u1', 1)])), ['unknown_order'], 'the only version was undone');
  assert.equal(await pgHas(ghost.id), 0);
});

test('#35 two devices deliver the last 8 at the same time: one is accepted, the other refused', async () => {
  assert.deepEqual(reasons(await push([o('order', order('t1', 20)), deliver('t1', 12)])), []);
  const a = deliver('t1', 8); const b = op('delivery', { orderId: 't1', qty: 8 });
  const [ra, rb] = await Promise.all([push([a]), push([b], staff.staffToken)]);
  assert.deepEqual([...reasons(ra), ...reasons(rb)], ['exceeds_order'], 'exactly one refused');
  assert.equal(ra.accepted.length + rb.accepted.length, 1);
  assert.equal(await pgDelivered('t1'), 20, 'PostgreSQL holds 20 of 20');
  assert.equal((await pgHas(a.id)) + (await pgHas(b.id)), 1);
});

test('#35 several deliveries in one push are counted in order', async () => {
  assert.deepEqual(reasons(await push([o('order', order('m1', 20)), deliver('m1', 12)])), []);
  const b = await push([deliver('m1', 5), deliver('m1', 3), deliver('m1', 1)]);
  assert.deepEqual(reasons(b), ['exceeds_order']);
  assert.equal(b.accepted.length, 2);
  assert.equal(await pgDelivered('m1'), 20);
});

test('undoing a delivery gives its quantity back; delivering again is accepted once', async () => {
  const d = deliver('r1', 10);
  assert.deepEqual(reasons(await push([o('order', order('r1', 10)), d])), []);
  assert.deepEqual(reasons(await push([undo(d), deliver('r1', 10), deliver('r1', 1)])), ['exceeds_order']);
  assert.equal(await pgDelivered('r1'), 10);
});

test('#44 an order version below the active delivered quantity is refused; equal is accepted', async () => {
  assert.deepEqual(reasons(await push([o('order', order('a1', 20)), deliver('a1', 12)])), []);
  assert.deepEqual(reasons(await push([o('order', order('a1', 10))])), ['below_delivered']);
  assert.deepEqual(reasons(await push([op('order', order('a1', 11))], staff.staffToken)), ['below_delivered'], 'operators too');
  assert.deepEqual(reasons(await push([o('order', order('a1', 12))])), [], 'down to exactly what was delivered');
  assert.equal(await pgOrderQty('a1'), '12');
  assert.deepEqual(reasons(await push([o('order', order('a1', 12, { dueDate: '2027-02-15' }))])), [], 'a due-date edit at the same quantity');
});

test('#44 undoing an order version may not leave the order below its deliveries or without an order', async () => {
  const v1 = o('order', order('v1', 10)); const v2 = o('order', order('v1', 20));
  assert.deepEqual(reasons(await push([v1, v2, deliver('v1', 15)])), []);
  assert.deepEqual(reasons(await push([undo(v2)])), ['below_delivered'], 'back to 10 with 15 delivered');
  assert.deepEqual(reasons(await push([undo(v1)])), [], 'v1 is not the current version: nothing changes');
  assert.equal(await pgOrderQty('v1'), '20');
  const only = o('order', order('v2', 5)); const d = deliver('v2', 2);
  assert.deepEqual(reasons(await push([only, d])), []);
  assert.deepEqual(reasons(await push([undo(only)])), ['order_has_deliveries']);
  assert.deepEqual(reasons(await push([undo(d), undo(only)])), [], 'undo the delivery first, then the order');
  assert.equal(await pgDelivered('v2'), 0);
});

test('#47 an order undo inside a push brings back the previous version for the rest of the push', async () => {
  const v1 = o('order', order('w1', 10)); const v2 = o('order', order('w1', 20));
  assert.deepEqual(reasons(await push([v1, v2])), []);
  assert.deepEqual(reasons(await push([undo(v2), deliver('w1', 15)])), ['exceeds_order'], 'pending is 10 after the undo');
  assert.deepEqual(reasons(await push([deliver('w1', 10)])), []);
  assert.equal(await pgDelivered('w1'), 10);
  const only = o('order', order('w2', 6));
  assert.deepEqual(reasons(await push([only])), []);
  assert.deepEqual(reasons(await push([undo(only), deliver('w2', 1)])), ['unknown_order'], 'no version is left');
  // Catalogue reservations in the same push see the previous version too.
  const carpet = { entityId: 'kw', design: 'Kashan 102', lengthMilli: 8000, widthMilli: 10000, sizeUnit: 'ft', mode: 'quantity', photoIds: [], active: true };
  const w3a = o('order', order('w3', 2)); const w3b = o('order', order('w3', 6));
  assert.deepEqual(reasons(await push([o('carpet', carpet), o('carpet_in', { carpetId: 'kw', qty: 6 }), w3a, w3b])), []);
  assert.deepEqual(reasons(await push([undo(w3b), o('carpet_reserve', { carpetId: 'kw', orderId: 'w3', qty: 3 })])), ['exceeds_order']);
});

test('an undo of an entry the server refused in the same push gives nothing back', async () => {
  assert.deepEqual(reasons(await push([o('order', order('x1', 20)), deliver('x1', 20)])), []);
  const refused = op('delivery', { orderId: 'x1', qty: 8 }); const again = op('delivery', { orderId: 'x1', qty: 8 });
  const b = await push([refused, op('reversal', { targetId: refused.id, reason: 'ग़लत' }), again], staff.staffToken);
  assert.deepEqual(reasons(b), ['exceeds_order', 'unknown_target', 'exceeds_order']);
  assert.equal(await pgDelivered('x1'), 20);
  // The same for stock: an undone refused issue does not make room for another one.
  const out = o('stock_out', { itemId: 'wool', qty: 6000, purpose: 'production' });
  const b2 = await push([o('item', { entityId: 'wool', name: 'Wool', kind: 'raw', unit: 'kg', lowStockQty: 0, active: true }), o('stock_in', { itemId: 'wool', qty: 5000 }), out, undo(out), o('stock_out', { itemId: 'wool', qty: 6000, purpose: 'production' })]);
  assert.deepEqual(reasons(b2), ['insufficient_stock', 'unknown_target', 'insufficient_stock']);
});

test('#49 a second undo of an undone delivery changes nothing: the order is not over-delivered', async () => {
  const carpet = { entityId: 'kd', design: 'Kashan 103', lengthMilli: 8000, widthMilli: 10000, sizeUnit: 'ft', mode: 'quantity', photoIds: [], active: true };
  const d = deliver('dd1', 4, { carpetId: 'kd' });
  assert.deepEqual(reasons(await push([o('carpet', carpet), o('carpet_in', { carpetId: 'kd', qty: 9 }), o('order', order('dd1', 4)), d])), []);
  assert.deepEqual(reasons(await push([undo(d)])), []);
  // The owner's other device, offline, undoes the same delivery and delivers 4 twice.
  const b = await push([undo(d, 'ग़लत'), deliver('dd1', 4, { carpetId: 'kd' }), deliver('dd1', 4, { carpetId: 'kd' })]);
  assert.deepEqual(reasons(b), ['exceeds_order']);
  assert.equal(await pgDelivered('dd1'), 4);
  // The same for a plain delivery and for stock taken from a finished item.
  const p = deliver('dd2', 3, { finishedItemId: 'fin' });
  assert.deepEqual(reasons(await push([o('order', order('dd2', 3)), p, undo(p)])), []);
  assert.deepEqual(reasons(await push([undo(p), deliver('dd2', 3), deliver('dd2', 3)])), ['exceeds_order']);
  assert.equal(await pgDelivered('dd2'), 3);
});

test('retries: an accepted delivery is stored once; a refused one stays refused and is not stored', async () => {
  assert.deepEqual(reasons(await push([o('order', order('y1', 8))])), []);
  const d = deliver('y1', 8); const extra = deliver('y1', 1);
  assert.deepEqual(reasons(await push([d, extra])), ['exceeds_order']);
  const again = await push([d, extra]);
  assert.deepEqual(again.accepted, [d.id]);
  assert.deepEqual(reasons(again), ['exceeds_order']);
  assert.equal(await pgHas(d.id), 1);
  assert.equal(await pgHas(extra.id), 0);
  assert.equal(await pgDelivered('y1'), 8);
});

test('an order delivered beyond its quantity before this change: nothing is rewritten, more is refused, corrections stay possible', async () => {
  // Older data: an order of 20 with 28 delivered, stored as it was (bypassing today's rules).
  const v = o('order', order('z1', 20)); const d1 = deliver('z1', 20); const d2 = deliver('z1', 8);
  for (const r of [v, d1, d2]) await c.query(`INSERT INTO ${S()}.records (id, unit_id, type, json, at, day) VALUES ($1, $2, $3, $4, $5, $6)`, [r.id, unitId, r.type, { ...r, sync: 'synced' }, r.at, r.day]);
  assert.equal(await pgDelivered('z1'), 28);
  assert.deepEqual(reasons(await push([deliver('z1', 1)])), ['exceeds_order']);
  assert.deepEqual(reasons(await push([o('order', order('z1', 19))])), ['below_delivered'], 'lowering it further');
  assert.deepEqual(reasons(await push([o('order', order('z1', 20, { notes: 'buyer took 28' }))])), [], 'a note at the same quantity');
  assert.deepEqual(reasons(await push([o('order', order('z1', 25))])), [], 'a raise toward what was delivered');
  assert.deepEqual(reasons(await push([undo(d2)])), [], 'undoing a delivery reduces the excess');
  assert.equal(await pgDelivered('z1'), 20);
  assert.deepEqual(reasons(await push([deliver('z1', 5), deliver('z1', 1)])), ['exceeds_order']);
  assert.equal(await pgDelivered('z1'), 25);
  assert.equal(await pgHas(d1.id) + await pgHas(d2.id), 2, 'the old rows are still there');
});

// ---------- #49 after independent verification: a second undo of an undone entry whose month was locked since ----------
const pay = (workerId, month) => ({ workerId, month, grossPaise: 100000, otPaise: 0, deductions: [], advanceRecoveredPaise: 0, netPaise: 100000, roundingPaise: 0, paidPaise: 100000, mode: 'cash', snapshot: { present: 26, half: 0, absent: 0, otHours: 0, pieces: 0, payType: 'monthly', ratePaise: 100000 } });
const worker = (over = {}) => ({ entityId: 'w49', name: 'Rafiq', jobTitle: 'weaver', payType: 'daily', dailyRatePaise: 40000, otRatePaise: 0, joinedOn: '2026-05-01', active: true, accessCode: '4949', ...over });
/** Active stock of an item in PostgreSQL (thousandths): stock in/out rows not targeted by a stored reversal. */
const pgStock = async (itemId) => Number((await c.query(
  `SELECT COALESCE(SUM(CASE WHEN r.type = 'stock_in' THEN 1 ELSE -1 END * (r.json->'payload'->>'qty')::int), 0) AS n FROM ${S()}.records r
   WHERE r.unit_id = $1 AND r.type IN ('stock_in', 'stock_out') AND r.json->'payload'->>'itemId' = $2
     AND NOT EXISTS (SELECT 1 FROM ${S()}.records v WHERE v.unit_id = $1 AND v.type = 'reversal' AND v.json->'payload'->>'targetId' = r.id)`,
  [unitId, itemId])).rows[0].n);
const pgUndos = async (targetId) => (await c.query(`SELECT count(*)::int AS n FROM ${S()}.records WHERE unit_id = $1 AND type = 'reversal' AND json->'payload'->>'targetId' = $2`, [unitId, targetId])).rows[0].n;
const attendance = (day) => o('attendance', { workerId: 'w49', status: 'present', otHours: 0 }, day);
let may; // May's records, shared with the access-control test

test('#49 a second undo after its month was locked (separate pushes): accepted, stored once, changes nothing', async () => {
  const d = (n) => `2026-05-${String(n).padStart(2, '0')}`;
  may = {
    del: o('delivery', { orderId: 'lk5', qty: 4 }, d(10)),
    sin: o('stock_in', { itemId: 'wool49', qty: 10_000 }, d(11)),
    adv: o('advance', { workerId: 'w49', amountPaise: 200_000, mode: 'cash' }, d(12)),
    pay: o('wage_payment', pay('w49', '2026-05'), d(31)),
    rate: o('worker', worker({ dailyRatePaise: 45000 }), d(15)),
  };
  const keep = o('advance', { workerId: 'w49', amountPaise: 50_000, mode: 'cash' }, d(13)); // stays active
  assert.deepEqual(reasons(await push([o('worker', worker(), d(1)), o('item', { entityId: 'wool49', name: 'Wool', kind: 'raw', unit: 'kg', lowStockQty: 0, active: true }), o('order', order('lk5', 4)),
    ...Object.values(may), keep, o('stock_in', { itemId: 'wool49', qty: 5_000 })])), []);
  assert.deepEqual(reasons(await push(Object.values(may).map((r) => undo(r)))), [], 'first undos while May is open');
  const locked = await push([o('period_lock', { month: '2026-05' }, '2026-06-01')]);
  assert.deepEqual(reasons(locked), []);
  assert.deepEqual(reasons(await push([undo(keep)])), ['period_locked'], 'a genuine first undo in the locked month is still refused');

  // Another device, which had not seen the first undos, sends its own undos, then today's entries.
  const second = Object.values(may).map((r) => undo(r, 'दूसरे फ़ोन से'));
  const out = o('stock_out', { itemId: 'wool49', qty: 5_000, purpose: 'production' });
  const d4 = deliver('lk5', 4); const d1 = deliver('lk5', 1);
  const b = await push([...second, out, d4, d1]);
  assert.deepEqual(reasons(b), ['exceeds_order'], 'the second undos are accepted; nothing is taken back twice');
  assert.deepEqual(b.accepted, [...second.map((r) => r.id), out.id, d4.id]);

  // Audit rows: each target has both undos; each second undo is stored once and pulled after the cursor, in order.
  for (const r of Object.values(may)) assert.equal(await pgUndos(r.id), 2);
  for (const r of second) assert.equal(await pgHas(r.id), 1);
  const pulled = (await sync(srv.base, unitId, UNIT_KEY, [], locked.cursor, token)).body.records.map((r) => r.id);
  assert.deepEqual(pulled, [...second.map((r) => r.id), out.id, d4.id]);
  // An identical retry is answered accepted and stores nothing new.
  const again = await push(second);
  assert.deepEqual([again.accepted, reasons(again)], [second.map((r) => r.id), []]);
  for (const r of second) assert.equal(await pgHas(r.id), 1);
  // Nothing changed twice: stock 10 in undone + 5 in − 5 out = 0; delivered 4 of 4; May stays locked.
  assert.equal(await pgStock('wool49'), 0);
  assert.equal(await pgDelivered('lk5'), 4);
  assert.deepEqual(reasons(await push([attendance(d(20))])), ['period_locked']);
});

test('#49 [first undo, lock, second undo] in one push: accepted, the month stays locked, nothing changes twice', async () => {
  const d = (n) => `2026-06-${String(n).padStart(2, '0')}`;
  const recs = {
    del: o('delivery', { orderId: 'lk6', qty: 3 }, d(10)),
    sin: o('stock_in', { itemId: 'wool50', qty: 6_000 }, d(11)),
    adv: o('advance', { workerId: 'w49', amountPaise: 100_000, mode: 'upi' }, d(12)),
    pay: o('wage_payment', pay('w49', '2026-06'), d(30)),
  };
  assert.deepEqual(reasons(await push([o('order', order('lk6', 3)), o('item', { entityId: 'wool50', name: 'Cotton', kind: 'raw', unit: 'kg', lowStockQty: 0, active: true }), ...Object.values(recs)])), []);
  const first = Object.values(recs).map((r) => undo(r));
  const lock = o('period_lock', { month: '2026-06' }, '2026-07-01');
  const second = Object.values(recs).map((r) => undo(r, 'दूसरे फ़ोन से'));
  const d3 = deliver('lk6', 3); const d1 = deliver('lk6', 1);
  const inn = o('stock_in', { itemId: 'wool50', qty: 1_000 }); const out = o('stock_out', { itemId: 'wool50', qty: 1_000, purpose: 'production' });
  const b = await push([...first, lock, ...second, d3, d1, inn, out]);
  assert.deepEqual(reasons(b), ['exceeds_order'], 'the second undos give nothing back a second time');
  assert.deepEqual(b.accepted, [...first, lock, ...second, d3, inn, out].map((r) => r.id));
  for (const r of Object.values(recs)) assert.equal(await pgUndos(r.id), 2);
  assert.equal(await pgDelivered('lk6'), 3);
  assert.equal(await pgStock('wool50'), 0);
  assert.deepEqual(reasons(await push([attendance(d(20))])), ['period_locked'], 'June stays locked');
});

test('#49 a second undo of a reversed month lock does not unlock the month again', async () => {
  const l1 = o('period_lock', { month: '2026-04' }, '2026-05-01');
  assert.deepEqual(reasons(await push([l1])), []);
  assert.deepEqual(reasons(await push([undo(l1, 'सुधार')])), []);
  assert.deepEqual(reasons(await push([o('period_lock', { month: '2026-04', reason: 'सुधार हो गया' }, '2026-05-02')])), []);
  assert.deepEqual(reasons(await push([undo(l1, 'दूसरे फ़ोन से'), attendance('2026-04-20')])), ['period_locked'], 'April is still locked');
});

test('#49 a second undo still needs the login, permission, module, an existing target of this unit and a reason', async () => {
  const sec = (r) => op('reversal', { targetId: r.id, reason: 'दूसरे फ़ोन से' });
  // An operator may not undo the owner's past entries (edit past entries is off).
  assert.deepEqual(reasons(await push([sec(may.adv), sec(may.del)], staff.staffToken)), ['forbidden_reversal', 'forbidden_reversal']);
  // With "add entries" off an operator writes nothing.
  const base = { entityId: 'unit', unitName: 'Test Unit', ownerPhone: '9999999999', lang: 'hi', workingDaysPerMonth: 26, photoRequiredAbovePaise: 200000, holidays: [] };
  assert.deepEqual(reasons(await push([o('setting', { ...base, operatorPerms: { addEntries: false, editPast: true } })])), []);
  assert.deepEqual(reasons(await push([sec(may.adv)], staff.staffToken)), ['forbidden_permission']);
  assert.deepEqual(reasons(await push([o('setting', { ...base, operatorPerms: { addEntries: true, editPast: false } })])), []);
  // A module switched off refuses undos of its records.
  const setModules = async (modules) => (await fetch(`${srv.base}/api/admin/units/${unitId}/org`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${adminToken}` }, body: JSON.stringify({ modules, reason: 'test' }) })).status;
  assert.equal(await setModules({ stock: false }), 200);
  assert.deepEqual(reasons(await push([undo(may.sin, 'x')])), ['module_off']);
  assert.equal(await setModules({ stock: true }), 200);
  // Structure: a reason and a stored target are required.
  assert.deepEqual(reasons(await push([undo(may.adv, ' '), o('reversal', { targetId: 'no-such-record', reason: 'x' })])), ['reason_required', 'unknown_target']);
  // Another unit cannot undo this unit's entries, undone or not.
  const other = await bootstrapUnit(srv.base);
  const foreign = makeRec('reversal', { targetId: may.adv.id, reason: 'x' }, { unitId: other.unitId, by: other.ownerId, role: 'owner', day: istToday(), at: later() });
  assert.deepEqual(reasons((await sync(srv.base, other.unitId, UNIT_KEY, [foreign], 0, other.token)).body), ['unknown_target']);
  assert.equal(await pgHas(foreign.id), 0);
  assert.equal(await pgUndos(may.adv.id), 2, 'still the two undos of this unit');
});
