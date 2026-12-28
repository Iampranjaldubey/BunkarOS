// HTTP dispatcher on node:http. JSON everywhere except photo bodies.
import { needsCatalogue, loadCatalogue, catalogueCheck, apply as applyCatalogue } from './catalogue.mjs';
import { getUnit, insertUnit, getRecordById, insertRecord, recordsSince, userRecordsSince, putPhoto, getPhoto,
  userRecordCount, latestUser, userRole, lockedMonths, paidPairs, recordsOfType,
  getUnitByShortCode, ensureShortCode, latestWorker, activeWorkers, workerRecords,
  activeWorkerLink, createWorkerLink, revokeWorkerLinks, getWorkerLink, adminUnits, publicRec, stockBalances,
  withUnit, withAdmin, insertInvitedUnit, createInvite, cancelInvites, findInvite, claimInvite, latestInvite, setOrgFields,
  addPlatformEvent, platformEvents, adminUsage,
  latestSetting, latestByEntity, correctionHistory, PRICE_FIELDS, lockUnitForWrite, recordsByIds, historyRows, workerVersions, reversedTargetIds } from './db.mjs';
import { historyState, applyHistory } from './history.mjs';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { replayProblem, submissionDigest } from './replay.mjs';
import { hashUnitKey, verifyUnitKey } from './auth.mjs';
import { evaluate, stockMove, operatorPerms } from './rules.mjs';
import { signToken, verifyToken, verifyPinServer, signAdminToken, verifyAdminToken } from './token.mjs';
import { INDUSTRIES, MODULES, STATUSES, isIndustry, effectiveModules, cleanModules, moduleOfType } from './industries.mjs';
import { serveStatic } from './static.mjs';

const BODY_LIMIT = Math.round(2.5 * 1024 * 1024);
const PHOTO_LIMIT = 400 * 1024; // D8: ≤ 300 KB JPEG (+ headroom)
const AUTH_RATE_MAX = Number(process.env.AUTH_RATE_MAX) > 0 ? Number(process.env.AUTH_RATE_MAX) : 20;
const RATE_WINDOW_MS = 60_000;
const PULL_LIMIT = 500;
const KNOWN_LIMIT = 500; // #24: most entries in a push answer's `known` (the phone pushes 200 at a time)
const PHOTO_MIME_ALLOW = new Set(['image/jpeg', 'image/png', 'image/webp']);
const WORKER_RATE_MAX = Number(process.env.WORKER_RATE_MAX) > 0 ? Number(process.env.WORKER_RATE_MAX) : 60; // /api/w/* per IP per minute
const CLAIM_RATE_MAX = Number(process.env.CLAIM_RATE_MAX) > 0 ? Number(process.env.CLAIM_RATE_MAX) : 10;   // code guesses per IP per minute
const ADMIN_RATE_MAX = Number(process.env.ADMIN_RATE_MAX) > 0 ? Number(process.env.ADMIN_RATE_MAX) : 10;   // admin login attempts per IP per minute
const INVITE_RATE_MAX = Number(process.env.INVITE_RATE_MAX) > 0 ? Number(process.env.INVITE_RATE_MAX) : 20; // invite lookups + claims per IP per minute (SPEC-M18)

/** ADMIN_KEYS="shubham:<key>,pranjal:<key>" → Map(name → key). Empty map = admin disabled. */
function adminKeys() {
  const out = new Map();
  for (const part of String(process.env.ADMIN_KEYS || '').split(',')) {
    const i = part.indexOf(':');
    if (i > 0) { const name = part.slice(0, i).trim().toLowerCase(); const key = part.slice(i + 1).trim(); if (name && key.length >= 8) out.set(name, key); }
  }
  return out;
}
function constantTimeEqual(a, b) {
  const A = Buffer.from(String(a)); const B = Buffer.from(String(b));
  if (A.length !== B.length) return false;
  return timingSafeEqual(A, B);
}
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const ALLOWED_ORIGINS = new Set(['http://localhost:5174', 'http://localhost:4174', 'http://127.0.0.1:5174', 'http://127.0.0.1:4174']);

function corsHeaders(req) {
  const origin = req?.headers?.origin;
  const h = { 'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-unit-id, x-unit-key, x-sync-protocol', 'Access-Control-Max-Age': '86400', Vary: 'Origin' };
  if (typeof origin === 'string' && ALLOWED_ORIGINS.has(origin)) h['Access-Control-Allow-Origin'] = origin;
  return h;
}
const securityHeaders = () => ({ 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'" });
function sendJson(res, status, obj, req) { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...securityHeaders(), ...corsHeaders(req) }); res.end(JSON.stringify(obj)); }
function sendError(res, status, error, req, extra) { sendJson(res, status, { ok: false, error, ...(extra || {}) }, req); }

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new Error('too_large')); req.destroy(); return; } chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
async function readJson(req, limit) { const buf = await readBody(req, limit); return buf.length === 0 ? {} : JSON.parse(buf.toString('utf8')); }

async function authUnit(db, req) {
  const unitId = req.headers['x-unit-id']; const unitKey = req.headers['x-unit-key'];
  if (typeof unitId !== 'string' || typeof unitKey !== 'string') return null;
  const unit = await getUnit(db, unitId);
  if (!unit || !verifyUnitKey(unitKey, unit.salt, unit.key_hash)) return null;
  return unit;
}
async function bearerAuth(db, req) {
  const h = req.headers['authorization'];
  if (typeof h !== 'string') return null;
  const m = h.match(/^Bearer\s+(.+)$/);
  return m ? verifyToken(db, m[1]) : null;
}
/**
 * The address the rate limits key on. Proxies append to X-Forwarded-For, so its first entry is whatever the client sent:
 * use the header Cloudflare sets itself, else the last entry, which the nearest proxy wrote.
 */
export function clientIpFrom(headers, socketAddress, trustProxy) {
  if (trustProxy) {
    const cf = headers['cf-connecting-ip'];
    if (typeof cf === 'string' && cf.trim()) return cf.trim();
    const fwd = headers['x-forwarded-for'];
    const last = typeof fwd === 'string' ? fwd.split(',').map((p) => p.trim()).filter(Boolean).pop() : undefined;
    if (last) return last;
  }
  return socketAddress || 'unknown';
}
const clientIp = (req) => clientIpFrom(req.headers, req.socket?.remoteAddress, TRUST_PROXY);
function makeRateLimiter(max, windowMs) {
  const hits = new Map(); let lastSweep = Date.now();
  const sweep = (now) => { for (const [k, arr] of hits) { const live = arr.filter((t) => now - t < windowMs); if (live.length) hits.set(k, live); else hits.delete(k); } lastSweep = now; };
  return (ip) => { const now = Date.now(); if (now - lastSweep > windowMs) sweep(now); const arr = (hits.get(ip) || []).filter((t) => now - t < windowMs); arr.push(now); hits.set(ip, arr); if (hits.size > 10_000) sweep(now); return arr.length <= max; };
}

export function makeHandler(db, opts = {}) {
  const authLimiter = makeRateLimiter(AUTH_RATE_MAX, RATE_WINDOW_MS);
  const workerLimiter = makeRateLimiter(WORKER_RATE_MAX, RATE_WINDOW_MS);
  const claimLimiter = makeRateLimiter(CLAIM_RATE_MAX, RATE_WINDOW_MS);
  const adminLimiter = makeRateLimiter(ADMIN_RATE_MAX, RATE_WINDOW_MS);
  const inviteLimiter = makeRateLimiter(INVITE_RATE_MAX, RATE_WINDOW_MS);
  const writers = new Map(); // #24: unitId → writing pushes holding or waiting for its lock (MAX_WRITERS_PER_UNIT)
  const staticDir = opts.staticDir;
  return async function handler(req, res) {
    try {
      if (req.method === 'OPTIONS') { res.writeHead(204, { ...securityHeaders(), ...corsHeaders(req) }); res.end(); return; }
      const url = new URL(req.url, 'http://localhost');
      const path = url.pathname;
      if (req.method === 'GET' && path === '/api/health') return sendJson(res, 200, { ok: true, status: 'healthy' }, req);
      if (req.method === 'POST' && path === '/api/units') return await handleCreateUnit(db, req, res);
      if (req.method === 'POST' && path === '/api/auth/token') return await handleAuthToken(db, req, res, authLimiter);
      if (req.method === 'POST' && path === '/api/sync') return await handleSync(db, req, res, writers);
      if (req.method === 'GET' && path === '/api/units/me') return await handleUnitMe(db, req, res);
      // Platform admin (SPEC-M09): separate key, read-only.
      if (req.method === 'POST' && path === '/api/admin/login') { if (!adminLimiter(clientIp(req))) return sendError(res, 429, 'rate_limited', req); return await handleAdminLogin(db, req, res); }
      if (req.method === 'GET' && path === '/api/admin/units') return await handleAdminUnits(db, req, res);
      const adminUnit = path.match(/^\/api\/admin\/units\/([^/]+)$/);
      if (adminUnit && req.method === 'GET') return await handleAdminUnit(db, req, res, decodeURIComponent(adminUnit[1]));
      // SPEC-M18: founders create organisations, invite owners, switch modules and status. Every action is logged.
      if (req.method === 'GET' && path === '/api/admin/industries') return await handleAdminIndustries(db, req, res);
      if (req.method === 'POST' && path === '/api/admin/orgs') return await handleAdminCreateOrg(db, req, res);
      const adminAct = path.match(/^\/api\/admin\/units\/([^/]+)\/(org|invite|events)$/);
      if (adminAct && req.method === 'POST' && adminAct[2] === 'org') return await handleAdminSetOrg(db, req, res, decodeURIComponent(adminAct[1]));
      if (adminAct && req.method === 'POST' && adminAct[2] === 'invite') return await handleAdminInvite(db, req, res, decodeURIComponent(adminAct[1]));
      if (adminAct && req.method === 'GET' && adminAct[2] === 'events') return await handleAdminEvents(db, req, res, decodeURIComponent(adminAct[1]));
      // SPEC-M18 §4: the owner opens an invite (public, rate-limited) and claims it with the phone's new unit key.
      if (req.method === 'POST' && path === '/api/invites/lookup') { if (!inviteLimiter(clientIp(req))) return sendError(res, 429, 'rate_limited', req); return await handleInviteLookup(db, req, res); }
      if (req.method === 'POST' && path === '/api/invites/claim') { if (!inviteLimiter(clientIp(req))) return sendError(res, 429, 'rate_limited', req); return await handleInviteClaim(db, req, res); }
      if (req.method === 'POST' && path === '/api/worker-links') return await handleWorkerLink(db, req, res);
      if (req.method === 'POST' && path === '/api/worker-links/revoke') return await handleWorkerLinkRevoke(db, req, res);
      // Public worker endpoints (SPEC-M07): shop lookup, claim by code, data by token.
      const shop = path.match(/^\/api\/w\/shop\/(\d{6})$/);
      if (shop && req.method === 'GET') { if (!workerLimiter(clientIp(req))) return sendError(res, 429, 'rate_limited', req); return await handleWorkerShop(db, req, res, shop[1]); }
      if (req.method === 'POST' && path === '/api/w/claim') { if (!claimLimiter(clientIp(req))) return sendError(res, 429, 'rate_limited', req); return await handleWorkerClaim(db, req, res); }
      const wtok = path.match(/^\/api\/w\/([A-Za-z0-9_-]{22,64})$/);
      if (wtok && req.method === 'GET') { if (!workerLimiter(clientIp(req))) return sendError(res, 429, 'rate_limited', req); return await handleWorkerData(db, req, res, wtok[1]); }
      const photo = path.match(/^\/api\/photos\/([^/]+)$/);
      if (photo) {
        const id = decodeURIComponent(photo[1]);
        if (req.method === 'PUT') return await handlePutPhoto(db, req, res, id);
        if (req.method === 'GET') return await handleGetPhoto(db, req, res, id);
      }
      if (path.startsWith('/api/')) return sendError(res, 404, 'not_found', req);
      if (staticDir && (req.method === 'GET' || req.method === 'HEAD')) return await serveStatic(staticDir, path, req, res);
      return sendError(res, 404, 'not_found', req);
    } catch (err) {
      if (err?.message === 'too_large') return sendError(res, 413, 'payload_too_large', req);
      if (err instanceof SyntaxError) return sendError(res, 400, 'invalid_json', req);
      console.error(err);
      return sendError(res, 500, 'server_error', req);
    }
  };
}

async function handleCreateUnit(db, req, res) {
  const { unitId, unitKey, name } = await readJson(req, BODY_LIMIT);
  if (typeof unitId !== 'string' || !unitId || typeof unitKey !== 'string' || unitKey.length < 22) return sendError(res, 400, 'invalid', req);
  const existing = await getUnit(db, unitId);
  if (existing) {
    if (verifyUnitKey(unitKey, existing.salt, existing.key_hash)) return sendJson(res, 200, { ok: true, unitId, created: false, shortCode: await ensureShortCode(db, unitId) }, req);
    return sendError(res, 409, 'unit_exists', req);
  }
  // SPEC-M18 §4: new organisations are created by the founders and claimed with an invite (POST /api/invites/claim).
  void name; void insertUnit;
  return sendError(res, 403, 'invite_required', req);
}

async function handleAuthToken(db, req, res, limiter) {
  if (!limiter(clientIp(req))) return sendError(res, 429, 'rate_limited', req);
  const body = await readJson(req, BODY_LIMIT);
  let unit = await authUnit(db, req);
  if (!unit && typeof body.unitId === 'string' && typeof body.unitKey === 'string') {
    const u = await getUnit(db, body.unitId);
    if (u && verifyUnitKey(body.unitKey, u.salt, u.key_hash)) unit = u;
  }
  if (!unit) return sendError(res, 401, 'unauthorized', req);
  const { userId, pin } = body;
  if (typeof userId !== 'string' || typeof pin !== 'string') return sendError(res, 400, 'invalid', req);
  const user = await withUnit(db, unit.unit_id, (u) => latestUser(u, unit.unit_id, userId));
  if (!user || user.active !== true || !verifyPinServer(pin, user.pinHash, user.pinSalt)) return sendError(res, 401, 'unauthorized', req);
  const { token, exp } = await signToken(db, { unitId: unit.unit_id, userId });
  return sendJson(res, 200, { ok: true, token, exp }, req);
}

/** #24: database errors after which nothing of the push was written and a retry can succeed. */
const RETRYABLE_DB_ERRORS = new Set(['55P03', '57014', '40P01']); // lock_not_available, query_canceled, deadlock_detected
/**
 * #24: writing pushes of one unit that may hold or wait for its write lock at once, per server process. A push that
 * waits keeps a pooled connection (pool of 8), so without a cap one unit's burst could leave other units waiting for a
 * connection. Extra pushes get 503 `busy` straight away and the phone retries. Correctness comes from the lock, not this.
 */
const MAX_WRITERS_PER_UNIT = 2;

/**
 * #24: the sync protocol this server speaks. Clients before #24 send no `x-sync-protocol` header; their sync code
 * deletes and re-pulls records outside a transaction and keeps one cursor for the whole browser, which would corrupt
 * the state a newer tab keeps in the same IndexedDB. They are refused (426) before anything is read or written, so
 * such a tab changes nothing on the device and keeps its entries pending until it reloads the new app.
 */
export const SYNC_PROTOCOL = 2;

async function handleSync(db0, req, res, writers) {
  const unit = await authUnit(db0, req);
  if (!unit) return sendError(res, 401, 'unauthorized', req);
  if (!(Number(req.headers['x-sync-protocol']) >= SYNC_PROTOCOL)) {
    await readBody(req, BODY_LIMIT).catch(() => undefined);
    return sendError(res, 426, 'client_outdated', req);
  }
  const body = await readJson(req, BODY_LIMIT);
  const writes = Array.isArray(body.records) && body.records.length > 0;
  const unitId = unit.unit_id;
  if (writes) {
    // #24 (R3-04): a writing push is admitted, and may wait for the unit's lock, only once its sender is known: a
    // valid token for this unit from an active user. A unit with no users yet (bootstrap) needs no token. This is
    // checked again under the lock (syncUnit), which is the authority; this check only keeps others out of the queue.
    const why = await withUnit(db0, unitId, (db) => writerProblem(db, req, unitId));
    if (why) return sendError(res, 401, why, req);

    const n = writers.get(unitId) ?? 0;
    if (n >= MAX_WRITERS_PER_UNIT) return sendError(res, 503, 'busy', req);
    writers.set(unitId, n + 1);
  }
  // SPEC-M18 §5: everything below reads and writes inside one transaction scoped to this unit (row-level security).
  let out;
  try {
    out = await withUnit(db0, unitId, (db) => syncUnit(db, req, unit, body));
  } catch (e) {
    // #24: the unit stayed busy past the lock limit, or a statement ran past its limit. The transaction was rolled
    // back, so nothing of this push is stored; the phone keeps its entries and retries with its usual backoff.
    if (RETRYABLE_DB_ERRORS.has(e?.code)) return sendError(res, 503, 'busy', req);
    throw e;
  } finally {
    if (writes) { const n = (writers.get(unitId) ?? 1) - 1; if (n > 0) writers.set(unitId, n); else writers.delete(unitId); }
  }
  return sendJson(res, out.status, out.body, req);
}

/** #24 (R3-04): '' when this request may write for the unit, else the 401 reason. Read-only; no lock. */
async function writerProblem(db, req, unitId) {
  if ((await userRecordCount(db, unitId)) === 0) return ''; // bootstrap: the rules allow only the owner and settings
  const token = await bearerAuth(db, req);
  if (!token || token.unitId !== unitId) return 'needs_login';
  const user = await latestUser(db, unitId, token.userId);
  return user && user.active === true ? '' : 'needs_login';
}

async function syncUnit(db, req, keyUnit, body) {
  const incoming = Array.isArray(body.records) ? body.records : [];
  const since = Number.isFinite(body.since) ? Number(body.since) : 0;
  const limit = Number.isFinite(body.limit) && body.limit > 0 ? Math.min(Number(body.limit), PULL_LIMIT) : PULL_LIMIT;
  const unitId = keyUnit.unit_id;
  // #24: a push that carries records takes the unit's write lock before it reads anything the rules check, and
  // before any record gets a seq. Pushes of one unit then run one at a time, so each sees every earlier push and
  // seq order is commit order (a pull never passes a record that commits later). The organisation's status and
  // modules come from the row read under the lock, not from the key check before the transaction.
  // A pull-only sync takes no lock and answers with the row from the key check.
  let unit = keyUnit;
  if (incoming.length > 0) {
    unit = await lockUnitForWrite(db, unitId);
    if (!unit) return { status: 401, body: { ok: false, error: 'unauthorized' } };
  }
  const org = orgOf(unit);

  const hasUsers = (await userRecordCount(db, unitId)) > 0;
  let auth = null;
  if (hasUsers) {
    const token = await bearerAuth(db, req);
    if (!token || token.unitId !== unitId) {
      if (incoming.length > 0) return { status: 401, body: { ok: false, error: 'needs_login' } };
      const rows = await userRecordsSince(db, unitId, since, limit);
      return { status: 200, body: { accepted: [], rejected: [], records: rows.map((r) => publicRec(r.rec)), cursor: since, org } };
    }
    const user = await latestUser(db, unitId, token.userId);
    // #24 (R3-04): under the lock again, the writer must still be an active user of this unit.
    if (incoming.length > 0 && !(user && user.active === true)) return { status: 401, body: { ok: false, error: 'needs_login' } };
    auth = { userId: token.userId, role: user?.role };
  }

  const accepted = []; const rejected = [];
  const batchUsers = new Map(); // entityId → payload accepted earlier in this batch (owner + edit in one push)
  const ctx = {
    unitId, auth, hasUsers,
    locked: await lockedMonths(db, unitId),
    paid: await paidPairs(db, unitId),
    batch: { ids: new Set(), paid: new Set() },
    targets: null, prevWorker: null,
    serverDay: istDay(new Date()), // SPEC-M16 §5: "today" for staff undo is the server's IST date at receive time
    stock: null,
    perms: operatorPerms(await latestSetting(db, unitId)), // SPEC-M13: the owner's toggles for all operators
    ...(await correctionHistory(db, unitId)),               // SPEC-M14: reversed payments, re-locks
  };
  const isOperator = Boolean(auth && auth.role !== 'owner');
  // What this token may see: operators lose prices while the owner hides them (SPEC-M13). Sent back as `view`.
  const view = { seePrices: !isOperator || ctx.perms.seePrices };
  // Operator edits of price-carrying masters keep the stored prices (the operator's phone never had them).
  const priceTypes = isOperator && !view.seePrices ? Object.keys(PRICE_FIELDS).filter((t) => incoming.some((r) => r?.type === t)) : [];
  const prevMasters = new Map();
  for (const t of priceTypes) prevMasters.set(t, await latestByEntity(db, unitId, t));
  // SPEC-M16 §4: item balances, only when this push moves stock (or may reverse a move).
  const STOCK_TYPES = new Set(['stock_in', 'stock_out', 'stock_adjust', 'finished_in', 'delivery', 'reversal']);
  if (incoming.some((r) => STOCK_TYPES.has(r?.type))) ctx.stock = await stockBalances(db, unitId, stockMove);
  // SPEC-M15: catalogue balances and reservations, only when this push touches the catalogue or orders.
  const catalogue = needsCatalogue(incoming) ? await loadCatalogue(db, unitId) : null;
  // Lazy helpers for rules that need other records.
  // #48: a reversal's target is a stored record, or one accepted earlier in this push (added below when it is accepted);
  // an entry the server refuses in this push is never a target, so undoing it gives nothing back.
  const inPushTargets = new Set();
  if (incoming.some((r) => r?.type === 'reversal')) {
    ctx.targets = new Map();
    ctx.undone = await reversedTargetIds(db, unitId); // #49: entries already undone; another undo of one changes nothing
    for (const r of incoming) if (r?.type === 'reversal' && typeof r.payload?.targetId === 'string') {
      const row = await getRecordById(db, r.payload.targetId);
      if (row) ctx.targets.set(r.payload.targetId, row.json);
      else inPushTargets.add(r.payload.targetId);
    }
  }
  // Sprint 3 (#30, #33, H-001): worker, setting and item versions and which items have moved, when this push may change them or pays a month.
  if (incoming.some((r) => ['worker', 'setting', 'item', 'reversal', 'wage_payment'].includes(r?.type))) ctx.history = historyState(await historyRows(db, unitId), await reversedTargetIds(db, unitId));
  if (incoming.some((r) => r?.type === 'worker')) {
    const rows = await recordsOfType(db, unitId, 'worker');
    const latest = new Map();
    for (const row of rows) { const p = row.rec?.payload; if (p?.entityId) latest.set(p.entityId, p); }
    ctx.prevWorker = (entityId) => latest.get(entityId);
  }

  for (const rec of incoming) {
    if (rec && typeof rec.id === 'string') {
      const existing = await getRecordById(db, rec.id);
      if (existing) {
        // #24: the same record again (a retry after a lost answer, or a second tab of the app) is answered
        // accepted without a second insert. Another login or other content under a stored id is refused, and the
        // stored record never changes.
        const why = replayProblem(rec, existing, { unitId, auth, view });
        if (why) { rejected.push({ id: rec.id, reason: why }); continue; }
        accepted.push(rec.id); ctx.batch.ids.add(rec.id); continue;
      }
    }
    // SPEC-M18 §3: a paused organisation reads but writes nothing (the phone keeps the entries).
    if (org.status !== 'active') { rejected.push({ id: rec?.id, reason: 'org_paused' }); continue; }
    // SPEC-M18 §2: records of a module that is off, and reversals of them, are refused; their data stays.
    const mod = moduleOfType(rec?.type === 'reversal' ? ctx.targets?.get(rec?.payload?.targetId)?.type : rec?.type);
    if (mod && !org.modules[mod]) { rejected.push({ id: rec?.id, reason: 'module_off' }); continue; }
    // SPEC-M11: phones no longer hold PIN hashes. A `user` record without them is an edit:
    // keep the stored hash/salt. A brand-new user must bring both.
    let toCheck = rec;
    if (rec?.type === 'user' && rec.payload && typeof rec.payload === 'object') {
      const p = rec.payload;
      const hasHash = p.pinHash !== undefined || p.pinSalt !== undefined;
      if (hasHash) {
        if (typeof p.pinHash !== 'string' || !p.pinHash || typeof p.pinSalt !== 'string' || !p.pinSalt) { rejected.push({ id: rec.id, reason: 'invalid_user' }); continue; }
      } else {
        const prev = batchUsers.get(p.entityId) ?? (await latestUser(db, unitId, p.entityId));
        if (!prev?.pinHash || !prev?.pinSalt) { rejected.push({ id: rec.id, reason: 'invalid_user' }); continue; }
        toCheck = { ...rec, payload: { ...p, pinHash: prev.pinHash, pinSalt: prev.pinSalt } };
      }
    }
    if (rec && priceTypes.includes(rec.type) && rec.payload && typeof rec.payload === 'object') {
      const fields = PRICE_FIELDS[rec.type];
      if (fields.some((k) => rec.payload[k] !== undefined)) { rejected.push({ id: rec.id, reason: 'forbidden_price' }); continue; }
      const prev = prevMasters.get(rec.type)?.get(rec.payload.entityId);
      if (prev) toCheck = { ...rec, payload: { ...rec.payload, ...Object.fromEntries(fields.filter((k) => prev[k] !== undefined).map((k) => [k, prev[k]])) } };
    }
    const verdict = evaluate(toCheck, ctx);
    if (!verdict.ok) { rejected.push({ id: rec?.id, reason: verdict.reason }); continue; }
    // #49: an undo of an entry that is already undone is stored as written but changes nothing.
    const target = rec.type === 'reversal' ? ctx.targets?.get(rec.payload.targetId) : undefined;
    const live = target && !ctx.undone?.has(rec.payload.targetId) ? target : undefined;
    if (catalogue) {
      const why = catalogueCheck(catalogue, toCheck, live);
      if (why) { rejected.push({ id: rec.id, reason: why }); continue; }
    }
    const stored = { ...toCheck, sync: 'synced' }; delete stored.rejectReason;
    // #24: the digest is of `rec`, the record as submitted, not of `stored`, which the server may have completed.
    if (!(await insertRecord(db, { id: rec.id, unitId, type: rec.type, rec: stored, digest: submissionDigest(rec) }))) { rejected.push({ id: rec.id, reason: 'duplicate_id' }); continue; }
    accepted.push(rec.id); ctx.batch.ids.add(rec.id);
    if (inPushTargets.has(rec.id)) ctx.targets.set(rec.id, toCheck); // #48: now a valid target for an undo later in this push
    if (rec.type === 'period_lock') ctx.locked.add(rec.payload.month);
    // Keep the batch view current: later records in the same push see this one.
    const move = ctx.stock ? stockMove(rec) : null;
    if (move) ctx.stock.set(move.itemId, (ctx.stock.get(move.itemId) ?? 0) + move.delta);
    if (live) {
      ctx.undone.add(rec.payload.targetId);
      if (live.type === 'period_lock' && live.payload?.month) { ctx.locked.delete(live.payload.month); ctx.relocked.add(live.payload.month); } // unlock reopens the month
      if (live.type === 'wage_payment' && live.payload) { const k = `${live.payload.workerId}|${live.payload.month}`; ctx.paid.delete(k); ctx.batch.paid.delete(k); ctx.reversedPaid.add(k); }
      const undone = ctx.stock ? stockMove(live) : null;
      if (undone) ctx.stock.set(undone.itemId, (ctx.stock.get(undone.itemId) ?? 0) - undone.delta);
    }
    applyHistory(ctx.history, toCheck, live);
    if (rec.type === 'user') batchUsers.set(toCheck.payload.entityId, toCheck.payload);
    if (catalogue) {
      applyCatalogue(catalogue, toCheck, 1);
      if (live) applyCatalogue(catalogue, live, -1);
    }
  }

  // #24: `known` is the stored copy, as this login may see it, of every pushed id this unit holds after the push:
  // new records, replays, and refusals of an id that is already stored. The phone keeps exactly these copies, also
  // when they are behind its cursor. At most KNOWN_LIMIT entries; a phone falls back to a search for the rest.
  const knownIds = [...new Set(incoming.map((r) => r?.id).filter((id) => typeof id === 'string'))].slice(0, KNOWN_LIMIT);
  const knownRows = await recordsByIds(db, unitId, knownIds);
  const known = knownIds.filter((id) => knownRows.has(id)).map((id) => publicRec(knownRows.get(id), view));
  const pulled = await recordsSince(db, unitId, since, limit);
  const cursor = pulled.length ? pulled[pulled.length - 1].seq : since;
  return { status: 200, body: { accepted, rejected, records: pulled.map((r) => publicRec(r.rec, view)), cursor, view, org, known } };
}

/** SPEC-M11: photos need the unit key and, once the unit has users, a valid user token for that unit. */
async function photoAuth(db, req, res) {
  const unit = await authUnit(db, req);
  if (!unit) { sendError(res, 401, 'unauthorized', req); return null; }
  if ((await withUnit(db, unit.unit_id, (u) => userRecordCount(u, unit.unit_id))) > 0) {
    const token = await bearerAuth(db, req);
    if (!token || token.unitId !== unit.unit_id) { sendError(res, 401, 'needs_login', req); return null; }
  }
  return unit;
}
async function handlePutPhoto(db, req, res, id) {
  const unit = await photoAuth(db, req, res);
  if (!unit) { await readBody(req, PHOTO_LIMIT).catch(() => undefined); return undefined; }
  const mime = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (!PHOTO_MIME_ALLOW.has(mime)) { await readBody(req, PHOTO_LIMIT).catch(() => undefined); return sendError(res, 415, 'unsupported_media_type', req); }
  const buf = await readBody(req, PHOTO_LIMIT);
  // SPEC-M16 §6: never overwrite a photo, never move it between units.
  const result = await withUnit(db, unit.unit_id, (u) => putPhoto(u, { id, unitId: unit.unit_id, mime, bytes: buf }));
  if (result === 'taken') return sendError(res, 409, 'photo_id_taken', req);
  if (result === 'exists') return sendError(res, 409, 'photo_exists', req);
  return sendJson(res, 200, { ok: true, id }, req);
}
async function handleGetPhoto(db, req, res, id) {
  const unit = await photoAuth(db, req, res);
  if (!unit) return undefined;
  const row = await withUnit(db, unit.unit_id, (u) => getPhoto(u, unit.unit_id, id));
  if (!row) return sendError(res, 404, 'not_found', req);
  const mime = PHOTO_MIME_ALLOW.has(row.mime) ? row.mime : 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': mime, 'Content-Length': row.bytes.length, 'Content-Disposition': 'inline; filename="photo"', 'X-Content-Type-Options': 'nosniff', ...corsHeaders(req) });
  res.end(Buffer.from(row.bytes));
}

// ---------- SPEC-M07: worker links + public worker data ----------

/** Resolve a logged-in owner/staff for unit-scoped actions; sends the error itself and returns null on failure. */
async function requireStaffOrOwner(db, req, res) {
  const unit = await authUnit(db, req);
  if (!unit) { sendError(res, 401, 'unauthorized', req); return null; }
  const token = await bearerAuth(db, req);
  if (!token || token.unitId !== unit.unit_id) { sendError(res, 401, 'needs_login', req); return null; }
  const role = await withUnit(db, unit.unit_id, (u) => userRole(u, unit.unit_id, token.userId));
  if (role !== 'owner' && role !== 'staff') { sendError(res, 403, 'forbidden', req); return null; }
  return { unit, userId: token.userId, role };
}

/** GET /api/units/me → {unitId, name, shortCode} (unit-key auth). */
async function handleUnitMe(db, req, res) {
  const unit = await authUnit(db, req);
  if (!unit) return sendError(res, 401, 'unauthorized', req);
  return sendJson(res, 200, { ok: true, unitId: unit.unit_id, name: unit.name, shortCode: await ensureShortCode(db, unit.unit_id), org: orgOf(unit) }, req);
}

/** POST /api/worker-links {workerId, regenerate?} → {token}. Owner or staff. */
async function handleWorkerLink(db, req, res) {
  const who = await requireStaffOrOwner(db, req, res);
  if (!who) return undefined;
  const body = await readJson(req, BODY_LIMIT);
  if (typeof body.workerId !== 'string') return sendError(res, 400, 'invalid', req);
  const worker = await withUnit(db, who.unit.unit_id, (u) => latestWorker(u, who.unit.unit_id, body.workerId));
  if (!worker || worker.active !== true) return sendError(res, 404, 'not_found', req);
  const existing = await activeWorkerLink(db, who.unit.unit_id, body.workerId);
  if (existing && !body.regenerate) return sendJson(res, 200, { ok: true, token: existing.token, created: false }, req);
  const token = randomBytes(24).toString('base64url');
  await createWorkerLink(db, who.unit.unit_id, body.workerId, token);
  return sendJson(res, 201, { ok: true, token, created: true }, req);
}

/** POST /api/worker-links/revoke {workerId} → 204. Owner or staff. */
async function handleWorkerLinkRevoke(db, req, res) {
  const who = await requireStaffOrOwner(db, req, res);
  if (!who) return undefined;
  const body = await readJson(req, BODY_LIMIT);
  if (typeof body.workerId !== 'string') return sendError(res, 400, 'invalid', req);
  await revokeWorkerLinks(db, who.unit.unit_id, body.workerId);
  res.writeHead(204, { ...securityHeaders(), ...corsHeaders(req) }); res.end();
  return undefined;
}

/** GET /api/w/shop/:code → {unitName, workers:[{workerId,name,jobTitle}]} (names only; rate-limited). */
async function handleWorkerShop(db, req, res, shortCode) {
  const unit = await getUnitByShortCode(db, shortCode);
  if (!unit) return sendError(res, 404, 'not_found', req);
  if (unit.status === 'invited') return sendError(res, 404, 'not_found', req);
  return sendJson(res, 200, { ok: true, unitName: unit.name, workers: await withUnit(db, unit.unit_id, (u) => activeWorkers(u, unit.unit_id)) }, req);
}

/** POST /api/w/claim {shopCode, workerId, code} → {token}. Verifies the worker's 4-digit access code. */
async function handleWorkerClaim(db, req, res) {
  const body = await readJson(req, BODY_LIMIT);
  const { shopCode, workerId, code } = body;
  if (typeof shopCode !== 'string' || typeof workerId !== 'string' || typeof code !== 'string') return sendError(res, 400, 'invalid', req);
  const unit = await getUnitByShortCode(db, shopCode);
  if (!unit) return sendError(res, 404, 'not_found', req);
  const worker = await withUnit(db, unit.unit_id, (u) => latestWorker(u, unit.unit_id, workerId));
  if (!worker || worker.active !== true || typeof worker.accessCode !== 'string' || worker.accessCode !== code) return sendError(res, 401, 'wrong_code', req);
  const existing = await activeWorkerLink(db, unit.unit_id, workerId);
  if (existing) return sendJson(res, 200, { ok: true, token: existing.token }, req);
  const token = randomBytes(24).toString('base64url');
  await createWorkerLink(db, unit.unit_id, workerId, token);
  return sendJson(res, 200, { ok: true, token }, req);
}

/** GET /api/w/:token → everything a worker may see about themselves. 404 unknown, 410 revoked. */
async function handleWorkerData(db, req, res, token) {
  const link = await getWorkerLink(db, token);
  if (!link) return sendError(res, 404, 'not_found', req);
  if (link.revoked_at) return sendError(res, 410, 'revoked', req);
  const unit = await getUnit(db, link.unit_id);
  const { worker, records, versions } = await withUnit(db, link.unit_id, async (u) => ({ worker: await latestWorker(u, link.unit_id, link.worker_id), records: await workerRecords(u, link.unit_id, link.worker_id), versions: await workerVersions(u, link.unit_id, link.worker_id) }));
  if (!unit || !worker) return sendError(res, 404, 'not_found', req);
  const { accessCode: _hidden, ...safeWorker } = worker; // never expose the code on the public page
  // #30: this worker's earlier versions, so each month uses the rate in force then; never the access code.
  const workerVersionsSafe = versions.map((r) => { const { accessCode: _c, ...payload } = r.payload ?? {}; return { ...r, payload }; });
  let ownerPhone = '';
  for (const r of records) if (r.type === 'setting' && typeof r.payload?.ownerPhone === 'string') ownerPhone = r.payload.ownerPhone;
  return sendJson(res, 200, { ok: true, unitName: unit.name, shopCode: await ensureShortCode(db, unit.unit_id), ownerPhone, worker: safeWorker, workerId: link.worker_id, records, workerVersions: workerVersionsSafe, org: orgOf(unit), fetchedAt: new Date().toISOString() }, req);
}

// ---------- SPEC-M09: platform admin ----------
async function requireAdmin(db, req, res) {
  const h = req.headers['authorization'];
  const m = typeof h === 'string' ? h.match(/^Bearer\s+(.+)$/) : null;
  const tok = m ? await verifyAdminToken(db, m[1]) : null;
  if (!tok || !adminKeys().has(tok.admin)) { sendError(res, 401, 'admin_unauthorized', req); return null; }
  return tok;
}
/** POST /api/admin/login {name, key} → {token, name}. */
async function handleAdminLogin(db, req, res) {
  const keys = adminKeys();
  if (keys.size === 0) return sendError(res, 403, 'admin_disabled', req);
  const body = await readJson(req, BODY_LIMIT);
  const name = String(body.name || '').trim().toLowerCase();
  const key = String(body.key || '');
  const expected = keys.get(name);
  if (!expected || !constantTimeEqual(expected, key)) return sendError(res, 401, 'admin_unauthorized', req);
  const { token, exp } = await signAdminToken(db, name);
  return sendJson(res, 200, { ok: true, token, exp, name }, req);
}
/** GET /api/admin/units → every unit with counts for the current IST month. */
async function handleAdminUnits(db, req, res) {
  if (!(await requireAdmin(db, req, res))) return undefined;
  const month = istDay(new Date()).slice(0, 7);
  return sendJson(res, 200, { ok: true, month, units: await withAdmin(db, (a) => adminUnits(a, month)) }, req);
}
/** GET /api/admin/units/:unitId → the organisation, its invite and its usage. No business data (owner 2026-11-06). */
async function handleAdminUnit(db, req, res, unitId) {
  if (!(await requireAdmin(db, req, res))) return undefined;
  const unit = await getUnit(db, unitId);
  if (!unit) return sendError(res, 404, 'not_found', req);
  const month = istDay(new Date()).slice(0, 7);
  const usage = await withAdmin(db, (a) => adminUsage(a, unitId, month, moduleOfType));
  return sendJson(res, 200, { ok: true, unit: { unitId: unit.unit_id, name: unit.name, shortCode: unit.short_code }, org: orgOf(unit), invite: await latestInvite(db, unitId), usage }, req);
}
/** GET /api/admin/industries → the industries and their default modules. */
async function handleAdminIndustries(db, req, res) {
  if (!(await requireAdmin(db, req, res))) return undefined;
  return sendJson(res, 200, { ok: true, modules: MODULES, industries: Object.values(INDUSTRIES).map((i) => ({ ...i, defaultModules: effectiveModules(i.defaultModules) })) }, req);
}
const cleanText = (v, max = 80) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const LANGS = new Set(['hi', 'hin', 'en']);
/** POST /api/admin/orgs {name, industry, modules?, lang, ownerName, ownerPhone} → {unitId, invite: {token, code, expiresAt}}. */
async function handleAdminCreateOrg(db, req, res) {
  const admin = await requireAdmin(db, req, res);
  if (!admin) return undefined;
  const b = await readJson(req, BODY_LIMIT);
  const name = cleanText(b.name); const ownerName = cleanText(b.ownerName); const ownerPhone = cleanText(b.ownerPhone, 20).replace(/[^\d+]/g, '');
  const lang = LANGS.has(b.lang) ? b.lang : 'hi';
  if (!name || !ownerName || !/^\+?\d{10,13}$/.test(ownerPhone) || !isIndustry(b.industry)) return sendError(res, 400, 'invalid', req);
  const modules = b.modules === undefined ? effectiveModules(INDUSTRIES[b.industry].defaultModules) : cleanModules(b.modules);
  if (!modules) return sendError(res, 400, 'invalid_modules', req);
  const unitId = 'u-' + randomBytes(9).toString('base64url');
  const shortCode = await insertInvitedUnit(db, { unitId, name, industry: b.industry, modules, createdBy: admin.admin });
  const invite = await createInvite(db, { unitId, ownerName, ownerPhone, lang, createdBy: admin.admin });
  await addPlatformEvent(db, { actor: admin.admin, unitId, action: 'create', after: { name, industry: b.industry, modules, ownerName, ownerPhone, lang }, reason: cleanText(b.reason, 300) });
  return sendJson(res, 201, { ok: true, unitId, shortCode, invite }, req);
}
/** POST /api/admin/units/:id/invite {action: 'resend' | 'cancel', reason?} → resend returns new secrets; the old invite stops working. */
async function handleAdminInvite(db, req, res, unitId) {
  const admin = await requireAdmin(db, req, res);
  if (!admin) return undefined;
  const b = await readJson(req, BODY_LIMIT);
  const unit = await getUnit(db, unitId);
  if (!unit) return sendError(res, 404, 'not_found', req);
  if (unit.status !== 'invited') return sendError(res, 409, 'already_joined', req);
  const prev = await latestInvite(db, unitId);
  if (b.action === 'cancel') {
    await cancelInvites(db, unitId);
    await addPlatformEvent(db, { actor: admin.admin, unitId, action: 'invite_cancel', before: prev ? { state: prev.state } : undefined, reason: cleanText(b.reason, 300) });
    return sendJson(res, 200, { ok: true }, req);
  }
  if (b.action !== 'resend' || !prev) return sendError(res, 400, 'invalid', req);
  const invite = await createInvite(db, { unitId, ownerName: prev.ownerName, ownerPhone: prev.ownerPhone, lang: prev.lang, createdBy: admin.admin });
  await addPlatformEvent(db, { actor: admin.admin, unitId, action: 'invite_resend', before: { state: prev.state, expiresAt: prev.expiresAt }, after: { expiresAt: invite.expiresAt }, reason: cleanText(b.reason, 300) });
  return sendJson(res, 200, { ok: true, invite }, req);
}
/** POST /api/admin/units/:id/org {modules?, status?, reason} → the new org. A reason is required (SPEC-M18 §6). */
async function handleAdminSetOrg(db, req, res, unitId) {
  const admin = await requireAdmin(db, req, res);
  if (!admin) return undefined;
  const b = await readJson(req, BODY_LIMIT);
  const reason = cleanText(b.reason, 300);
  if (!reason) return sendError(res, 400, 'reason_required', req);
  const unit = await getUnit(db, unitId);
  if (!unit) return sendError(res, 404, 'not_found', req);
  const before = orgOf(unit);
  const fields = {};
  if (b.modules !== undefined) { const m = cleanModules({ ...before.modules, ...b.modules }); if (!m) return sendError(res, 400, 'invalid_modules', req); fields.modules = m; }
  if (b.status !== undefined) {
    if (!['active', 'paused'].includes(b.status) || !STATUSES.includes(b.status)) return sendError(res, 400, 'invalid_status', req);
    if (unit.status === 'invited') return sendError(res, 409, 'not_joined', req);
    fields.status = b.status;
  }
  if (!fields.modules && !fields.status) return sendError(res, 400, 'invalid', req);
  await setOrgFields(db, unitId, fields);
  const after = orgOf(await getUnit(db, unitId));
  await addPlatformEvent(db, { actor: admin.admin, unitId, action: fields.status && !fields.modules ? 'status' : fields.modules && !fields.status ? 'modules' : 'org', before, after, reason });
  return sendJson(res, 200, { ok: true, org: after }, req);
}
/** GET /api/admin/units/:id/events → the founders' changes log for this organisation. */
async function handleAdminEvents(db, req, res, unitId) {
  if (!(await requireAdmin(db, req, res))) return undefined;
  return sendJson(res, 200, { ok: true, events: await platformEvents(db, unitId) }, req);
}
/** POST /api/invites/lookup {token | code} → who and what the invite is for. */
async function handleInviteLookup(db, req, res) {
  const b = await readJson(req, BODY_LIMIT);
  if (typeof b.token !== 'string' && typeof b.code !== 'string') return sendError(res, 400, 'invalid', req);
  const inv = await findInvite(db, b.token ? { token: b.token } : { code: b.code });
  if (!inv) return sendError(res, 404, 'invite_not_found', req);
  if (inv.state !== 'open') return sendError(res, 410, `invite_${inv.state}`, req);
  const unit = await getUnit(db, inv.unit_id);
  if (!unit || unit.status !== 'invited') return sendError(res, 410, 'invite_used', req);
  return sendJson(res, 200, { ok: true, unitName: unit.name, ownerName: inv.owner_name, ownerPhone: inv.owner_phone, lang: inv.lang, industry: unit.industry, expiresAt: inv.expires_at }, req);
}
/** POST /api/invites/claim {token | code, unitKey} → the unit is now this phone's; it writes the owner and settings next (bootstrap). */
async function handleInviteClaim(db, req, res) {
  const b = await readJson(req, BODY_LIMIT);
  if ((typeof b.token !== 'string' && typeof b.code !== 'string') || typeof b.unitKey !== 'string' || b.unitKey.length < 22) return sendError(res, 400, 'invalid', req);
  const inv = await findInvite(db, b.token ? { token: b.token } : { code: b.code });
  if (!inv) return sendError(res, 404, 'invite_not_found', req);
  if (inv.state !== 'open') return sendError(res, 410, `invite_${inv.state}`, req);
  const { salt, hash } = hashUnitKey(b.unitKey);
  if (!(await claimInvite(db, inv.id, inv.unit_id, { keyHash: hash, salt }))) return sendError(res, 410, 'invite_used', req);
  const unit = await getUnit(db, inv.unit_id);
  await addPlatformEvent(db, { actor: 'owner', unitId: inv.unit_id, action: 'joined', after: { ownerName: inv.owner_name } });
  return sendJson(res, 200, { ok: true, unitId: unit.unit_id, name: unit.name, shortCode: unit.short_code, ownerName: inv.owner_name, ownerPhone: inv.owner_phone, lang: inv.lang, org: orgOf(unit) }, req);
}
function istDay(date) { const s = new Date(date.getTime() + 5.5 * 3600 * 1000); return s.toISOString().slice(0, 10); }

/** SPEC-M18 §1: what the platform allows this unit, as sent to its phones. */
function orgOf(unit) { return { industry: unit.industry || 'carpet', modules: effectiveModules(unit.modules), status: unit.status || 'active' }; }
