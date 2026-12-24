// #24 review round 3: who may enter the writer queue (R3-04), the sync protocol gate for older apps, the shared
// protected-field registry, and two server processes on one database.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { startTestServer, bootstrapUnit, addStaff, makeRec, authHeaders, UNIT_KEY, istToday, createOrg, claim } from './helpers.mjs';
import { PRICE_FIELDS, publicRec } from '../db.mjs';

const DB_URL = process.env.DATABASE_URL || 'postgres://bunkar:bunkar@localhost:5432/bunkar';
let srv; let obs;
test.before(async () => { srv = await startTestServer(); obs = new pg.Client({ connectionString: DB_URL }); obs.on('error', () => {}); await obs.connect(); });
test.after(async () => { await obs.end().catch(() => {}); await srv.stop(); });
const schema = () => srv.instance.db.schema;
const push = async (u, token, records, { base = srv.base, headers } = {}) => {
  const r = await fetch(`${base}/api/sync`, { method: 'POST', headers: headers ?? authHeaders(u.unitId, UNIT_KEY, token), body: JSON.stringify({ records, since: 0 }) });
  return { status: r.status, text: await r.text() };
};
const own = (u, type, payload, over = {}) => makeRec(type, payload, { unitId: u.unitId, by: u.ownerId, role: 'owner', day: istToday(), ...over });
const stf = (u, type, payload, over = {}) => makeRec(type, payload, { unitId: u.unitId, by: u.staffId, role: 'staff', day: istToday(), ...over });
const stored = async (id) => (await obs.query(`SELECT count(*)::int AS n FROM ${schema()}.records WHERE id = $1`, [id])).rows[0].n;
async function holdUnit(u) {
  const c = new pg.Client({ connectionString: DB_URL }); c.on('error', () => {}); await c.connect();
  await c.query('BEGIN'); await c.query(`SELECT 1 FROM ${schema()}.units WHERE unit_id = $1 FOR NO KEY UPDATE`, [u.unitId]);
  return { release: async () => { await c.query('ROLLBACK'); await c.end(); } };
}
const waitingFor = async (unitId) => (await obs.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0")).rows[0].n;

test('R3-04: pushes without a valid token for the unit never enter the writer queue; the owner still gets in', async () => {
  const u = await bootstrapUnit(srv.base); const v = await bootstrapUnit(srv.base);
  const h = await holdUnit(u);
  const junk = makeRec('advance', { workerId: 'w', amountPaise: 1, mode: 'cash' }, { unitId: u.unitId, by: 'nobody' });
  const anon = await Promise.all([push(u, undefined, [junk]), push(u, undefined, [junk]), push(u, 'not.a.token', [junk]), push(u, v.token, [junk])]);
  assert.deepEqual(anon.map((x) => x.status), [401, 401, 401, 401], 'answered at once, without waiting for the unit');
  assert.equal(await waitingFor(u.unitId), 0, 'none of them waits for the lock');
  const mine = own(u, 'advance', { workerId: 'w', amountPaise: 2, mode: 'cash' });
  const owner = push(u, u.token, [mine]);
  for (let i = 0; i < 200 && (await waitingFor(u.unitId)) < 1; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(await waitingFor(u.unitId), 1, 'the owner waits for the lock (admitted, not 503)');
  await h.release();
  const r = await owner;
  assert.equal(r.status, 200); assert.deepEqual(JSON.parse(r.text).accepted, [mine.id]);
  assert.equal(await stored(junk.id), 0);
});

test('R3-04: a deactivated user is refused before admission, and again under the lock if deactivated while waiting', async () => {
  const u = await bootstrapUnit(srv.base); const st = await addStaff(srv.base, u.unitId, u.ownerId, u.token);
  const s = { ...u, ...st };
  // Deactivated while its push waits for the unit: the check under the lock refuses it.
  const h = await holdUnit(u);
  const a = stf(s, 'advance', { workerId: 'w', amountPaise: 3, mode: 'cash' });
  const waiting = push(s, s.staffToken, [a]);
  for (let i = 0; i < 200 && (await waitingFor(u.unitId)) < 1; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(await waitingFor(u.unitId), 1, 'admitted while active');
  const off = own(u, 'user', { entityId: s.staffId, name: 'Munshi', phone: '', role: 'staff', active: false }, { at: new Date(Date.now() + 60_000).toISOString() });
  await obs.query(`INSERT INTO ${schema()}.records (id, unit_id, type, json, at, day) VALUES ($1,$2,'user',$3,$4,$5)`, [off.id, u.unitId, JSON.stringify({ ...off, serverSeq: 0 }), off.at, off.day]);
  await h.release();
  const r = await waiting;
  assert.deepEqual([r.status, JSON.parse(r.text).error], [401, 'needs_login']);
  assert.equal(await stored(a.id), 0);
  // Before admission: refused at once, nothing waits.
  const h2 = await holdUnit(u);
  const b = await push(s, s.staffToken, [stf(s, 'advance', { workerId: 'w', amountPaise: 4, mode: 'cash' })]);
  assert.equal(b.status, 401);
  assert.equal(await waitingFor(u.unitId), 0);
  await h2.release();
});

test('bootstrap stays: a claimed unit without users accepts its owner and settings without a token, nothing else', async () => {
  const { unitId, invite } = await createOrg(srv.base);
  assert.equal((await claim(srv.base, invite)).status, 200);
  const u = { unitId };
  const adv = makeRec('advance', { workerId: 'w', amountPaise: 1, mode: 'cash' }, { unitId, by: 'x' });
  const r = JSON.parse((await push(u, undefined, [adv])).text);
  assert.deepEqual(r.rejected, [{ id: adv.id, reason: 'bootstrap_only' }]);
  const ownerId = 'u-boot';
  const set = makeRec('setting', { entityId: 'unit', unitName: 'B', ownerPhone: '9', lang: 'hi', workingDaysPerMonth: 26, photoRequiredAbovePaise: 1, holidays: [] }, { unitId, by: ownerId });
  const usr = makeRec('user', { entityId: ownerId, name: 'O', phone: '9', role: 'owner', pinHash: 'aGFzaA==', pinSalt: 'c2FsdA==', active: true }, { unitId, by: ownerId });
  assert.deepEqual(JSON.parse((await push(u, undefined, [set, usr])).text).accepted, [set.id, usr.id]);
  assert.equal((await push(u, undefined, [adv])).status, 401, 'once it has users, a token is needed');
});

test('sync protocol: an app before #24 (no x-sync-protocol) gets 426 for pushes and pulls; nothing is stored or sent', async () => {
  const u = await bootstrapUnit(srv.base);
  const adv = own(u, 'advance', { workerId: 'w', amountPaise: 5, mode: 'cash' });
  const old = { 'x-unit-id': u.unitId, 'x-unit-key': UNIT_KEY, 'Content-Type': 'application/json', Authorization: `Bearer ${u.token}` };
  for (const records of [[adv], []]) {
    const r = await push(u, u.token, records, { headers: old });
    assert.deepEqual([r.status, JSON.parse(r.text).error], [426, 'client_outdated']);
    assert.doesNotMatch(r.text, /records|accepted/);
  }
  assert.equal(await stored(adv.id), 0);
  assert.equal((await push(u, u.token, [adv])).status, 200);
});

test('registry: the server reads shared/protected-fields.json; redaction removes exactly those fields', () => {
  const file = JSON.parse(readFileSync(fileURLToPath(new URL('../../shared/protected-fields.json', import.meta.url)), 'utf8'));
  assert.deepEqual(JSON.parse(JSON.stringify(PRICE_FIELDS)), file.fields);
  for (const [type, keys] of Object.entries(file.fields)) {
    const payload = Object.fromEntries([...keys, 'other'].map((k) => [k, 1]));
    assert.deepEqual(Object.keys(publicRec({ type, payload }, { seePrices: false }).payload), ['other'], type);
    assert.deepEqual(Object.keys(publicRec({ type, payload }, { seePrices: true }).payload).sort(), [...keys, 'other'].sort());
  }
});

test('registry: for every protected field, a right and a wrong hidden guess get byte-identical answers and change nothing', async () => {
  const file = JSON.parse(readFileSync(fileURLToPath(new URL('../../shared/protected-fields.json', import.meta.url)), 'utf8'));
  const u = await bootstrapUnit(srv.base); const st = await addStaff(srv.base, u.unitId, u.ownerId, u.token); const s = { ...u, ...st };
  const masters = {
    order: (extra) => ({ entityId: 'o-reg', buyerId: 'b', orderNo: 'R', design: 'K', size: '8x10', qty: 1, dueDate: '2026-12-31', receivedOn: istToday(), ...extra }),
    carpet: (extra) => ({ entityId: 'c-reg', design: 'K', lengthMilli: 8000, widthMilli: 10000, sizeUnit: 'ft', mode: 'quantity', photoIds: [], active: true, ...extra }),
  };
  assert.deepEqual(Object.keys(masters).sort(), Object.keys(file.fields).sort(), 'every registry type has a case here');
  const priced = Object.fromEntries(Object.entries(file.fields).map(([t, keys]) => [t, Object.fromEntries(keys.map((k, i) => [k, 1_000 * (i + 7)]))]));
  for (const t of Object.keys(masters)) assert.equal((await push(u, u.token, [own(u, t, masters[t](priced[t]))])).status, 200);
  const setting = own(u, 'setting', { entityId: 'unit', unitName: 'T', ownerPhone: '9', lang: 'hi', workingDaysPerMonth: 26, photoRequiredAbovePaise: 1, holidays: [], operatorPerms: { addEntries: true, seePrices: false } });
  assert.equal((await push(u, u.token, [setting])).status, 200);
  for (const [t, keys] of Object.entries(file.fields)) {
    const edit = stf(s, t, masters[t]({ notes: 'op' }), { at: new Date(Date.now() + 5_000).toISOString() });
    assert.equal((await push(s, s.staffToken, [edit])).status, 200);
    for (const k of keys) {
      const right = await push(s, s.staffToken, [{ ...edit, payload: { ...edit.payload, [k]: priced[t][k] } }]);
      const wrong = await push(s, s.staffToken, [{ ...edit, payload: { ...edit.payload, [k]: priced[t][k] + 1 } }]);
      assert.equal(right.text, wrong.text, `${t}.${k}`);
      assert.doesNotMatch(right.text, new RegExp(`"${k}"`));
    }
    const row = (await obs.query(`SELECT json FROM ${schema()}.records WHERE id = $1`, [edit.id])).rows[0].json;
    for (const k of keys) assert.equal(row.payload[k], priced[t][k], `stored ${t}.${k} unchanged`);
  }
});

// ---------- two server processes on one database ----------
function startProcess(dbSchema) {
  const code = `import { createServer } from ${JSON.stringify(new URL('../index.mjs', import.meta.url).href)};
    const s = await createServer({ schema: ${JSON.stringify(dbSchema)}, port: 0, staticDir: null });
    const p = await s.listen(); console.log('PORT ' + p);`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env }, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((resolve, reject) => {
    child.stdout.on('data', (b) => { const m = String(b).match(/PORT (\d+)/); if (m) resolve({ base: `http://127.0.0.1:${m[1]}`, stop: () => new Promise((r) => { child.once('exit', r); child.kill('SIGTERM'); }) }); });
    child.once('exit', (c) => reject(new Error('server process exited ' + c)));
  });
}

test('two server processes: a payment pushed to each for the same worker and month: one is kept', async () => {
  // Started one after the other: start-up migrations of two processes at the same moment can deadlock (found here;
  // recorded in docs/decisions.md DM-001). The concurrency under test is that of their pushes.
  const p1 = await startProcess(schema());
  let p2;
  try {
    p2 = await startProcess(schema());
    const u = await bootstrapUnit(srv.base); const st = await addStaff(srv.base, u.unitId, u.ownerId, u.token); const s = { ...u, ...st };
    const pay = (by) => (by === 'o' ? own : stf)(s, 'wage_payment', { workerId: 'w2p', month: '2026-07', grossPaise: 100_000, otPaise: 0, deductions: [], advanceRecoveredPaise: 0, netPaise: 100_000, roundingPaise: 0, paidPaise: 100_000, mode: 'cash', snapshot: { present: 26, half: 0, absent: 0, otHours: 0, pieces: 0, payType: 'monthly', ratePaise: 100_000 } });
    const a = pay('o'); const b = pay('s');
    const barrier = own(u, 'usage', { screen: 'barrier' });
    const c = new pg.Client({ connectionString: DB_URL }); await c.connect();
    await c.query('BEGIN'); await c.query(`INSERT INTO ${schema()}.records (id, unit_id, type, json, at, day) VALUES ($1,$2,'usage','{}','','')`, [barrier.id, u.unitId]);
    const ra = push(u, u.token, [a, barrier], { base: p1.base });
    for (let i = 0; i < 300 && (await waitingFor(u.unitId)) < 1; i++) await new Promise((r) => setTimeout(r, 10));
    const rb = push(s, s.staffToken, [b], { base: p2.base });
    for (let i = 0; i < 300 && (await waitingFor(u.unitId)) < 2; i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(await waitingFor(u.unitId), 2, 'process 2 waits for process 1');
    await c.query('ROLLBACK'); await c.end();
    const [xa, xb] = await Promise.all([ra, rb]);
    assert.deepEqual(JSON.parse(xa.text).accepted, [a.id, barrier.id]);
    assert.deepEqual(JSON.parse(xb.text).rejected, [{ id: b.id, reason: 'duplicate_payment' }]);
    const n = (await obs.query(`SELECT count(*)::int AS n FROM ${schema()}.records WHERE unit_id = $1 AND type = 'wage_payment'`, [u.unitId])).rows[0].n;
    assert.equal(n, 1);
  } finally { await Promise.all([p1.stop(), p2?.stop()]); }
});
