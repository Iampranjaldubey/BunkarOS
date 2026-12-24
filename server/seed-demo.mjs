// Seed a demo unit through the public API (same path the app uses). Prints the login.
// Usage: SEED_ADMIN=name:key BASE=http://localhost:8791 node seed-demo.mjs [--industry bags]
// SPEC-M18: units are created by a founder (ADMIN_KEYS on the server) and claimed with the invite, like a real owner.
import { randomUUID, randomBytes, pbkdf2Sync } from 'node:crypto';

const BASE = process.env.BASE || 'http://localhost:8791';
const PIN = process.env.DEMO_PIN || '1234';
const unitKey = randomBytes(32).toString('base64url');
const industry = process.argv.includes('--industry') ? process.argv[process.argv.indexOf('--industry') + 1] : 'carpet';
const [adminName, adminKey] = String(process.env.SEED_ADMIN || '').split(':');
if (!adminName || !adminKey) throw new Error('set SEED_ADMIN=name:key (one of the server\'s ADMIN_KEYS)');
const IST = 5.5 * 3600 * 1000;
const day = (offset = 0) => new Date(Date.now() + IST - offset * 86_400_000).toISOString().slice(0, 10);
const month = day().slice(0, 7);
const hash = (pin) => { const salt = randomBytes(16); return { pinHash: pbkdf2Sync(pin, salt, 100_000, 32, 'sha256').toString('base64'), pinSalt: salt.toString('base64') }; };

const ownerId = randomUUID(); const staffId = randomUUID();
const rec = (type, payload, by = ownerId, role = 'owner', d = day()) => ({ id: randomUUID(), type, unitId, payload, by, role, device: 'seed', at: new Date().toISOString(), day: d, sync: 'pending' });
const post = async (path, body, headers = {}) => { const r = await fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-sync-protocol': '2', ...headers }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };

const unitName = industry === 'bags' ? 'Kanpur Bags (Demo)' : 'Ideal Carpet (Demo)';
const login = await post('/api/admin/login', { name: adminName, key: adminKey });
if (login.status !== 200) throw new Error('admin login: ' + JSON.stringify(login.body));
const org = await post('/api/admin/orgs', { name: unitName, industry, lang: 'hi', ownerName: 'Ramesh (Owner)', ownerPhone: '9999999999', reason: 'demo seed' }, { Authorization: 'Bearer ' + login.body.token });
if (org.status !== 201) throw new Error('org: ' + JSON.stringify(org.body));
const u = await post('/api/invites/claim', { token: org.body.invite.token, unitKey });
if (u.status !== 200) throw new Error('claim: ' + JSON.stringify(u.body));
const unitId = u.body.unitId;
const auth = { 'x-unit-id': unitId, 'x-unit-key': unitKey };
const boot = await post('/api/sync', { records: [
  rec('setting', { entityId: 'unit', unitName, ownerPhone: '9999999999', lang: 'hi', workingDaysPerMonth: 26, photoRequiredAbovePaise: 200000, holidays: [] }),
  rec('user', { entityId: ownerId, name: 'Ramesh (Owner)', phone: '9999999999', role: 'owner', ...hash(PIN), active: true }),
], since: 0 }, auth);
if (boot.body.rejected?.length) throw new Error('bootstrap rejected ' + JSON.stringify(boot.body.rejected));
const tok = await post('/api/auth/token', { unitId, unitKey, userId: ownerId, pin: PIN });
const bearer = { ...auth, Authorization: 'Bearer ' + tok.body.token };

const bags = industry === 'bags';
const workers = (bags ? [['Imran', 'cutter', 'monthly', 1400000], ['Salim', 'stitcher', 'monthly', 1200000], ['Guddu', 'helper', 'daily', 45000], ['Meena', 'stitcher', 'piece', 1200]] : [['Rafiq', 'weaver', 'monthly', 1200000], ['Salim', 'weaver', 'monthly', 1100000], ['Guddu', 'helper', 'daily', 40000], ['Meena', 'finisher', 'piece', 1500]]).map(([name, jobTitle, payType, rate]) => ({
  entityId: randomUUID(), name, jobTitle, payType, salaryPaise: payType === 'monthly' ? rate : undefined, dailyRatePaise: payType === 'daily' ? rate : undefined, pieceRatePaise: payType === 'piece' ? rate : undefined,
  otRatePaise: payType === 'monthly' ? Math.round(rate / 26 / 8) : payType === 'daily' ? Math.round(rate / 8) : 0, joinedOn: '2026-01-01', active: true, accessCode: '1234' }));
const items = (bags ? [['Canvas fabric', 'raw', 'metre', 50000], ['Nylon fabric', 'raw', 'metre', 40000], ['Zips (No. 5)', 'raw', 'pcs', 200000], ['Thread', 'raw', 'kg', 2000], ['School bag 14in', 'finished', 'pcs', 0]] : [['Wool red', 'raw', 'kg', 10000], ['Wool beige', 'raw', 'kg', 10000], ['Cotton yarn', 'raw', 'kg', 5000], ['Dye navy', 'raw', 'litre', 2000], ['Kashan 8x10', 'finished', 'pcs', 0]]).map(([name, kind, unit, low]) => ({ entityId: randomUUID(), name, kind, unit, lowStockQty: low, active: true }));
const buyer = bags ? { entityId: randomUUID(), name: 'Gupta Traders', phone: '9811111111', city: 'Kanpur', active: true } : { entityId: randomUUID(), name: 'Sharma Exports', phone: '9811111111', city: 'Bhadohi', active: true };
const orders = (bags ? [[`ORD-001`, 'School backpack', '14in', 200, day(-10), 45000], [`ORD-002`, 'Canvas tote', '40x35cm', 120, day(3), 18000], [`ORD-003`, 'Laptop sleeve', '15in', 80, day(-2), 35000]] : [[`ORD-001`, 'Kashan', '8x10', 20, day(-10), 500000], [`ORD-002`, 'Bokhara', '6x9', 12, day(3), 350000], [`ORD-003`, 'Gabbeh', '5x8', 8, day(-2), 280000]]).map(([orderNo, design, size, qty, dueDate, pricePaise]) => ({ entityId: randomUUID(), buyerId: buyer.entityId, orderNo, design, size, qty, dueDate, pricePaise, receivedOn: day(20) }));

const records = [
  rec('user', { entityId: staffId, name: 'Munshi Ji', phone: '', role: 'staff', ...hash(PIN), active: true }),
  ...workers.map((w) => rec('worker', w)), ...items.map((i) => rec('item', i)), rec('buyer', buyer), ...orders.map((o) => rec('order', o)),
  rec('stock_in', { itemId: items[0].entityId, qty: 25000, ratePaise: 40000, supplier: bags ? 'Kanpur Textiles' : 'Mirzapur Wool' }, staffId, 'staff', day(12)),
  rec('stock_in', { itemId: items[1].entityId, qty: 18000, ratePaise: 38000, supplier: bags ? 'Kanpur Textiles' : 'Mirzapur Wool' }, staffId, 'staff', day(12)),
  rec('stock_in', { itemId: items[2].entityId, qty: 6000 }, staffId, 'staff', day(9)),
  rec('stock_in', { itemId: items[3].entityId, qty: 1500 }, staffId, 'staff', day(9)),
  rec('stock_out', { itemId: items[0].entityId, qty: 17500, purpose: 'production', orderId: orders[0].entityId }, staffId, 'staff', day(5)),
  rec('stock_adjust', { itemId: items[1].entityId, qtyDelta: -250, reason: 'wastage', note: 'monsoon moisture' }, staffId, 'staff', day(4)),
  rec('finished_in', { itemId: items[4].entityId, qty: 14000, orderId: orders[0].entityId }, staffId, 'staff', day(3)),
  rec('order_status', { orderId: orders[0].entityId, status: 'in_production' }, staffId, 'staff', day(15)),
  rec('order_status', { orderId: orders[1].entityId, status: 'in_production' }, staffId, 'staff', day(8)),
  rec('delivery', { orderId: orders[0].entityId, qty: 12, finishedItemId: items[4].entityId }, staffId, 'staff', day(1)),
  rec('order_note', { orderId: orders[1].entityId, text: 'Buyer asked for darker border' }, ownerId, 'owner', day(2)),
  rec('advance', { workerId: workers[0].entityId, amountPaise: 100000, mode: 'cash' }, staffId, 'staff', day(14)),
  rec('advance', { workerId: workers[1].entityId, amountPaise: 200000, mode: 'upi' }, staffId, 'staff', day(7)),
];
// Finished carpet catalogue (SPEC-M15): a quantity carpet with a reservation, a tagged piece, one sold directly. No photos.
const carpets = bags ? [
  { entityId: randomUUID(), design: 'School backpack', lengthMilli: 30000, widthMilli: 42000, sizeUnit: 'cm', mode: 'quantity', materialNotes: 'Canvas, 2 zips, padded straps', costPaise: 28000, pricePaise: 45000, photoIds: [], active: true },
  { entityId: randomUUID(), design: 'Leather sling', lengthMilli: 24000, widthMilli: 18000, sizeUnit: 'cm', mode: 'piece', tag: 'LS-0042', pricePaise: 120000, photoIds: [], active: true },
  { entityId: randomUUID(), design: 'Canvas tote', lengthMilli: 40000, widthMilli: 35000, sizeUnit: 'cm', mode: 'quantity', pricePaise: 18000, photoIds: [], active: true },
] : [
  { entityId: randomUUID(), design: 'Kashan 101', lengthMilli: 8000, widthMilli: 10000, sizeUnit: 'ft', mode: 'quantity', materialNotes: 'New Zealand wool, 100 knots', costPaise: 3000000, pricePaise: 4500000, photoIds: [], active: true },
  { entityId: randomUUID(), design: 'Bokhara', lengthMilli: 6000, widthMilli: 9000, sizeUnit: 'ft', mode: 'piece', tag: 'BH-0042', pricePaise: 2500000, photoIds: [], active: true },
  { entityId: randomUUID(), design: 'Gabbeh', lengthMilli: 1520, widthMilli: 2440, sizeUnit: 'm', mode: 'quantity', pricePaise: 1800000, photoIds: [], active: true },
];
records.push(
  ...carpets.map((c) => rec('carpet', c, ownerId, 'owner', day(6))),
  rec('carpet_in', { carpetId: carpets[0].entityId, qty: 6 }, ownerId, 'owner', day(6)),
  rec('carpet_in', { carpetId: carpets[1].entityId, qty: 1 }, ownerId, 'owner', day(6)),
  rec('carpet_in', { carpetId: carpets[2].entityId, qty: 3 }, ownerId, 'owner', day(6)),
  rec('carpet_reserve', { carpetId: carpets[0].entityId, orderId: orders[0].entityId, qty: 2 }, ownerId, 'owner', day(2)),
  rec('carpet_out', { carpetId: carpets[2].entityId, qty: 1, kind: 'sold', note: 'Sold at the shop' }, ownerId, 'owner', day(1)),
);
// Two settled months (owner-authored) so pay history and year totals show on the worker page.
const prevM = (n) => { const d = new Date(Date.now() + IST); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - n); return d.toISOString().slice(0, 7); };
for (const n of [1, 2]) {
  const mth = prevM(n);
  for (const w of workers.filter((x) => x.payType === 'monthly')) {
    const absent = n === 1 ? 1 : 2; const perDay = Math.round(w.salaryPaise / 26); const gross = w.salaryPaise - absent * perDay; const ot = 4 * w.otRatePaise;
    const net = gross + ot; const paid = Math.round(net / 100) * 100;
    records.push(rec('wage_payment', { workerId: w.entityId, month: mth, grossPaise: gross, otPaise: ot, deductions: [], advanceRecoveredPaise: 0, netPaise: net, paidPaise: paid, roundingPaise: paid - net, mode: 'cash',
      snapshot: { present: 26 - absent, half: 0, absent, otHours: 4, pieces: 0, payType: 'monthly', ratePaise: w.salaryPaise } }, ownerId, 'owner', `${mth}-28`));
  }
}
// Attendance for the month so far (skip Sundays): mostly present, a few absences / half days / OT.
for (let d = 1; d <= Number(day().slice(8)); d++) {
  const dd = `${month}-${String(d).padStart(2, '0')}`;
  if (new Date(dd + 'T00:00:00Z').getUTCDay() === 0) continue;
  workers.forEach((w, i) => {
    if (w.payType === 'piece') { if (d % 3 === 0) records.push(rec('piece_entry', { workerId: w.entityId, count: 10 + i, pieceRatePaise: 1500 }, staffId, 'staff', dd)); return; }
    const status = (d + i) % 9 === 0 ? 'absent' : (d + i) % 7 === 0 ? 'half' : 'present';
    records.push(rec('attendance', { workerId: w.entityId, status, otHours: status === 'present' && (d + i) % 5 === 0 ? 2 : 0 }, staffId, 'staff', dd));
  });
}
// The server refuses records whose author differs from the token holder, so push each author's
// records with that author's own token (owner first: it carries the staff user record).
const ownerRecs = records.filter((x) => x.by === ownerId);
const staffRecs = records.filter((x) => x.by === staffId);
const r1 = await post('/api/sync', { records: ownerRecs, since: 0 }, bearer);
const stok = await post('/api/auth/token', { unitId, unitKey, userId: staffId, pin: PIN });
const r2 = await post('/api/sync', { records: staffRecs, since: 0 }, { ...auth, Authorization: 'Bearer ' + stok.body.token });
const rejected = [...(r1.body.rejected ?? []), ...(r2.body.rejected ?? [])];
if (rejected.length) console.error('rejected:', rejected);
console.log(JSON.stringify({ unitId, unitKey, owner: 'Ramesh (Owner)', staff: 'Munshi Ji', pin: PIN, accepted: (r1.body.accepted?.length ?? 0) + (r2.body.accepted?.length ?? 0), rejected: rejected.length }, null, 2));
console.log(`\nDemo login: open the app → "मौजूदा यूनिट से जुड़ें" → unit code ${unitId} + key above → pick a name → PIN ${PIN}`);
console.log(`Worker page: open /w/join → shop code ${u.body.shortCode} → pick a worker → code 1234`);
