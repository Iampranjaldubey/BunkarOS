# 1ERP — Architecture

How the app is built, what it stores and which rules the server enforces. Decisions and acceptance
criteria live in `SPECS.md`; this file describes the code on `main` as it is (2026-12-17). The code still uses the old project name, Bunkar,
in identifiers such as `BUNKAR_SECRET`, the `bunkar_app` role and the `bunkar.*` storage keys.

## 1. Shape of the system

```
 phone / laptop browser (PWA)                         server (Node 24)                 Postgres 16
 ┌──────────────────────────────┐   POST /api/sync    ┌──────────────────────┐       ┌───────────────┐
 │ React screens                │ ◀────────────────▶ │ routes.mjs (node:http)│ ────▶ │ units         │
 │ domain/* (pure projections)  │   PUT/GET photos    │ rules.mjs (validation)│       │ records (JSONB│
 │ Dexie: records/photos/meta   │                     │ token.mjs (HMAC, PIN) │       │ photos (bytea)│
 │ sync/client.ts (push + pull) │                     │ catalogue.mjs         │       │ worker_links  │
 │ service worker (offline)     │                     │ industries.mjs        │       │ invites       │
 └──────────────────────────────┘                     │ static.mjs (app/dist) │       │ platform_events│
                                                      └──────────────────────┘       │ meta          │
                                                                                     └───────────────┘
```

- **Offline first.** Every entry is written to IndexedDB on the device first (`addRecord`, `sync: 'pending'`).
  The sync client pushes about 0.8 s after a write, every 30 s, and when the browser comes back online.
- **Append-only.** Nothing is updated or deleted. A master edit is a new version with the same `entityId`
  (latest `at` wins). A correction is a `reversal` record pointing at the old one, plus a new record.
- **Same maths everywhere.** The browser computes every number (wages, stock, orders, dashboard) with the
  pure functions in `app/src/domain/`. The server checks rules and wage arithmetic; it does not compute reports.
- **Units.** Money in integer paise. Quantities in integer thousandths of the item's unit (grams for kg,
  pcs × 1000). Days are `YYYY-MM-DD` in Asia/Kolkata.

- **Platform.** One server hosts many organisations (units). Each has an industry (carpet or bags), a set of
  modules and a status, all owned by the founders. Every unit request runs under Postgres row-level security (§5).

Code size: about 13 400 lines in `app/src` (excluding tests) and 1 700 in `server/` (2026-12-17).

## 2. Features

| Area | Screens | What it does |
|---|---|---|
| Landing page (SPEC-M19, M20) | `/` | Public 1ERP front page for any manufacturing unit, English by default with Hindi and Hinglish. "Log in" opens an industry chooser on a new device and `/login` on a joined one. A logged-in device or an installed app goes straight to `/home`. |
| Setup & login | `/setup`, `/join/:token`, `/login` | The owner joins an organisation the founders created, with the invite link (`/join/:token`) or the 8-character code typed on `/setup`, and sets a 4-digit PIN. Another phone joins with unit code + key. Pick a name, enter PIN. Logins last 365 days. Setup and login use the industry's look (unit > invite > chooser > neutral, SPEC-M20). Hindi / Hinglish / English on every screen; light / dark / auto theme. |
| Roles | — | Owner: everything, including wage overrides (SPEC-M14). Operator (`staff`, munshi): what the owner's toggles allow (SPEC-M13): add entries, edit past entries, see prices, export. Never settings, users, pay rates, month lock or overrides. Without "edit past entries", own records of the same server day only. |
| Workers | `/workers`, `/workers/new`, `/workers/:id` | Name, phone, job, pay type (monthly / daily / per piece) with rate, OT rate per hour, joining date, photo, 4-digit worker code. Detail: month grid P/H/A/OT, advances, last payment, balance, worker-page link. |
| Attendance | `/attendance` | One screen for all active workers: Present / Half / Absent, OT ± 0.5 h (only while the owner has overtime on), "all present", piece entries. Re-marking a day reverses the old mark. Shows "छुट्टी" or "रविवार" when the day is off. Locked months refuse marks. |
| Advances | `/advances/new` | Cash or UPI, any unlocked day, photo above the owner's limit. |
| Wages | `/wages`, `/wages/:month/:workerId` | Month sheet with totals. Pay screen: line-by-line breakdown, deduction lines, advance recovery, ₹1 rounding, owner override of any line with a reason before payment (SPEC-M14), payment mode, photo above the limit, A4 slip from the owner's slip sections, WhatsApp slip after preview. A paid month is shown from the stored payment (SPEC-M16). Owner locks / unlocks a month. |
| Stock | `/stock`, `/stock/new`, `/stock/:id`, `/stock/move/in|out|adjust` | Raw items (kg / pcs / litre / metre) and finished carpets, low-stock level, in / out / adjust with reason, month ledger. Going below zero is blocked (owner may override). |
| Orders | `/orders`, `/orders/new`, `/orders/:id`, `/buyers` | Buyer, design, size, quantity, due date, price. Status New → In production → Finished → Delivered; partial deliveries (optionally from finished stock); overdue and due-soon flags; notes; WhatsApp status after preview. |
| Catalogue (SPEC-M15) | `/catalogue`, `/catalogue/new`, `/catalogue/:id`, `/catalogue/:id/edit` | Finished carpets with up to 4 photos (JPEG ≤ 1280 px, ≤ 300 KB), design, size (length × width in ft / m / cm), a quantity or a unique piece tag, material notes, cost and selling price (hidden from operators while "see prices" is off), notes. Grid with search and filters (design, size, status, price). Reserve for an order, release with a reason, deliver (reservation first), sold directly or written off with a date and a note, undo with a reason. The order page reserves and delivers from the catalogue. Old finished items stay as "पुराना" (legacy, DM-004); the item form makes raw materials only. |
| Home | `/home` | Today's attendance, wages due, advances outstanding, low stock, orders due / overdue, today's entries by user. Each tile opens its records. |
| Month report | `/month` | Attendance grid, wage sheet, stock movement, orders, cash / UPI out, usage per user. Excel export with 5 sheets (summary, attendance, wages, stock, orders); print. |
| Entry log | `/log` | Every record with author and time, filter by user, reverse with a reason (subject to role rules). |
| Settings | `/settings` | Language, theme, unit name, working days per month (W), photo limit, holidays, overtime on / off, off-day policy, slip sections, operator permissions (SPEC-M13), logins (add staff, deactivate), shop code, join code + key. |
| Worker's page | `/w/:token`, `/w`, `/w/join` | No login. Opened from a WhatsApp link or with shop code + name + worker code; remembered on that phone. Shows this month and expected pay, pay history with slip lines, advances, profile, "ask the owner". |
| Founders' console (SPEC-M18) | `/admin`, `/admin/new`, `/admin/units/:unitId`, `/admin/industries` | English. Every organisation with industry, status and this month's use; a 3-step wizard to create an organisation and invite its owner; per organisation: invite (resend, cancel), modules on / off, pause / resume (each with a reason), people, usage (counts, entries per user per day, last activity) and the changes log; industry packs. Never shows workers, wages, stock or entries. Needs `ADMIN_KEYS`. |

## 3. Data on the device (Dexie, database `bunkar-mvp`)

| Table | Key | Holds |
|---|---|---|
| `records` | `id` (indexes: type, unitId, sync, day, at) | Every `Rec` of the unit: own pending ones and everything pulled. |
| `photos` | `id` (index: sync) | Compressed JPEG blobs (longest edge ≤ 1280 px, quality ≈ 0.7) waiting for upload or already synced. |
| `meta` | `key` | `bunkar.unit` {unitId, unitKey, unitName}, `bunkar.auth` {token, exp, userId}, `bunkar.org` {industry, modules, status}, `cursor` (pull position), `unitRegistered`, `bunkar.lock.<userId>` (PIN lockout), `bunkar.pin.<userId>` (this phone's PIN verifier), `scrub.pin.v1`, `bunkar.identity` (the one active login: unit, user, role, generation, #24), `sync.unit|<unitId>` (cursor, view, epoch, `complete`, `scan` per unit, #24; replaces the older single `cursor`; `sync.view` is kept equal to the active unit's view for an older build), `sync.evidence|<unit>|<record>|<id>` (this device's refused or different attempts at entries the server holds, append-only, #24), `sync.last|<unitId>` (end of the last finished sync cycle of that unit on this device, #27), `sync.seen|<unitId>|<userId>` (refusals that login marked as seen; only quiets the alert, #27). |

`localStorage` holds the session (`bunkar.session`), device id, language, theme and the saved worker-page token.

## 4. Record model

Envelope (`app/src/db/types.ts`):

| Field | Meaning |
|---|---|
| `id` | UUID made on the device; the server is idempotent by id. |
| `type` | One of the record types below. |
| `unitId`, `payload` | Owning unit; type-specific data. |
| `by`, `role`, `device` | Author user id, role at the time, device id. |
| `at`, `day` | Real time (UTC ISO) and business day (IST, may be back-dated). |
| `sync`, `serverSeq`, `rejectReason` | `pending` / `synced` / `rejected`; server sequence; reason if rejected. |
| `photoIds`, `replaces` | Attached photos; id of the record this one replaced on an edit. |

Record types and payloads:

| Group | Type | Payload |
|---|---|---|
| Masters (versioned by `entityId`) | `user` | name, phone, role owner/staff, active. `pinHash`/`pinSalt` only on a device's own pending record (see §7). |
| | `setting` | entityId `'unit'`, unitName, ownerPhone, lang, workingDaysPerMonth (26), photoRequiredAbovePaise (200000), holidays[], overtimeEnabled (off), offDayPolicy (`sundays_and_holidays`), slipSections, operatorPerms (SPEC-M13) |
| | `worker` | name, phone, jobTitle, payType, salaryPaise / dailyRatePaise / pieceRatePaise, otRatePaise, joinedOn, active, photoId, accessCode |
| | `item` | name, kind raw/finished, unit kg/pcs/litre/metre, lowStockQty, active |
| | `buyer` | name, phone, city, active |
| | `order` | buyerId, orderNo, design, size, qty, dueDate, pricePaise, notes, receivedOn |
| Attendance & wages | `attendance` | workerId, status present/half/absent, otHours (0–16, step 0.5), note |
| | `piece_entry` | workerId, count, pieceRatePaise |
| | `advance` | workerId, amountPaise, mode cash/upi, note |
| | `wage_payment` | workerId, month, grossPaise, otPaise, deductions[], advanceRecoveredPaise, netPaise, roundingPaise, paidPaise, mode, snapshot of inputs |
| | `period_lock` | month |
| Stock | `stock_in` | itemId, qty, ratePaise, supplier |
| | `stock_out` | itemId, qty, purpose production/sale/other, workerId, orderId |
| | `stock_adjust` | itemId, qtyDelta (±), reason wastage/count_correction/damage/other, note |
| | `finished_in` | itemId, qty, orderId |
| Orders | `order_status` | orderId, status |
| | `delivery` | orderId, qty, finishedItemId (legacy item) or carpetId (catalogue) |
| Catalogue | `carpet` (master) | entityId, design, lengthMilli, widthMilli, sizeUnit, mode piece/quantity, tag, materialNotes, costPaise, pricePaise, notes, photoIds (0–4), active |
| | `carpet_in` | carpetId, qty |
| | `carpet_reserve` | carpetId, orderId, qty (a release is a reversal) |
| | `carpet_out` | carpetId, qty, kind sold/written_off, note |
| | `order_note` | orderId, text |
| Meta | `usage` | screen (owner opens of `/` and `/log`; excluded from business numbers) |
| | `reversal` | targetId, reason |

## 5. Postgres schema (`server/db.mjs`)

| Table | Columns | Notes |
|---|---|---|
| `units` | `unit_id` PK, `key_hash`, `salt`, `name`, `created_at`, `short_code`, `industry`, `modules` JSONB, `status`, `created_by` | Unit key stored as scrypt hash. `short_code` = 6-digit shop code, unique index. `industry` (default `carpet`), `modules` (a missing key means on; wages needs attendance) and `status` (`invited`, `active`, `paused`) belong to the founders (SPEC-M18 §1). |
| `records` | `seq` BIGSERIAL PK, `id` TEXT UNIQUE, `unit_id`, `type`, `json` JSONB, `at`, `day`, `submitted_digest` (nullable, #24) | The full `Rec` as JSONB. Indexes `(unit_id, seq)` for pulls and `(unit_id, type)` for rule lookups. `seq` is the pull cursor. `submitted_digest` is the SHA-256 of the record as submitted, for replay checks only; NULL for rows stored before it. |
| `photos` | `id` PK, `unit_id`, `mime`, `bytes` BYTEA | JPEG / PNG / WebP, ≤ 400 KB per upload. |
| `worker_links` | `token` PK, `unit_id`, `worker_id`, `created_at`, `revoked_at` | Worker-page links; a new link revokes the old one. |
| `invites` | `id` PK, `unit_id`, `token_hash`, `code_hash`, `owner_name`, `owner_phone`, `lang`, `created_by`, `created_at`, `expires_at`, `used_at`, `revoked_at` | Single-use owner invites, valid 7 days. Only SHA-256 hashes of the link token and the 8-character code are stored. |
| `platform_events` | `seq` PK, `at`, `actor`, `unit_id`, `action`, `before`, `after`, `reason` | Append-only log of founder actions and the owner's join. |
| `meta` | `key` PK, `value` | `hmac_secret` when `BUNKAR_SECRET` is not set. |

**Row-level security (SPEC-M18 §5).** `records` and `photos` have RLS enabled and forced. A row is visible
only when its `unit_id` equals the request's `app.unit_id` setting, or inside the founders' read path
(`app.admin = on`, used only for usage counts); writes must match `app.unit_id`. Each request runs in one
transaction scoped this way. At start-up the server creates the limited role `bunkar_app` (`NOLOGIN
NOBYPASSRLS`) when the database user may create roles, and serves every request through it; `platform_events`
and `photos` are insert and read only for that role. If no role can be created and the user bypasses RLS, the
server logs a warning. `worker_links` stay filtered in code, because the link token is looked up before the
unit is known.

**Schema changes** run at every start (`CREATE … IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`); they only add
tables, columns and policies. Whether this stays is open (`docs/decisions.md` DM-001).

Tests and the e2e harness use their own Postgres schema (`PGSCHEMA`); `PG_RESET=1` drops it at start (never on `public`).

## 6. HTTP API (`server/routes.mjs`)

| Method & path | Auth | Purpose |
|---|---|---|
| `GET /api/health` | — | Health check. |
| `POST /api/units` | — | Confirm an existing unit with its key → `shortCode`. A new unit id is refused with 403 `invite_required` (SPEC-M18 §4). |
| `POST /api/auth/token` | unit key + `{userId, pin}` | PBKDF2 PIN check on the server → HMAC token (365 days). Rate-limited per IP. 401 wrong PIN, 429 too many tries. |
| `POST /api/sync` | unit key + Bearer token | Push `{records}` and pull `{since, limit ≤ 500}` → `{accepted, rejected[{id, reason}], records, cursor, view, known, org}`. `org` is the unit's industry, modules and status; `view.seePrices` tells the phone whether prices were removed. A push answer's `known` holds the stored copy, in this login's view, of every pushed id the unit holds after the push (at most 500; absent on pulls; older phones ignore it). 426 `client_outdated` without the header `x-sync-protocol: 2` (apps before #24). A writing push needs, before it is admitted, a token of an active user of this unit (or a unit with no users yet). Without a token, a unit that has users only allows a pull of `user` records (login screen bootstrap). 503 `busy` when the unit's write lock was not free within 10 s or a statement ran past its limit; nothing of that push is stored and the phone retries (§7a). |
| `GET /api/units/me` | unit key | Unit name and shop code. |
| `PUT /api/photos/:id`, `GET /api/photos/:id` | unit key + Bearer token (once the unit has users) | Store / read a photo. 401 `needs_login` without a valid token for that unit. |
| `POST /api/worker-links`, `POST /api/worker-links/revoke` | owner or staff token | Create / revoke a worker-page link. |
| `GET /api/w/shop/:code` | public, rate-limited | Unit name and active worker names for the join screen. |
| `POST /api/w/claim` | public, rate-limited | Shop code + worker + 4-digit code → worker-page token. |
| `GET /api/w/:token` | public, rate-limited | That worker's records only (attendance, pieces, advances, payments, reversals, locks, settings), and `workerVersions`, the worker's own versions (#30, each month at its rate). 410 when revoked. Never returns the access code. |
| `POST /api/invites/lookup` | public, rate-limited | `{token}` or `{code}` → business name, owner, language, industry, expiry. 404 unknown, 410 used, cancelled or expired. |
| `POST /api/invites/claim` | public, rate-limited | `{token or code, unitKey}` → the invited unit now belongs to this phone's key (status `active`); the phone then writes the owner and settings. |
| `POST /api/admin/login` | `ADMIN_KEYS` name + key, rate-limited | Admin token (30 days). 403 when admin is disabled. |
| `GET /api/admin/units` | admin token | Every organisation with industry, modules, status and this month's entries and active days. |
| `GET /api/admin/units/:unitId` | admin token | The organisation, its latest invite and its usage (counts per module, entries per user per day, last activity). No business records. |
| `GET /api/admin/industries` | admin token | Industries and their default modules. |
| `POST /api/admin/orgs` | admin token | Create an organisation `{name, industry, modules?, lang, ownerName, ownerPhone}` → `{unitId, shortCode, invite: {token, code, expiresAt}}`. |
| `POST /api/admin/units/:unitId/invite` | admin token | `{action: resend | cancel}`; resend returns new secrets and the old invite stops working. 409 once the owner has joined. |
| `POST /api/admin/units/:unitId/org` | admin token | `{modules?, status?, reason}`; reason required; status only `active` or `paused` after the owner has joined. |
| `GET /api/admin/units/:unitId/events` | admin token | The founders' changes log for that organisation. |

Admin tokens are refused by every unit endpoint and can never write a unit's records. Every founder action is written to `platform_events`.

Any other `GET` serves the built app from `app/dist` (hashed assets cached for a year, `index.html` no-cache).

## 7. Rules enforced by the server

On every pushed record (`server/rules.mjs` + `handleSync`):

0. Organisation (SPEC-M18): a paused organisation can pull but every new record is refused (`org_paused`); a record of a module that is off, or a reversal of one, is refused (`module_off`). The data stays.

1. Shape: id 8–64 chars, known type, matching unit, payload object, valid `at` and `day`, no duplicate id in the batch. A record whose id is already stored is never stored twice and never changes it. It is answered `accepted` only when it is the same submission (`server/replay.mjs`, #24):
   - it is this unit's record (else `duplicate_id`), its payload is an object (else `invalid_payload`, checked before any field is read), and it is sent under its author's login (else `forged_author`);
   - the server keeps a SHA-256 digest of each record exactly as it was submitted, in canonical form (sorted keys, no device bookkeeping), in `records.submitted_digest`, written at insert and never sent to a client. A resend matches only when its digest is equal. So a resend that drops or changes a field its sender supplied, a price included, is refused (`duplicate_id`), while a lost-answer retry still matches after the owner hides or shows prices, or after its author logs in again. The server's own additions (stored prices kept on a hidden-price operator edit, the PIN hash kept on a user edit) are not part of the digest;
   - while this login may not see this type's prices, price fields are left out on both sides and the resend is compared with the stored record, so the answer is the same for a right or a wrong price, also when the original submission carried prices;
   - records stored before the digest existed (`submitted_digest` NULL; none is invented for them) must match the stored record exactly, except that a user record's PIN fields, which the server adds to every edit that lacks them and never sends out, are not required. Anything else ambiguous (for example an old hidden-price operator edit retried after prices are shown again) is refused; the phone then stores the server copy from `known` and keeps its own attempt as evidence (§7a).
2. Author: once the unit has users, a token is required and `by` must equal the token's user (`forged_author`). Before that, only `setting` and `user` are accepted (`bootstrap_only`).
3. Owner-only types: `setting`, `user`, `period_lock` (`forbidden_role`).
4. Staff reversals: only their own records whose day is the **server's IST date** when the reversal arrives; the reversal's own `day` is ignored (`forbidden_reversal`, SPEC-M16 §5).
5. Staff worker edits: pay type and rates must not change (`forbidden_rate_change`).
6. Locked months: attendance, pieces, advances, payments, stock moves and deliveries dated in a locked month are refused (`period_locked`). A **reversal** of such an entry is refused too, for everyone including the owner; only the lock's own reversal (unlock) is allowed, and within one push it reopens the month for the records after it (SPEC-M16 §2). A second undo of an entry that is already undone is not refused for the lock: it changes nothing (#49); every other check still applies.
7. Wage payment:
   - `gross + ot − deductions − advanceRecovered = net` and `net + rounding = paid`, all integers;
   - `net < 0` → `negative_net`; `|rounding| > 50` paise → `invalid_rounding`; `paid < 0` → `negative_paid` (SPEC-M16 §3);
   - one payment per worker and month (`duplicate_payment`).
8. Stock (SPEC-M16 §4): the server keeps each item's balance (stock in + finished in − out ± adjust − deliveries from that finished item, reversed records excluded, records earlier in the same push counted). A stock out, a negative adjustment or a finished-stock delivery that would go below zero is refused (`insufficient_stock`), unless the record is by the owner with `allowNegative: true` and a non-empty `overrideReason`.
9. Field checks: attendance status and OT steps, positive integer amounts and quantities, non-zero stock adjustments with a note, orders with qty and number.
10. PIN fields (SPEC-M11): a `user` record without `pinHash`/`pinSalt` is an edit and keeps the stored values; a new user without them, or with empty values, is refused (`invalid_user`).
11. Photos (SPEC-M16 §6): the first unit to store an id owns it and it is never overwritten. Another unit gets 409 `photo_id_taken`; the same unit with other bytes gets 409 `photo_exists`; the same bytes again → 200.
12. Catalogue (SPEC-M15, `server/catalogue.mjs`): the server keeps each carpet's counts and each order's reservations from the stored records, in push order. It refuses a carpet without a design, with a bad size (`invalid_size`), more than 4 photos (`too_many_photos`), a negative price (`invalid_price`), a missing or duplicate piece tag among active carpets (`tag_required`, `duplicate_tag`) or a changed mode after carpets were added (`invalid_carpet`); a piece added twice (`piece_added`); a reservation above stock or above what the order still needs (`insufficient_stock`, `exceeds_order`); a delivery above the order's reservation + stock or naming both a carpet and a legacy item (`invalid_delivery`); every delivery (plain, legacy item or carpet) for an unknown or fully undone order (`unknown_order`) or above the order's pending quantity (`exceeds_order`, Sprint 4A #35); an order version, or an order undo, that would leave the order below its active delivered quantity (`below_delivered`) or leave deliveries without an order (`order_has_deliveries`, #44). An undo inside a push brings back the previous order version (#47); an undo of an entry refused in the same push is refused (`unknown_target`, #48); a second undo of an undone entry changes nothing (#49); a sale or write-off without a note (`note_required`) or above stock; taking back added carpets that are gone. Catalogue movements in a locked month are refused like other entries.

13. History (Sprint 3, `server/history.mjs`, the same rule as `app/src/domain/history.ts`): a `worker` or `setting` record, or a reversal of one, that would change a locked month's pay values is refused (`period_locked`). A month's values are the version in force at its end (latest effective day on or before it, then entry time; before the first recorded version, the actual first recorded version: earliest effective day, then earliest entry); for a worker also whether they had joined by then and, when they joined inside the month, the joining day (an earlier joining date leaves the month as it was); for settings also the month's holidays. A new worker whose joining date is on or before the end of a locked month is refused too. A `wage_payment` by an operator for a month that ends before the unit's first recorded setting is refused (`owner_review`): its figures use that setting as a fallback and need the owner's review. An `item` record, or the reversal of an item version, that would change the unit of an item with any stock movement (also a reversed one) is refused (`unit_locked`). The state is read under the write lock and kept current within the push.

What a client receives:

- `user` records never carry `pinHash`/`pinSalt` (bootstrap pull, authenticated pull, push echo, admin).
- The worker page gets only that worker's records and never the access code.
- With "see prices" off, an operator token never receives `order.pricePaise` or `carpet.costPaise` / `pricePaise` (pull and push echo; checked on the raw response text in `server/test/catalogue.test.mjs`). An operator record carrying a price is refused (`forbidden_price`); an operator edit keeps the stored prices.

## 7a. Concurrent pushes and the pull cursor (#24)

**One writing push at a time per unit.** `handleSync` runs the whole request in one transaction (`withUnit`). When the push carries records, its first statement locks the unit's `units` row with `SELECT … FOR NO KEY UPDATE` (`lockUnitForWrite`, `server/db.mjs`). Only then does it read what the rules check: users and role, settings and operator permissions, the organisation's status and modules (from the locked row), locked months, payments, stock balances and catalogue counts. The lock ends with the transaction, on commit or rollback.

- A second writing push of the same unit waits for the first to commit, then reads state that includes it. Two payments for one worker and month, two issues that together overdraw stock, two reservations above stock, or an entry in a month being locked cannot both pass.
- Other units do not wait (one row per unit). A pull-only sync (`records: []`) takes no lock and is not blocked.
- A founder's change to the unit row (pause, modules) waits for an open push and takes effect after it. A push that waits for the row while a pause commits reads `paused` and writes nothing.
- `insertRecord` throws `write_lock_required` unless the transaction holds that unit's lock, so a future writer cannot skip it. It is the only writer of `records` (the seed script writes through the API). A unit without a row gets no lock and the push answers 401.
- Records in one push are still checked in order, each seeing the earlier ones; partial acceptance is unchanged.

**Pull cursor.** `records.seq` comes from a sequence with cache 1, so values are handed out in time order. A unit's writing transactions are ordered by the lock, each commits before the next one takes a seq, and a row lock is released only after the commit is visible. So, for records written by this version, the committed records of a unit form a prefix in `seq` order, and a pull (`seq > cursor`) does not pass a record that commits later. `server/test/concurrency.test.mjs` checks the cache size. This prevents new gaps; it does not repair a device that skipped a record before this version (that device gets it back only from a pull from 0, for example the forced resync of SPEC-M13). During a deploy, an old server process still running next to a new one takes no lock, so the guarantee holds once only new processes serve the unit.

**Same record twice at once.** Two tabs of the app on one PC share IndexedDB and each runs a sync loop. The second push of the same pending record waits for the lock, finds the stored record and is answered `accepted` (rule 1 in §7).

**Answers a phone can get.** 503 `busy` means nothing of that push was stored: the lock or a statement limit was reached and the transaction was rolled back. A lost answer, a dropped connection or a 500 is uncertain: the push may or may not have committed. In both cases the phone keeps the entries pending and sends the same records again; rule 1 makes a resend of a stored record a no-op that is answered `accepted`. Records are not sent twice by design: this is retry safety per record id, not an end-to-end exactly-once promise.

**Who may write, and with which client.** A writing push is admitted to the writer count, and may wait for the unit's lock, only after its token is checked for this unit and its user is still active (a unit with no users yet, bootstrap, needs no token). The same checks run again under the lock, which is the authority (`writerProblem`, `syncUnit`). A sync request without `x-sync-protocol: 2` (an app before #24) gets 426 `client_outdated` before anything is read or written.

**The device side** (`app/src/sync/client.ts`, `app/src/sync/state.ts`, `app/src/db/repo.ts`, `app/src/db/redact.ts`).
- *One login per browser profile.* The active identity (unit, user, role, generation) is one record in IndexedDB `meta` `bunkar.identity`; localStorage keeps a copy. Each tab remembers in its sessionStorage which generation it runs as. Login, logout and a change of unit raise the generation in one transaction, so another tab of the profile gets no session and shows the login screen ("someone else logged in or out in another tab"); it is never promoted to the other login. A write (`addRecord`) checks, in the same transaction as the write, that the tab's generation is the active one. Owner and operator at the same time need two browser profiles.
- *State per unit.* `meta` `sync.unit|<unitId>` (v 2) holds `cursor` (only moves forward), `view`, `epoch` (raised at every view change), `complete` (history proven complete) and `scan` (a pull from 0 at position `next`, reason `verify` or `prices`). Only a scan that reaches the end of the stream sets `complete`; a cursor alone never does, because an older version could have skipped or deleted records. Storage from before #24 is moved by the Dexie version 2 upgrade (one version-change transaction, the same tables and indexes, so an older build can still open it) and starts with `complete: false`.
- *Answers are applied conditionally.* Every answer is applied in one IndexedDB transaction, and only while the active unit, the identity generation, the token user and the epoch are the ones the request was made under. "Accepted" or "refused" only change an entry still pending and unchanged since it was sent.
- *The server's copy wins.* Copies in `known` and in the page replace this device's copy, in the unit's view. A refused or different attempt is kept as evidence (`sync.evidence|<unit>|<record>|<random>`, append-only, shown to its author and the owner).
- *Permission changes never delete.* A view that hides more strips the protected fields in place, in one transaction, from stored copies, refused entries and evidence; the cursor stays and nothing is fetched again. It runs at the server's answer and already at a staff login on this device when the local setting hides prices (offline too). A view that shows more schedules a `prices` scan from 0 that replaces copies; the scan's position is stored with each page, so a restart continues.
- *Held entries (R3-01).* Unsent entries are never changed. An entry of the token user that carries a protected field the current permissions hide, or any entry while the operator may not add entries, is held: it stays pending and whole, is not sent, and is marked `held` (`forbidden_price` or `forbidden_permission`). A refusal with one of these reasons does the same. When the permission returns (a new setting or view) it is sent in the same cycle. The badge and a banner show the held count.
- *Paused organisation (#26).* A refusal `org_paused` (decided only for ids the server does not hold; the answer's `org` comes from the same locked row) marks the entry `held: 'org_paused'` under `org:<status>`; it stays pending and whole. While `bunkar.org` says `paused`, no login's entries are sent. When an answer reports another status the entry is sent; the server stores it once. Entries an older app marked refused `org_paused` become held again (`holdRefusalsTx`, once each, `reconcileCheckedAt`) only when `intactRefusal` holds: the type has no field this app removes from refused copies (PIN fields, protected prices), or at least one of them is still there (they were always removed together). Reversed entries and entries entered again later (same type and content, later, same day for day entries) stay refused. Nothing is filled in. `module_off` stays a refusal.
- *Refusals and what the badge says (#27).* `db/queue.ts` reads, for the login, this device's queue: own unsent entries plus the unit's pending photos, held, paused, other logins' unsent entries by name, and refused entries (and entries whose photo was refused with 409/413/415), the latter only for their author and the owner. `useRecords`/`allRecords` also leave other logins' refused entries out for operators (`hideOthersRefused`). `sync/status.ts` `syncStatus()` turns this and the sync state into the badge: "synced" only when a cycle of the active unit finished in this tab (`syncedUnit`) and nothing waits or is refused. A cycle with a pull page or photo upload that got no usable answer ends with `error: 'sync_incomplete'`; only a finished cycle writes `sync.last|<unit>`. "Seen" (`sync.seen|<unit>|<user>`, keyed by record, reason and photos) quiets the banner; the badge keeps the count. All counts are of this device.
- *Recovery and write limits (R3-03).* The recovery state (`incomplete`: history not proven; `prices`: prices being refreshed) is read before any network check and shown also offline. `addRecord` refuses (`WriteBlockedError`) in the same transaction as the write: while `incomplete`, wage payments, month locks, every reversal, stock out and adjustments, deliveries, reservations, sales and write-offs, and edits of existing masters; while `prices`, edits of existing orders and catalogue carpets. Attendance, piece counts, advances, stock in, new masters and notes stay allowed. The Excel export waits too.
- *Read boundary (R3-02).* `useRecords` and `allRecords` return records stripped of protected fields for an operator who may not see prices (unknown view counts as hidden), whatever is on the device: stored copies, held entries, other logins' unsent entries. Screen checks stay as a second layer.
- *Switching login or unit.* A login other than the owner waits while another login's unsent entries with protected fields are on the device (`login.otherUnsent`); joining or claiming another unit waits while any unsent entries with protected fields are on the device (`join.blocked`, checked before the invite is used). Logout deletes nothing.
- *One registry.* `shared/protected-fields.json` is read by the server (`server/protected-fields.mjs`: redaction, replay comparison, `forbidden_price`) and by the app (`app/src/sync/protected.ts`). Tests compare both with the file and loop over it.
- *Older refusals.* A refused entry (`duplicate_id`, `forged_author`) whose server copy never arrived is searched for with a pull from 0 that leaves the cursor alone. Business refusals never turn into records.
- *Another unit.* Pending counts, pushes, answers and the log are scoped to the active unit; another unit's entries stay apart and unsent until that unit is joined again.

**Limits** (set with `set_config(…, true)`, so they end with the transaction and are never left on a pooled connection; `WRITE_LIMITS` in `server/db.mjs`):

| Limit | Value | Effect |
|---|---|---|
| `lock_timeout` | 10 s | Longest wait for any one lock in the push, first the unit's row. Then 503 `busy`, rollback, the phone retries. |
| `statement_timeout` | 30 s | Longest single statement of the push. Then 503 `busy`, rollback. |
| `idle_in_transaction_session_timeout` | 30 s | Longest gap between two statements while the server sends nothing. The database then ends the session, which ends the lock; the request fails (500, uncertain to the phone). |

There is no deadline for a whole push. PostgreSQL 16 has no limit on a transaction's total time (`transaction_timeout` is PostgreSQL 17), and these limits bound each wait, each statement and each idle gap, not their sum. A push holds its unit's lock for as long as its own statements take, which grows with the number of records in it. A request whose Node process stops, or whose connection goes quiet, loses the lock within 30 s. Measured on PostgreSQL 16.15: a transaction of eight 0.3 s statements with 0.3 s gaps committed after 4.8 s with every limit set to 0.5 s. If `ROLLBACK` itself fails, the connection is closed instead of returned to the pool.

**Writer cap.** A push waiting for its unit keeps one of the server's 8 pooled connections. So each server process lets at most 2 writing pushes per unit hold or wait for the lock (`MAX_WRITERS_PER_UNIT` in `server/routes.mjs`, enough for a phone and a PC, or two tabs). The count is taken after the unit key is checked and the body is read, before the user's token is checked; pull-only syncs are not counted. A third answers 503 `busy` at once without taking a connection, and the phone retries. This only sheds load: correctness comes from the database lock. Each server process keeps its own count, so with several processes a unit can have 2 per process. Measured with 8 pushes of one unit waiting: without the cap, all 8 connections were taken and another unit's push waited 1.8 s (the test lock limit was 2 s). With the cap, 6 connections stayed free and the other unit's push took 52 ms.

## 8. Login and PIN handling

- **One login per browser profile (#24).** A login makes its user the active identity of the profile; other tabs lock to the login screen. A login other than the owner waits while another login's unsent entries with protected fields are on the device. Logout keeps every entry.
- PINs are hashed with PBKDF2-SHA256, 100 000 iterations, random 16-byte salt (`app/src/lib/pin.ts`; same parameters in `server/token.mjs`).
- **Online:** the server checks the PIN. 200 → token + session; the phone stores its own verifier for that user (`meta bunkar.pin.<userId>`, fresh salt). 401 → wrong PIN; 429 → "too many tries".
- **Offline or no answer:** the PIN is checked against this phone's verifier. A phone that never logged that user in online cannot log them in offline ("first login on this phone needs internet"). The phone that created the unit stores the owner's verifier at setup.
- Five wrong PINs lock that user on that phone for 1 min, then 5, 15, 60 min.
- After the server accepts a `user` record, the phone removes the PIN fields from its copy; a one-time start-up scrub (`scrub.pin.v1`) removes any that older builds pulled.
- Tokens: HMAC-SHA256 over `{unitId, userId, exp}` with `BUNKAR_SECRET` (or a generated secret in `meta`). The unit key travels in `x-unit-id` / `x-unit-key` headers and is stored as a scrypt hash.

## 9. Sync client (`app/src/sync/client.ts`)

1. Register the unit once (`POST /api/units`).
2. Push pending records in batches of 200. With a token, only the token holder's records are pushed; on a shared phone other users' records wait for their author.
3. Apply `accepted` (→ synced) and `rejected` (→ rejected with reason; shown in the log).
4. Pull every page since the unit's cursor until a short page, each applied under the context it was asked in (§7a). A changed view rebuilds first.
4a. Run the unit's scan from 0 if one is due (history check or price refresh, §7a), then search once for the server copy of refused entries whose id the server may hold.
5. Upload pending photos last, with the token.
6. Errors back off from 2 s to 5 min; a 401 drops the token and the header badge asks for login. A 503 `busy` (§7a) is one of these errors: nothing was stored and the entries stay pending. A pull page or photo upload without a usable answer leaves the cycle unfinished (`sync_incomplete`, #27): the badge shows "सिंक रुका" with the last finished time.
7. Logout (#27, `app/LogoutGuard.tsx`): one bounded sync, then a warning when this login still has unsent entries; they stay on the device. A failed local save raises `LocalSaveError` and shows "not saved on this device" (#28).

## 10. Calculations (`app/src/domain/`)

- **Monthly pay:** per day = round(salary ÷ W); gross = salary − absent × per day − half × round(per day ÷ 2). W = working days per month (default 26); holidays do not change W.
- **Daily pay:** present × rate + half × round(rate ÷ 2). **Piece pay:** Σ count × rate at entry time.
- **OT:** round(hours × OT rate). **Net:** gross + OT − deductions − advance recovered. Recovery defaults to the smaller of outstanding advances and what is left; paid = net rounded to ₹1 (half-up).
- **Unmarked days:** past working days (not Sunday, not a holiday) with no mark.
- **Stock:** balance = Σ stock in + Σ finished in − Σ stock out ± adjustments − deliveries taken from that finished item; month ledger opening / in / out / adjust / closing.
- **Orders:** pending = qty − delivered; delivered status when pending reaches 0; overdue = open and past due; due soon = within 7 days.
- **Month orders sheet:** orders received by the month end, minus those fully delivered before the month started; delivered and pending counted up to the month end; quantity, price and due date are the order's version as of the month end. The month summary (open, overdue, amount pending) is computed from these rows.
- **History (`domain/history.ts`, #30–#33):** `workerForMonth`, `settingsForMonth` and `orderForMonth` return the latest record with the dated fields (pay fields; working days, off-day policy, overtime; quantity, price, due date) in force at the month end. `workersForMonth` and `itemsForMonth` decide who and what a month shows (deactivated ones with history stay). `settingsFallbackFrom` marks a month before the unit's first recorded setting (warning on screens and in the export; owner-only payment). `payrollChangeMonths` and `unitLocked` are the guards; `addRecord` applies them in its write transaction (`HistoryLockedError`).

## 11. Front-end structure

```
app/src/
  app/         router, session (login, lockout, verifier), layout, guards, setup/login pages
  components/  UI kit (Button, Card, Field, Input, Sheet, ResponsiveTable, SideNav, BottomNav, …)
  db/          Dexie schema, addRecord/reverse, live hooks, photo compression
  domain/      pure projections + tests (attendance, wage, advances, stock, orders, dashboard, money, dates)
  features/    one folder per area (home, attendance, workers, wages, stock, orders, month, log, settings)
  i18n/        hi (default, in the main bundle), hin and en (lazy), per-feature dictionaries merged at load
  sync/        sync client
  worker/      public worker page
  admin/       founders' console
  industries/  industry packs (carpet, bags): job titles, item units, size unit, materials, words, art; industry choice for setup and login
  landing/     public front page (lazy-loaded)
```

Stack: React 19, React Router 7, Vite 8, TypeScript, Tailwind v4 with a hand-written UI kit, Dexie 4,
vite-plugin-pwa (auto-update; the page reloads when a new build takes over, hourly update check), exceljs
(lazy chunk, not precached), lucide icons, Mukta (body) and Eczar (headings) fonts.

Layouts (SPEC-M12, desktop-first). `useIsDesktop()` (≥ 1024 px) picks one markup or the other; nothing is
built twice and hidden with CSS.

| | Desktop ≥ 1024 px | Phone / tablet < 1024 px |
|---|---|---|
| Shell | Side menu 256 px (collapses to a 76 px icon rail, remembered in `localStorage bunkar.nav.collapsed`) with "नई एंट्री" quick-entry menu, links, user + logout; top bar with today's date, sync badge, language; content up to 88rem | Header with unit name, bottom bar, "More" page |
| Attendance | Roll-call table; keys P/H/A or 1/2/3 mark and move down, + / − change OT, ↑ / ↓ move; previous/next day, "आज", "सिर्फ़ बाकी" filter | Cards with P / H / A toggles |
| Entry log | Table (when, type, what, by, undo), filters by type and user | Cards, same filters |
| Home | Tiles + "देने वाले ऑर्डर" and "कम स्टॉक" panels + quick actions | Tiles + quick actions |
| Advance / stock forms | Form + context panel (balance, last 5 entries) | Form only |

Colours are CSS variables in `index.css` (light and dark). Text on filled surfaces uses `--color-on-fill`
(white in light, dark ink in dark); `src/theme.contrast.test.ts` checks every text/background pair is ≥ 4.5:1
in both themes.

## 12. Running, testing, deploying

| Task | Command |
|---|---|
| Database | `docker compose up -d db` (Postgres 16 on :5432, user/password `bunkar`) |
| API | `cd server && npm ci && npm start` (:8791; serves `app/dist` if built) |
| App (dev) | `cd app && npm ci && npm run dev` (:5174, proxies `/api` to :8791) |
| Demo data | `cd server && SEED_ADMIN="name:key" node seed-demo.mjs [--industry bags]` (key from `ADMIN_KEYS`; prints unit code, key, PIN 1234) |
| Unit tests | `cd app && npm run typecheck && npx vitest run` |
| Server tests | `cd server && npm test` (throwaway schema per file) |
| E2E | `cd app && npx playwright test` (starts API :8795 on schema `e2e` + Vite :5174). Specs 01–15 and 33 run in both projects (`mobile` 390×844, `desktop` 1440×900); 20, 22 and 23 are desktop only; 21, 24 and 25 run in `mobile` only (`playwright.config.ts`) |
| Screenshots | `cd app && SHOTS_DIR=../../docs/screenshots/m12/after npx playwright test -c scripts/shots.config.ts` (seeded demo, API :8797 + Vite :5176; options `SHOTS_WIDTHS`, `SHOTS_ROUTES`, `SHOTS_THEME=dark`, `SHOTS_COLLAPSED=1`) |
| Deploy | `render.yaml`: one Node web service on branch `main` (builds the app, runs the server); the database is on Neon. Live at https://1erp.solutions. Env: `DATABASE_URL`, `ADMIN_KEYS` (without it no organisation can be created), `BUNKAR_SECRET`, `TRUST_PROXY=1`, `NODE_VERSION=24`. Steps: `docs/deploy.md`. |

## 13. Known limits

- Rule checks re-read all records of a type per sync request (`reversedTargetIds`, `lockedMonths`, `paidPairs`). Fine for one shop; needs indexes or cached state before many busy units share a server.
- Writing pushes of one unit run one at a time (§7a). Up to 2 per unit and server process may hold or wait for the lock. Each holds a pooled connection (pool of 8), so 4 busy units at once can still fill the pool. A third writing push of one unit at the same moment (for example a phone and two PC tabs) gets 503 `busy` and retries.
- The 503 `busy` answer has no `Retry-After` header; the phone's own backoff (2 s to 5 min) decides when to try again.
- A device that skipped records before #24 (cursor gap) or kept a different copy marked synced by an older client gets the server's copy only when that record is pulled again; the search in §7a covers refused entries only. A pull from 0 (forced resync, or joining again) repairs both.
- Evidence of refused attempts is kept on the device only, never sent to the server, and only stripped (never deleted) on a permission change. After logout it stays on the device; the log shows it again only to its author or the owner of that unit.
- Edit forms seed per field (round 4, `lib/useSeededFields.ts`): an untouched field follows the stored record, a typed field is kept, and each record gets its own form instance (`key={id}`). A field a user typed in does not follow a newer copy from another device; saving writes the typed value as the next version.
- 426 from the server (round 4): `sync.outdated` in `meta` drives the "Update needed" badge and the notice (`components/ui/UpdateBanner.tsx`) until a sync succeeds. Pending entries are untouched; syncing continues with backoff and never reloads the page. No code path reloads the page by itself (round 5): `registerSW` gets `onNeedReload`, which replaces the plugin's own `window.location.reload()` for every takeover (own update, controllerchange, another tab's update) and only shows the notice. Update always asks; "Yes, reload" calls `registration.update()`, waits up to 15 s for the new service worker to become active, then reloads once; Cancel changes nothing. A page that keeps running after a takeover still loads its own hashed chunks (immutable HTTP cache, or the server while the file is deployed; checked in e2e 32). Apps released before this change cannot show the notice (see docs/deploy.md).
- A tab still running an app before #24 next to a new one: its database connection is closed by the version 2 upgrade, and when it reopens its sync gets 426, so it applies nothing; its own new entries stay pending until it reloads the new app (checked with the baseline build in `e2e/30-desktop-compat.spec.ts`).
- Records of a unit the device no longer belongs to stay in IndexedDB until a clean-up is built; they are never shown, counted or sent with another unit's key.
- No browser lock coordinates tabs (Web Locks deferred): correctness relies on IndexedDB transactions and conditional answers, so two tabs may still send the same request twice, which the server answers as a replay.
- Shared browser profile: IndexedDB is not confidential between people who use the same profile. Unsent entries keep their protected fields in plaintext (another login's, and an operator's own held ones) until they are sent; anyone with the browser's developer tools can read them. Data seen before a permission was taken away cannot be taken back.
- A deactivated user's pending entries stay on that device (writes are refused); pulls and photos of a deactivated token are not yet refused (audit C07).
- Two server processes starting at the same moment on the same schema can deadlock in the start-up migration (seen in a test; DM-001). Start them one after another.
- Photos live in Postgres `bytea`; move to object storage if the database grows past the plan limit.
- Sync status and refusal counts (#27) describe this device only. Another device's refusals and unsent entries are visible only on that device; the server keeps no record of refusals.
- An entry an older app marked refused `org_paused` that lacks a field the device may have removed (for example an order with no price) stays refused (#26); it must be entered again by hand. The browser's storage is still best-effort (`navigator.storage.persist()` deferred, #28).
- The server trusts the device for business-day dates inside unlocked months (back-dating is a feature).
- A monthly worker who joins or leaves mid-month is shown the full month's salary, also in the month they are deactivated; the owner overrides the line with a reason (#37, Sprint 9). There is no leaving date.
- Sprint 4: advances given after a month are suggested for recovery when it is paid late (#36); stock checks use today's total, so a back-dated issue or an undone purchase can make an earlier date negative (#34).
- History checks (#30, #33) re-read the unit's worker, setting, item and movement records on each push that carries one of those types or a reversal (the same pattern as other rule checks).
- Old commits of the previous architecture may still be reachable on GitHub by SHA until GitHub garbage-collects them.
