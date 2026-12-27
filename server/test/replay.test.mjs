// #24 review rounds 1 and 2: what a record sent again under an id the server already stores is answered.
// Round 2: replays are compared with a digest of the original submission (records.submitted_digest, server/replay.mjs).
// S1-01 a replay stays the same operation when the owner changes what operators may see, or the author logs in again;
// S1-03 the answer never depends on a value the sender may not see; S1-04 a malformed payload is refused per record.
import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { startTestServer, bootstrapUnit, addStaff, makeRec, authHeaders, UNIT_KEY, PIN, istToday } from './helpers.mjs';
import { canonicalJson, submissionDigest } from '../replay.mjs';
import { openDb } from '../db.mjs';

const DB_URL = process.env.DATABASE_URL || 'postgres://bunkar:bunkar@localhost:5432/bunkar';
let srv; let observer;
test.before(async () => {
  srv = await startTestServer();
  observer = new pg.Client({ connectionString: DB_URL }); observer.on('error', () => {}); await observer.connect();
});
test.after(async () => { await observer.end().catch(() => {}); await srv.stop(); });

const schema = () => srv.instance.db.schema;
async function newUnit() {
  const u = await bootstrapUnit(srv.base);
  const st = await addStaff(srv.base, u.unitId, u.ownerId, u.token);
  return { ...u, ...st };
}
const own = (u, type, payload, over = {}) => makeRec(type, payload, { unitId: u.unitId, by: u.ownerId, role: 'owner', day: istToday(), ...over });
const stf = (u, type, payload, over = {}) => makeRec(type, payload, { unitId: u.unitId, by: u.staffId, role: 'staff', day: istToday(), ...over });
/** One /api/sync call; `text` is the raw body (to prove no price field is in it). */
async function push(u, token, records, since = 0) {
  const res = await fetch(`${srv.base}/api/sync`, { method: 'POST', headers: authHeaders(u.unitId, UNIT_KEY, token), body: JSON.stringify({ records, since }) });
  const text = await res.text();
  return { status: res.status, text, body: JSON.parse(text) };
}
/** The same person logs in again (a new token for the same user). */
async function login(u, userId) {
  const r = await fetch(`${srv.base}/api/auth/token`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ unitId: u.unitId, unitKey: UNIT_KEY, userId, pin: '1234' }) });
  return (await r.json()).token;
}
const stored = async (u, id) => (await observer.query(`SELECT unit_id, json, submitted_digest FROM ${schema()}.records WHERE id = $1`, [id])).rows;
const knownOf = (r, id) => r.body.known?.find((x) => x.id === id);
const PRICE_RE = /"(pricePaise|costPaise)"/;
const setting = (u, seePrices) => own(u, 'setting', { entityId: 'unit', unitName: 'Test Unit', ownerPhone: '9999999999', lang: 'hi', workingDaysPerMonth: 26, photoRequiredAbovePaise: 200000, holidays: [], operatorPerms: { addEntries: true, seePrices } });
const carpet = (over = {}) => ({ entityId: 'c1', design: 'Kashan 101', lengthMilli: 8000, widthMilli: 10000, sizeUnit: 'ft', mode: 'quantity', photoIds: [], active: true, ...over });
let tick = 0;
const later = () => new Date(Date.now() + 1000 * ++tick).toISOString(); // master versions in time order

// ---------- A ----------
test('A. prices hidden → operator edit stored (answer lost) → prices shown → same operator logs in again → retry: one operation, accepted', async () => {
  const u = await newUnit();
  assert.deepEqual((await push(u, u.token, [own(u, 'carpet', carpet({ costPaise: 3_000_000, pricePaise: 4_500_000 }), { at: later() }), setting(u, false)])).body.rejected, []);
  const edit = stf(u, 'carpet', carpet({ notes: 'operator edit' }), { at: later() }); // the operator's phone has no prices
  assert.deepEqual((await push(u, u.staffToken, [edit])).body.accepted, [edit.id]);   // committed; the phone never sees this answer
  const kept = (await stored(u, edit.id))[0].json.payload;
  assert.deepEqual([kept.costPaise, kept.pricePaise], [3_000_000, 4_500_000], 'the server kept the stored prices on the edit');

  assert.deepEqual((await push(u, u.token, [setting(u, true)])).body.rejected, []);  // the owner shows prices again
  const again = await login(u, u.staffId);
  const retry = await push(u, again, [edit]);                                          // the unchanged queued record
  assert.equal(retry.status, 200);
  assert.deepEqual([retry.body.accepted, retry.body.rejected], [[edit.id], []]);
  const rows = await stored(u, edit.id);
  assert.equal(rows.length, 1, 'one stored record');
  assert.deepEqual(rows[0].json.payload, kept, 'the stored record is unchanged');
  const pulled = retry.body.records.find((r) => r.id === edit.id);
  assert.equal(pulled.payload.pricePaise, 4_500_000, 'with prices shown the operator now receives them');
});

// ---------- B ----------
test('B. prices shown → operator edit with a price stored (answer lost) → prices hidden → logs in again → retry: accepted, nothing hidden is sent', async () => {
  const u = await newUnit();
  assert.deepEqual((await push(u, u.token, [own(u, 'carpet', carpet({ costPaise: 3_000_000, pricePaise: 4_500_000 }), { at: later() })])).body.rejected, []);
  const edit = stf(u, 'carpet', carpet({ costPaise: 3_000_000, pricePaise: 5_100_000, notes: 'new price' }), { at: later() });
  assert.deepEqual((await push(u, u.staffToken, [edit])).body.accepted, [edit.id]);
  assert.deepEqual((await push(u, u.token, [setting(u, false)])).body.rejected, []); // the owner hides prices
  const again = await login(u, u.staffId);
  const retry = await push(u, again, [edit]);
  assert.deepEqual([retry.status, retry.body.accepted, retry.body.rejected], [200, [edit.id], []]);
  assert.doesNotMatch(retry.text, PRICE_RE, 'no price field in the answer');
  // The original submission carried a price the operator may no longer see: a right and a wrong guess get the same
  // answer, word for word apart from the cursor, and neither changes anything.
  const guess = (price) => ({ ...edit, payload: { ...edit.payload, pricePaise: price } });
  const right = await push(u, again, [guess(5_100_000)]); const wrong = await push(u, again, [guess(1)]);
  const shape = (r) => JSON.stringify({ ...r.body, cursor: 0, records: [] });
  assert.equal(shape(right), shape(wrong), 'the same answer for a right and a wrong price');
  for (const r of [right, wrong]) assert.doesNotMatch(r.text, PRICE_RE);
  assert.equal(retry.body.view.seePrices, false);
  assert.equal((await stored(u, edit.id))[0].json.payload.pricePaise, 5_100_000, 'stored record unchanged');
  // A new record from the operator that carries a price is still refused, as before.
  assert.deepEqual((await push(u, again, [stf(u, 'carpet', carpet({ entityId: 'c2', pricePaise: 1 }), { at: later() })])).body.rejected.map((x) => x.reason), ['forbidden_price']);
});

// ---------- S1-03 ----------
test('S1-03. while prices are hidden, a resend answers the same whatever price it carries, and never another login\'s record', async () => {
  const u = await newUnit();
  const ownerCarpet = own(u, 'carpet', carpet({ costPaise: 5_500_000, pricePaise: 7_700_000 }), { at: later() });
  assert.deepEqual((await push(u, u.token, [ownerCarpet, setting(u, false)])).body.rejected, []);
  const edit = stf(u, 'carpet', carpet({ notes: 'operator edit' }), { at: later() });
  assert.deepEqual((await push(u, u.staffToken, [edit])).body.rejected, []); // stored with the owner's hidden prices
  const guess = (price) => ({ ...edit, payload: { ...edit.payload, costPaise: 5_500_000, pricePaise: price } });
  const right = await push(u, u.staffToken, [guess(7_700_000)]);
  const wrong = await push(u, u.staffToken, [guess(1_234)]);
  const plain = await push(u, u.staffToken, [edit]);
  for (const r of [right, wrong, plain]) {
    assert.equal(r.status, 200);
    assert.doesNotMatch(r.text, PRICE_RE);
  }
  assert.deepEqual([right.body.accepted, right.body.rejected], [wrong.body.accepted, wrong.body.rejected], 'a right and a wrong guess get the same answer');
  assert.deepEqual([plain.body.accepted, plain.body.rejected], [[edit.id], []]);
  assert.deepEqual((await stored(u, edit.id))[0].json.payload.pricePaise, 7_700_000, 'stored record unchanged');
  // Another login's record: refused for its author, whatever the price.
  const theirs = (price) => ({ ...ownerCarpet, payload: { ...ownerCarpet.payload, pricePaise: price } });
  for (const price of [7_700_000, 1]) assert.deepEqual((await push(u, u.staffToken, [theirs(price)])).body.rejected, [{ id: ownerCarpet.id, reason: 'forged_author' }]);
});

// ---------- C ----------
test('C. records stored before this change (no submission history) are recognised on retry by the same rules', async () => {
  const u = await newUnit();
  // Rows exactly as the earlier server stored them: the full record JSON with serverSeq; prices and PIN fields filled in.
  const legacyCarpet = stf(u, 'carpet', carpet({ notes: 'old operator edit' }), { at: later() });
  const legacyUser = own(u, 'user', { entityId: u.staffId, name: 'Munshi (old edit)', phone: '', role: 'staff', active: true }, { at: later() });
  const legacyAdvance = stf(u, 'advance', { workerId: 'w-old', amountPaise: 25_000, mode: 'cash' });
  const fill = { carpet: { costPaise: 1_000, pricePaise: 2_000 }, user: { pinHash: PIN.hash, pinSalt: PIN.salt }, advance: {} };
  await observer.query('BEGIN');
  for (const r of [legacyCarpet, legacyUser, legacyAdvance]) {
    const json = { ...r, payload: { ...r.payload, ...fill[r.type] }, sync: 'synced' };
    const seq = (await observer.query(`INSERT INTO ${schema()}.records (id, unit_id, type, json, at, day) VALUES ($1,$2,$3,$4,$5,$6) RETURNING seq`, [r.id, u.unitId, r.type, JSON.stringify({ ...json, serverSeq: 0 }), r.at, r.day])).rows[0].seq;
    await observer.query(`UPDATE ${schema()}.records SET json = $1 WHERE id = $2`, [JSON.stringify({ ...json, serverSeq: Number(seq) }), r.id]);
  }
  await observer.query('COMMIT');
  const before = await Promise.all([legacyCarpet, legacyUser, legacyAdvance].map(async (r) => (await stored(u, r.id))[0].json));
  // Round 2 legacy policy: no submission digest, so the copy must match the stored record. The server-filled prices
  // make the operator's old edit ambiguous: refused, and the stored copy comes back in `known` for the phone to keep.
  const amb = await push(u, u.staffToken, [legacyCarpet]);
  assert.deepEqual(amb.body.rejected, [{ id: legacyCarpet.id, reason: 'duplicate_id' }], 'ambiguous legacy operator edit');
  assert.equal(knownOf(amb, legacyCarpet.id).payload.pricePaise, 2_000, 'the stored copy, as this login may see it');
  assert.deepEqual((await push(u, u.token, [legacyUser])).body.accepted, [legacyUser.id], 'user edit, server-kept PIN (never sent out)');
  assert.deepEqual((await push(u, u.staffToken, [legacyAdvance])).body.accepted, [legacyAdvance.id], 'advance');
  const changed = { ...legacyAdvance, payload: { ...legacyAdvance.payload, amountPaise: 99_000 } };
  assert.deepEqual((await push(u, u.staffToken, [changed])).body.rejected, [{ id: legacyAdvance.id, reason: 'duplicate_id' }], 'other content is refused');
  const after = await Promise.all([legacyCarpet, legacyUser, legacyAdvance].map(async (r) => (await stored(u, r.id))[0].json));
  assert.deepEqual(after, before, 'nothing stored changed');
  assert.deepEqual((await Promise.all([legacyCarpet, legacyUser, legacyAdvance].map(async (r) => (await stored(u, r.id))[0].submitted_digest))), [null, null, null], 'no digest invented for old rows');
  // While prices are hidden, the same old edit is the same submission (prices are left out on both sides).
  assert.deepEqual((await push(u, u.token, [setting(u, false)])).body.rejected, []);
  assert.deepEqual((await push(u, u.staffToken, [legacyCarpet])).body.accepted, [legacyCarpet.id]);
});

// ---------- D ----------
test('D. the same id with other money in it is refused and cannot replace or hide the stored payment', async () => {
  const u = await newUnit();
  const pay = (paid) => ({ workerId: 'w-d', month: '2026-08', grossPaise: paid, otPaise: 0, deductions: [], advanceRecoveredPaise: 0, netPaise: paid, roundingPaise: 0, paidPaise: paid, mode: 'cash', snapshot: { present: 26, half: 0, absent: 0, otHours: 0, pieces: 0, payType: 'monthly', ratePaise: paid } });
  const p = own(u, 'wage_payment', pay(100_000));
  assert.deepEqual((await push(u, u.token, [p])).body.accepted, [p.id]);
  const other = { ...p, payload: pay(150_000) };
  const r = await push(u, u.token, [other]);
  assert.deepEqual(r.body.rejected, [{ id: p.id, reason: 'duplicate_id' }]);
  assert.equal((await stored(u, p.id))[0].json.payload.paidPaise, 100_000);
  const all = (await push(u, u.token, [])).body.records.filter((x) => x.type === 'wage_payment');
  assert.deepEqual(all.map((x) => [x.id, x.payload.paidPaise]), [[p.id, 100_000]], 'a pull returns the stored payment once');
});

// ---------- H ----------
test('H. malformed payloads under a stored id are refused one by one; the valid record in the same push is stored', async () => {
  const u = await newUnit();
  const adv = stf(u, 'advance', { workerId: 'w-h', amountPaise: 5_000, mode: 'cash' });
  assert.deepEqual((await push(u, u.staffToken, [adv])).body.accepted, [adv.id]);
  const userRow = (await push(u, u.token, [])).body.records.find((x) => x.type === 'user' && x.payload.entityId === u.ownerId);
  const bad = [
    { ...userRow, sync: 'pending', payload: 'not an object' },  // a user record id: the PIN check looked inside the payload
    { ...userRow, sync: 'pending', payload: ['x'] },
    { ...adv, payload: 7 },
    { ...adv, payload: null },
  ];
  const fresh = stf(u, 'advance', { workerId: 'w-h', amountPaise: 6_000, mode: 'upi' });
  const r = await push(u, u.token, [bad[0], bad[1]]);
  assert.equal(r.status, 200, 'no server error');
  assert.deepEqual(r.body.rejected, [{ id: userRow.id, reason: 'invalid_payload' }, { id: userRow.id, reason: 'invalid_payload' }]);
  const r2 = await push(u, u.staffToken, [bad[2], fresh, bad[3]]);
  assert.equal(r2.status, 200);
  assert.deepEqual(r2.body.accepted, [fresh.id], 'the valid neighbour is stored');
  assert.deepEqual(r2.body.rejected, [{ id: adv.id, reason: 'invalid_payload' }, { id: adv.id, reason: 'invalid_payload' }]);
  assert.equal((await stored(u, adv.id))[0].json.payload.amountPaise, 5_000, 'the stored record is untouched');
  assert.equal(typeof (await stored(u, userRow.id))[0].json.payload, 'object');
  // Odd type names under a stored id are refused without an error either.
  const r3 = await push(u, u.staffToken, [{ ...adv, type: '__proto__' }, { ...adv, type: 'constructor' }]);
  assert.equal(r3.status, 200);
  assert.deepEqual(r3.body.rejected.map((x) => x.reason), ['duplicate_id', 'duplicate_id']);
});

// ---------- I (server side) ----------
test('I. a resend never reaches another unit\'s record or changes whose worker an entry is for', async () => {
  const u = await newUnit(); const v = await newUnit();
  const theirs = own(v, 'advance', { workerId: 'w-v', amountPaise: 9_000, mode: 'cash' });
  assert.deepEqual((await push(v, v.token, [theirs])).body.accepted, [theirs.id]);
  const copy = own(u, 'advance', theirs.payload, { id: theirs.id });
  const r = await push(u, u.token, [copy]);
  assert.deepEqual(r.body.rejected, [{ id: theirs.id, reason: 'duplicate_id' }]);
  assert.equal((await push(u, u.token, [])).body.records.some((x) => x.id === theirs.id), false, 'unit U never receives it');
  assert.equal((await stored(u, theirs.id))[0].unit_id, v.unitId);
  const mine = stf(u, 'advance', { workerId: 'w-a', amountPaise: 3_000, mode: 'cash' });
  assert.deepEqual((await push(u, u.staffToken, [mine])).body.accepted, [mine.id]);
  const moved = { ...mine, payload: { ...mine.payload, workerId: 'w-b' } };
  assert.deepEqual((await push(u, u.staffToken, [moved])).body.rejected, [{ id: mine.id, reason: 'duplicate_id' }]);
  assert.equal((await stored(u, mine.id))[0].json.payload.workerId, 'w-a');
});

// ---------- review round 2 ----------
const order = (over = {}) => ({ entityId: 'o-560', buyerId: 'b1', orderNo: 'ORD-560', design: 'Kashan', size: '8x10', qty: 1, dueDate: '2026-12-31', pricePaise: 56_000, receivedOn: istToday(), ...over });

test('R2-01a. an owner order resent without its price is not the same submission; the stored ₹560 stays and is what a pull returns', async () => {
  const u = await newUnit();
  const o = own(u, 'order', order(), { at: later() });
  assert.deepEqual((await push(u, u.token, [o])).body.accepted, [o.id]);
  const { pricePaise: _p, ...noPrice } = o.payload;
  const r = await push(u, u.token, [{ ...o, payload: noPrice }]);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.accepted, [], 'a resend that drops the owner\'s price is not accepted as the stored record');
  assert.deepEqual(r.body.rejected, [{ id: o.id, reason: 'duplicate_id' }]);
  assert.equal(knownOf(r, o.id).payload.pricePaise, 56_000, 'the answer carries the stored ₹560 copy');
  assert.equal((await stored(u, o.id))[0].json.payload.pricePaise, 56_000);
  assert.deepEqual((await push(u, u.token, [o])).body.accepted, [o.id], 'the unchanged copy is still a valid retry');
});

test('R2-01b. an owner order resent with a changed price is refused; the stored price stays', async () => {
  const u = await newUnit();
  const o = own(u, 'order', order(), { at: later() });
  assert.deepEqual((await push(u, u.token, [o])).body.accepted, [o.id]);
  const r = await push(u, u.token, [{ ...o, payload: { ...o.payload, pricePaise: 99_000 } }]);
  assert.deepEqual(r.body.rejected, [{ id: o.id, reason: 'duplicate_id' }]);
  assert.equal((await stored(u, o.id))[0].json.payload.pricePaise, 56_000);
});

test('R2-01c. an operator who may see prices resends an order without its price: not accepted as the stored record', async () => {
  const u = await newUnit();
  const o = stf(u, 'order', order({ entityId: 'o-op', orderNo: 'ORD-OP' }), { at: later() });
  assert.deepEqual((await push(u, u.staffToken, [o])).body.accepted, [o.id]);
  const { pricePaise: _p, ...noPrice } = o.payload;
  assert.deepEqual((await push(u, u.staffToken, [{ ...o, payload: noPrice }])).body.accepted, []);
  assert.equal((await stored(u, o.id))[0].json.payload.pricePaise, 56_000);
});

// ---------- digest ----------
test('digest: canonical form ignores key order and bookkeeping, keeps every submitted value', () => {
  const a = { id: 'x1', type: 'advance', payload: { workerId: 'w', amountPaise: 5, mode: 'cash', note: undefined }, by: 'u', at: 't', day: 'd', sync: 'pending' };
  const b = { day: 'd', at: 't', by: 'u', payload: { mode: 'cash', amountPaise: 5, workerId: 'w' }, type: 'advance', id: 'x1', sync: 'synced', serverSeq: 9, rejectReason: 'z' };
  assert.equal(canonicalJson({ b: 1, a: [2, { d: 3, c: 4 }] }), '{"a":[2,{"c":4,"d":3}],"b":1}');
  assert.equal(submissionDigest(a), submissionDigest(b), 'key order and device bookkeeping do not matter');
  assert.match(submissionDigest(a), /^[0-9a-f]{64}$/);
  for (const change of [{ payload: { ...b.payload, amountPaise: 6 } }, { payload: { ...b.payload, pricePaise: 0 } }, { by: 'v' }, { day: 'e' }]) assert.notEqual(submissionDigest({ ...b, ...change }), submissionDigest(a));
  assert.equal(submissionDigest(a), submissionDigest(structuredClone(a)), 'deterministic');
});

test('digest: stored for every new record from the record as sent (not the completed copy) and never sent out', async () => {
  const u = await newUnit();
  assert.deepEqual((await push(u, u.token, [own(u, 'carpet', carpet({ costPaise: 3_000_000, pricePaise: 4_500_000 }), { at: later() }), setting(u, false)])).body.rejected, []);
  const edit = stf(u, 'carpet', carpet({ notes: 'operator edit' }), { at: later() });
  const r = await push(u, u.staffToken, [edit]);
  const row = (await stored(u, edit.id))[0];
  assert.equal(row.submitted_digest, submissionDigest(edit), 'digest of the submission');
  assert.notEqual(row.submitted_digest, submissionDigest(row.json), 'not of the copy the server completed with prices');
  const owner = await push(u, u.token, []);
  for (const t of [r.text, owner.text]) { assert.ok(!t.includes(row.submitted_digest)); assert.doesNotMatch(t, /submitted_digest/); }
});

// ---------- known ----------
test('known: the stored copy of every pushed id this unit holds, as this login may see it, and nothing else', async () => {
  const u = await newUnit(); const v = await newUnit();
  assert.deepEqual((await push(u, u.token, [own(u, 'carpet', carpet({ costPaise: 1, pricePaise: 2 }), { at: later() }), setting(u, false)])).body.rejected, []);
  const theirs = own(v, 'advance', { workerId: 'w', amountPaise: 1, mode: 'cash' });
  assert.deepEqual((await push(v, v.token, [theirs])).body.rejected, []);
  const fresh = stf(u, 'advance', { workerId: 'w', amountPaise: 100, mode: 'cash' });
  const edit = stf(u, 'carpet', carpet({ notes: 'n' }), { at: later() });
  const locked = stf(u, 'attendance', { workerId: 'w', status: 'present', otHours: 0 }, { day: '2025-01-05' });
  assert.deepEqual((await push(u, u.token, [own(u, 'period_lock', { month: '2025-01' })])).body.rejected, []);
  const r = await push(u, u.staffToken, [fresh, edit, locked, { ...theirs, unitId: u.unitId, by: u.staffId }]);
  assert.deepEqual(r.body.known.map((x) => x.id), [fresh.id, edit.id], 'new records only; a business refusal and another unit\'s id are not in it');
  assert.doesNotMatch(r.text, PRICE_RE, 'prices hidden from this login are not in it');
  assert.equal(knownOf(r, fresh.id).serverSeq > 0, true);
  const replay = await push(u, u.staffToken, [fresh, fresh]);
  assert.deepEqual(replay.body.known.map((x) => x.id), [fresh.id], 'one entry per id');
  const owner = await push(u, u.token, [edit]);
  assert.deepEqual(owner.body.rejected, [{ id: edit.id, reason: 'forged_author' }]);
  assert.equal(knownOf(owner, edit.id).payload.pricePaise, 2, 'the owner sees the stored prices');
  const staffUser = own(u, 'user', { entityId: u.staffId, name: 'M2', phone: '', role: 'staff', active: true });
  const ur = await push(u, u.token, [staffUser]);
  assert.doesNotMatch(ur.text, /pinHash|pinSalt/, 'no PIN fields in known');
  const many = Array.from({ length: 520 }, (_, i) => own(u, 'advance', { workerId: 'wm', amountPaise: i + 1, mode: 'cash' }));
  const big = await push(u, u.token, many);
  assert.equal(big.body.accepted.length, 520);
  assert.equal(big.body.known.length, 500, 'bounded');
});

test('old clients: the answer keeps every field an older phone reads, with the same meaning; `known` is extra', async () => {
  const u = await newUnit();
  const adv = stf(u, 'advance', { workerId: 'w', amountPaise: 100, mode: 'cash' });
  const r = await push(u, u.staffToken, [adv]);
  assert.deepEqual(Object.keys(r.body).sort(), ['accepted', 'cursor', 'known', 'org', 'records', 'rejected', 'view']);
  assert.deepEqual(r.body.accepted, [adv.id]);
  assert.ok(r.body.records.some((x) => x.id === adv.id && x.sync === 'synced' && x.serverSeq > 0));
  assert.equal(r.body.cursor, r.body.records.at(-1).serverSeq);
  const again = await push(u, u.staffToken, [adv], r.body.cursor);
  assert.deepEqual([again.body.accepted, again.body.rejected, again.body.records], [[adv.id], [], []], 'an old phone\'s retry is accepted as before');
});

test('migration: running it again on the same schema keeps one column, the digests and the legacy NULLs', async () => {
  const u = await newUnit();
  const adv = stf(u, 'advance', { workerId: 'w', amountPaise: 100, mode: 'cash' });
  assert.deepEqual((await push(u, u.staffToken, [adv])).body.rejected, []);
  await observer.query(`UPDATE ${schema()}.records SET submitted_digest = NULL WHERE unit_id = $1 AND type = 'setting'`, [u.unitId]);
  const before = (await observer.query(`SELECT id, submitted_digest FROM ${schema()}.records WHERE unit_id = $1 ORDER BY seq`, [u.unitId])).rows;
  for (let i = 0; i < 2; i++) { const d = await openDb({ connectionString: DB_URL, schema: schema() }); await d.close(); }
  const cols = (await observer.query("SELECT count(*)::int AS n, max(data_type) AS t, bool_and(is_nullable = 'YES') AS nullable FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'records' AND column_name = 'submitted_digest'", [schema()])).rows[0];
  assert.deepEqual(cols, { n: 1, t: 'text', nullable: true });
  assert.deepEqual((await observer.query(`SELECT id, submitted_digest FROM ${schema()}.records WHERE unit_id = $1 ORDER BY seq`, [u.unitId])).rows, before);
  assert.deepEqual((await push(u, u.staffToken, [adv])).body.accepted, [adv.id], 'still served after the repeat');
});
