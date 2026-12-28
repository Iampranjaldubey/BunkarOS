# Decisions

Product and data-model decisions for Bunkar / CarpetOps. The product brief (`.kiro/steering/product.md`) asks for every difference between the brief and the code to be recorded here.

Status values:
- **Decided by owner**: binding; implement as written.
- **Needs confirmation**: what the code does today, or a detail the agent had to assume. The owner has not confirmed it.

Terms:
- **Owner:** the person who owns the unit.
- **Operator:** someone the owner lets enter data, often the munshi. In the code this is the `staff` role.
- **Setting:** a per-unit rule stored in the unit's `setting` record. Only the owner can change it, and every change is a new version in the history.

## P-000 Product direction

- **Status:** decided by owner (2026-11-01).
- **Decision:**
  - The product is a digital register for carpet units. It records attendance, workers, wages, orders and inventory, including a catalogue of finished carpets (D-006).
  - The owner sees and edits everything.
  - The unit decides who operates it: the owner alone, or an operator whose permissions the owner sets (D-005).
  - Calculations are suggestions. The owner can override a calculated figure with a reason, and the override is written to the history (D-004).
  - Rules are per-business settings with sensible defaults, not hard-coded decisions (D-001, D-002, D-003, D-005).
- **How to apply it:** when a partner's practice differs from a default, add or extend a setting. Do not change the rule for every unit, and do not change a default without asking.
- **Not yet:** custom fields; WhatsApp cards for catalogue carpets.
- **Details assumed (needs confirmation):**
  - No separate "who operates this unit" switch. A unit with no operator login is operated by the owner. A unit may have more than one operator, as today; the operator toggles apply to all of them together (decided 2026-11-02, D-005).
  - "Calculations are suggestions" applies to wage figures for now (D-004). Stock balances and order counts are sums of entries; they are corrected with entries (adjustment, reversal), not overridden.

## P-001 More industries on one platform

- **Status:** direction decided by owner (2026-11-06, multiple-choice answers). Design is a draft: `docs/platform-exploration.md`. Spec SPEC-M18 is not written yet.
- **Decision:**
  - The platform grows from carpet to more industries, under one brand. The name changes later.
  - Only the founders create organisations.
  - Second industry: bag making, with a partner who has no personal ties to the team.
  - Bags start with all six modules on; the partner's feature list decides what turns off.
  - Founders' admin, for now: create an organisation, set its industry and modules, send the owner's invite. No access to the organisation's data.
  - Part of the Sitare goal, now.
- **Answers to `docs/platform-exploration.md` §9 (owner 2026-11-06):** database-level isolation now; paused = can log in and read, can't add entries; invite-only creation, existing units keep working; founders' console in English; bags signature = running-stitch line plus a drawn bag; build the platform base now (SPEC-M18).
- **Founders' data view (owner 2026-11-06):** usage only. The business data views of SPEC-M09 are removed.
- **Open:** bag pay models; the partner's feature list.
- **Brief:** `.kiro/steering/product.md` updated for the platform, the 1ERP name and invite-only setup (2026-12-17, #21).

## Unit settings

### D-001 Overtime enabled
- **Status:** decided by owner (2026-11-01).
- **Setting:** `overtimeEnabled`, owner-only, default **off**.
- **When off:**
  - Overtime is hidden on every screen: worker form, attendance, wage sheet, pay page, slip, month report, Excel export and the worker's own page.
  - New workers get an overtime rate of ₹0.
- **Always:** the overtime code stays.
- **Details assumed (needs confirmation):**
  - While it is off, overtime hours already recorded stay in the data but are not added to new payments. Turning it on shows and pays them again. Payments already made keep the overtime they stored.
  - When it is on, the default rate stays as today: monthly salary ÷ W ÷ 8, daily rate ÷ 8, piece-rate ₹0.
  - Units created before the setting existed start with it off.

### D-002 Off-day policy
- **Status:** decided by owner (2026-11-01). The default is a **provisional business rule**: confirm it with design partners before they rely on it.
- **Setting:** `offDayPolicy`, owner-only. Choices:
  - `none`: no paid off days.
  - `sundays`: Sundays are paid off days.
  - `sundays_and_holidays` (**default**): Sundays and the holidays on the unit's list are paid off days.
- **Rule for the chosen days:**
  - A daily-rate worker gets one paid day for each of these days that falls on or after their joining date, unless they were explicitly marked Absent that day.
  - Piece-rate workers get nothing for off days.
  - Monthly workers are unaffected.
  - Mid-month joiners count from their joining date. Absences on the days around an off day do not remove it; only an Absent mark on the off day itself does.
- **Details assumed (needs confirmation):**
  - A Present or Half mark on a paid off day is counted once, not twice. (The brief's interim workaround tells partners to mark daily workers Present on Sundays; those marks will not double the pay.)
  - An Absent mark by anyone who may mark attendance (owner or operator) removes the paid day.
  - A holiday on a Sunday counts once.
  - All off days of the month count, including ones after today, so the current month's expected pay already includes the Sundays still to come.
  - The policy only affects pay. The attendance screen and the "unmarked days" count keep treating Sundays and listed holidays as days off whatever the policy is.
  - Changing the policy changes the suggested pay for months not yet paid. Paid months keep what was stored.
- **Related, as built (needs confirmation):**
  - An Absent mark on a Sunday or holiday reduces a **monthly** worker's pay by one day.
  - A monthly worker who joins mid-month gets the full month's salary less marked absences (no proration by joining date).
  - Worked numbers: `docs/wage-examples.md` Example B.

### D-003 Wage slip sections
- **Status:** decided by owner (2026-11-01).
- **Setting:** `slipSections`, owner-only. The printed slip is a real A4 page, built from a fixed list of sections the owner switches on or off. The default is the earlier D-003 slip: business name, worker name, month, gross (including for monthly workers), advance recovered, deductions, net pay and a signature line. The detailed breakdown stays on the pay screen and the worker's own page.

| Section | Default |
|---|---|
| Business name | on |
| Worker name | on |
| Month | on |
| Gross (gross pay + overtime) | on |
| Advance recovered | on |
| Deductions (each with its label) | on |
| Net pay | on |
| Signature line | on |
| Attendance summary (present, half, absent days) | off |
| Paid off days (daily-rate workers) | off |
| Pieces (count × rate) | off |
| Overtime (hours × rate) | off; can only be switched on while overtime is enabled |
| Rate (salary, daily rate or piece rate) | off |
| Rounding | not a switch: printed automatically above net pay whenever it is not zero (built 2026-11-02) |
| Owner changes (overridden lines with their reason, D-004) | off |
| Advance balance after this payment | off |
| Payment date and mode (cash or UPI) | off |

- **Details assumed (needs confirmation):**
  - Business name, worker name, month and net pay cannot be switched off; a slip without them is not a slip.
  - The slip is built from the stored payment record, not from today's rates or attendance (see DM-003).
  - Net pay is the amount handed over: net rounded to ₹1. Because the Rounding row is printed whenever rounding is not zero, the printed rows always add up to net pay.
  - "₹0" is printed when there are no deductions.
  - The WhatsApp slip text uses the same sections and rows as the printed slip (no signature line) and ends with a link to the worker's own page, so the worker gets the same content both ways and can open the full breakdown.

### D-004 Owner override on wage lines
- **Status:** decided by owner (2026-11-01; timing decided 2026-11-02).
- **Decision:**
  - On the pay screen, the owner can change the amount of any calculated wage line. A reason is required.
  - The change is written to the history: computed amount, new amount, reason, who and when.
  - **Overrides are only possible before the payment is confirmed.**
- **Changing a paid month** (decided 2026-11-02). The owner does these steps in order. Each is written to the history with a reason:
  1. Unlock the month, if it is locked.
  2. Reverse the payment. The reversed payment stays in the history.
  3. Pay again. Overrides are allowed again on this new payment.
  4. Lock the month again.
- **Details assumed (needs confirmation):**
  - **Lines that can be overridden:** base salary, absence deduction, half-day deduction, days × rate, paid off days, pieces, overtime, advance recovered and rounding.
  - **What is stored:** the `wage_payment` record gets `overrides: [{line, computedPaise, finalPaise, reason}]`. Its totals are the final amounts, and the snapshot keeps the computed inputs.
  - **Who:** only the owner can override. The server refuses a payment with overrides from anyone else (`forbidden_override`) and refuses an empty reason.
  - **Reasons at each step:**
    - the unlock's reason goes on the reversal of the lock (today it is always the fixed text "unlock");
    - the payment reversal already needs a reason;
    - the new payment carries `correctionReason`, required when that worker already has a reversed payment for the month;
    - the re-lock carries `reason`, required when the month was locked before;
    - a first lock needs no reason.
    - The server refuses each of these without a reason (`reason_required`).
  - The server refuses to reverse a payment while its month is locked (`period_locked`), so step 1 cannot be skipped. This also closes audit §16 P1 for payments.
  - Operators can still lower the advance recovery up to the cap without a reason, as today. That is a choice on the pay screen, not an override.
  - An override can never make net pay negative (client and server).
  - The entry log shows each override and each correction step. The worker's own page marks overridden lines as "changed by owner" and shows only the payment that is not reversed.
  - Overrides apply to that one payment. They never change the worker's rates.

### D-005 Operator permissions
- **Status:** decided by owner (2026-11-01; staging, server-side hiding and resync decided 2026-11-02).
- **Decision:**
  - Owner-only toggles. The defaults match what staff can do today.
  - **The toggles apply to all operators of a unit together** (decided 2026-11-02).
  - **Hidden values are removed by the server** from everything it sends to an operator. A screen-only hide is not allowed (decided 2026-11-02).
  - **Stage 1 (now):** "See prices", covering order prices and catalogue cost and selling price.
  - **"See wages" is not shown** until server-side wage redaction exists. Until then, operators see wages as today. It is a later task.
  - **A change to a toggle that hides data forces every operator device to resync.** Data already on a device stays there otherwise (decided 2026-11-02).

| Toggle | Default | Stage | Today's behaviour it keeps |
|---|---|---|---|
| Add entries | on | 1 | Operators add attendance, advances, payments, stock, orders, workers, items and catalogue entries |
| Edit past entries | off | 1 | Operators can only undo their own entries from the same day |
| See prices | on | 1 | Operators see order prices and catalogue prices |
| Export | off | 1 | Only the owner exports |
| See wages | on | later; no toggle until the server removes wage data | Operators open the wage sheet, pay page and month report |

- **Always owner-only (no toggle):** settings, logins, pay rates, locking and unlocking months, and wage overrides (D-004).
- **How hiding works (stage 1, See prices off):**
  - For an operator's token, the server leaves out `order.pricePaise` and the catalogue's `costPaise` and `pricePaise` from every record it sends: pulls and the records echoed after a push. This is the same mechanism as for PIN hashes (SPEC-M11).
  - An operator's edit of an order or carpet that has no price gets the stored price copied by the server.
  - An operator record that carries a price while the toggle is off is refused (`forbidden_price`).
  - Figures derived from prices are not shown to the operator: the order's amount pending on the order, home and month screens, and the amount column of the Excel Orders sheet.
- **How the resync works:**
  - Every sync response says which view the server applied for this token, for example `view: { seePrices: false }`.
  - The device remembers the view it last synced under. When the view changes, the device deletes every local record that is not pending, resets the pull position to the start and pulls everything again before showing data.
  - Pending entries on the device are kept and pushed.
  - This happens when prices are hidden (they disappear) and when they are shown again (they come back).
- **Known limit, stated plainly:** data that already reached a phone cannot be taken back from a phone that never syncs again or from a modified app. The resync removes it from a normal phone at its next sync.
- **Details assumed (needs confirmation):**
  - **Stock-in purchase rates** are not covered by "See prices" in stage 1. They stay visible to operators. Should the toggle also hide them?
  - **Add entries off:** the operator can look but not enter anything, and the server refuses their writes (`forbidden_permission`). This could also be the read-only faculty viewer (brief P1-9).
  - **Edit past entries on:** the operator may correct entries by anyone, from any earlier day in an unlocked month, with a reason. With it off, the same-day check uses the server's IST date, not the date on the undo (fixes audit §16 P2).
  - **Export:** a screen-only control. It does not hide data, because the export uses only what the device holds, which already has prices removed when "See prices" is off.
  - **Home money tiles** (wages due, advances) stay owner-only, as today.
  - **Later, "See wages" off:** the server removes payment amounts, advance amounts, worker pay fields and piece rates in the same way; operator edits keep the stored values; wage and advance screens are hidden from the operator; attendance and piece counts stay; changing it forces the same resync.

## New module

### D-006 Finished carpet catalogue
- **Status:** decided by owner (2026-11-01; ways out of the catalogue decided 2026-11-02). Built 2026-11-02 (SPEC-M15).
- **Decision:** a catalogue of finished carpets.
  - **Each carpet:**
    - up to 4 photos, compressed
    - design name or code
    - size: length, width and unit
    - a quantity, or a unique piece tag
    - material notes
    - optional cost and selling price
    - status
    - notes
  - **Screens:** a photo grid with search and filters.
  - **Prices:** the owner can hide them from operators. This is the "See prices" toggle (D-005), removed by the server.
  - **Not yet:** custom fields; WhatsApp cards.
- **Ways a carpet leaves the catalogue** (decided 2026-11-02). Each has a date:
  1. **Delivered** against an order, after being reserved for it or straight from stock.
  2. **Sold directly**: no order needed; a note is required.
  3. **Written off**: for example damaged or lost; no order needed; a note is required.
- **Status values:** in stock, reserved, delivered, sold, written off.
- **Details assumed (needs confirmation):**
  - **Size units:** feet, metres or centimetres. Lengths are stored in whole thousandths of the unit, like other quantities.
  - **Two kinds of entry:**
    - A **unique piece** has a tag, unique within the unit, and a quantity of 1.
    - A **quantity entry** (several carpets of one design and size) shows counts per status.
  - **Status comes from entries, not from an editable field:** carpets added, reserved for an order, a reservation released (reversal with a reason), delivered, sold, written off.
  - **Delivery:** uses the existing order `delivery` record with a link to the carpet, so the order's delivered quantity and status update as today.
  - **Sold directly and written off** are one record type, `carpet_out` {carpetId, qty, kind `sold` | `written_off`, note}. Its `day` is the date: it can be back-dated, and locked months refuse it.
    - It takes carpets **from stock only**. A reserved carpet must be released first.
    - No sale price or buyer is recorded (order money tracking is out of scope).
    - An optional photo is allowed.
    - A mistake is undone by a reversal with a reason, which puts the carpets back in stock.
  - **Who:** operators with "Add entries" can create carpets, reserve, deliver, sell directly and write off, as they can adjust stock today. Editing a carpet's details follows the same rule as items. Price fields need "See prices".
  - **Limits, checked in the app and on the server:**
    - a delivery cannot exceed what is reserved for the order plus what is in stock, or the order's pending quantity;
    - a reservation cannot exceed what is in stock, or what the order still needs;
    - sold and written off cannot exceed what is in stock.
  - **Default view:** the grid hides delivered, sold and written-off carpets until the status filter asks for them.
  - **Photos:**
    - Same compression as other photos: JPEG, longest edge ≤ 1280 px, ≤ 300 KB.
    - Stored in Postgres and visible only with a login.
    - The first photo is the cover in the grid.
    - Four photos per carpet can grow the database quickly; watch its size (brief §12).
  - **Old finished-carpet items:** see DM-004.
  - **Added while building (2026-11-02, needs confirmation):**
    - A piece tag is unique among the unit's **active** carpets, ignoring upper/lower case and spaces ("BH-0042" = "bh-0042"). An inactive carpet frees its tag.
    - A carpet's counting mode (piece or quantity) cannot change once carpets were added.
    - More carpets can be added to a quantity entry later ("और कालीन जोड़ें"); a piece is added once, when it is created.
    - Taking back an "added" entry is refused when those carpets are no longer in stock (sold, delivered, reserved or written off first).
    - The grid also filters by a selling-price range; it is shown only to users who see prices.
    - Photos taken on one phone are fetched from the server by the other phones of the unit when online and kept for offline viewing.

## Look and feel

### D-007 Visual redesign "Loom and register"
- **Status:** decided by owner (2026-11-05, multiple-choice answers). Spec: SPECS.md SPEC-M17.
- **Decision:**
  - Redesign the whole interface, phone and desktop web, from zero. Features, data and rules stay.
  - Brand colour: indigo (neel). Red stays for money or stock going out and green for coming in.
  - Name on the logo and login: बुनकर / Bunkar for now. CarpetOps vs Bunkar stays open (brief §1).
  - Home title: the day and the unit name, no greeting.
  - Carpets without photos are drawn in code; partner photos can replace them later.
  - New libraries allowed: `motion`, `@number-flow/react`; React 19.2 → 19.3. While building, neither library was needed and both were removed (SPEC-M17 Motion); React 19.3.1 and the font Eczar were added.
  - One pass over all screens, reviewed at the end.
- **Details assumed (needs confirmation):**
  - The worker's own page keeps "नमस्ते, {name}" as its heading. It is a personal page opened from WhatsApp, and decision 4A was about the owner's Home.
  - Fonts: Mukta stays for the interface; Eczar replaces Tiro Devanagari Hindi for titles.

### D-008 Public landing page (SPEC-M19)
- **Status:** decided by owner (2026-11-29, design picks 2026-11-30). Built on branch `landing-page`; reaches `main` through its pull request.
- **Decision:**
  - `/` is the public 1ERP front page; the app home moves to `/home`. A device with a session, or an installed app, skips the front page.
  - The front page opens in English, with Hindi and Hinglish in the switch. The app stays Hindi-first; the front page never saves a language.
  - No testimonials, logos, counters or prices. "Request a demo" opens WhatsApp `918604550510` with a prefilled message.
  - Openly licensed photos (CC0, CC BY, CC BY-SA) illustrate the trades, credited in the footer, with a note that they are not 1ERP customers.
  - Bags is described as "Built", like carpet (owner 2026-11-30: the bags design partner is confirmed). Until then it said "Pack built, looking for a partner".
- **Notes:**
  - Offline data is stored per address, not per path, so moving the app home to `/home` loses nothing on phones. Installed apps with the old `start_url: '/'` still open the app (the installed-app check).
  - product.md §8.9 still says the founders' admin shows workers, wages and stock. Since SPEC-M18 it shows usage only (README, `server/routes.mjs`); the landing FAQ follows the code. Update product.md when convenient.
- **Proposed next (2026-11-30, not decided):** home page positioned for every manufacturing unit, and an industry chooser before login with an industry-themed login screen. This would reverse commit `5a33117` (neutral login for every industry, by a teammate) and would make the `14-platform` stitch-line check pass again. Needs its own spec and the teammate's agreement.

## Data-model differences

The brief says the code is authoritative about the data model, so record the difference and do not change the code. For each item the owner should either accept the current behaviour or ask for a spec to change it.

### DM-001 Migrations run automatically at server start
- **Status:** needs confirmation.
- **Brief §12:** "There is no automatic migration on push; migrations are applied by a human."
- **Code:** every server start runs `CREATE TABLE IF NOT EXISTS …` and `ALTER TABLE units ADD COLUMN IF NOT EXISTS short_code` (`server/db.mjs:26-41`).
  - These only add tables and columns.
  - `PG_RESET=1` drops a schema, but the code refuses to do that on `public` (`server/db.mjs:19`).
- **Options:** (a) accept it, and document in `docs/DEPLOY.md` that schema changes apply on deploy; (b) move schema changes into a separate migration command that a person runs.
- **Found 2026-12-24 (#24):** two server processes starting at the same moment on the same schema (tables already there) hit `deadlock detected` in this start-up migration (seen in `server/test/admission.test.mjs`; the test now starts them one after the other). A deploy must start one process first; with option (b) this goes away.

### DM-002 The photo store overwrites an existing photo id
- **Status:** resolved 2026-11-02 by SPEC-M16 §6 (user goal), option (a).
  - The first unit to store an id owns it.
  - Another unit's upload of that id → 409 `photo_id_taken`, and nothing changes.
  - The same unit re-sending the same bytes → 200; different bytes → 409 `photo_exists`.
  - The app marks a 409 photo rejected and stops retrying (`server/db.mjs` `putPhoto`, `server/test/integrity.test.mjs` AC6).
- **Brief §6.2:** "Nothing is silently changed."
- **Code:** `putPhoto` is `INSERT … ON CONFLICT (id) DO UPDATE SET unit_id, mime, bytes` (`server/db.mjs:187`).
  - Uploading an existing id again replaces the photo's bytes.
  - An upload from another unit moves the photo to that unit. The original unit then gets 404 for it (probe P5 in `docs/audit.md` §16).
- **Options:** (a) refuse a second upload of an id with different bytes, and never change `unit_id`; (b) keep it as is. This is fix-list item P1 7a in the audit. It matters more once each catalogue carpet can have four photos.

### DM-003 The stored `wage_payment.snapshot` is not used for a paid month's lines
- **Status:** resolved 2026-11-02 by SPEC-M16 §1 (user goal), option (a).
  - New payments save `workingDays`, `perDayPaise`, `absentDeductPaise`, `halfDeductPaise`, `otRatePaise` and `advanceOutstandingPaise` in the snapshot.
  - `paidView()` (`app/src/domain/wage.ts`) builds every paid-month view from the payment alone: pay screen, WhatsApp slip text, worker page, and the wage sheet and export rows.
  - Payments made before this change show base salary and one combined attendance deduction, taken from the stored record.
  - The description below is the state before the fix.
- **Brief 8.4:** "Paid history comes from the stored wage_payment snapshot. Never recompute a paid month from current rates."
- **Code:**
  - The totals of a paid month come from the stored payment.
  - The pay screen's line items (base salary, absence and half-day deductions, days × rate, overtime) are rebuilt from today's attendance and rates (`app/src/features/wages/WagePayPage.tsx:50-51,81-88`).
  - The month report and Excel export take P/H/A from live attendance (`app/src/features/month/export.ts:33`).
  - The snapshot written at `WagePayPage.tsx:75` is read only by the worker's own page (`app/src/worker/WorkerHomePage.tsx:150`).
  - The snapshot does not store W, so the absence-deduction lines cannot be rebuilt exactly after W changes.
- **Options:** (a) build every paid-month view, the slip sections (D-003) and the override history (D-004) from the stored payment plus a fuller snapshot that also holds W, paid off days, the off-day policy and the rate; (b) keep it as is. This is fix-list item P0 3a in the audit.

### DM-004 Finished carpets: catalogue only for new ones, old items kept as legacy
- **Status:** decided by owner (2026-11-02).
- **Code today:**
  - Finished carpets are `item` records with `kind: 'finished'`, added with `finished_in` and delivered with `delivery.finishedItemId` (`app/src/db/types.ts`, `app/src/features/stock/StockMovePage.tsx`, `app/src/features/orders/OrderDetailPage.tsx:53`).
  - Items have no design, size, photo or price fields.
- **Decision:**
  - The catalogue (D-006) is the one place for new finished carpets.
  - Once the catalogue exists, the stock item form no longer offers the "finished" kind; new items are raw materials.
  - Existing finished items keep working: their balance, ledger and history stay, and they can still be delivered from and receive finished-in entries. They are labelled **legacy** wherever they appear (stock list, item page, delivery picker).
  - No automatic migration and nothing deleted. The owner can re-enter carpets in the catalogue if they want.
- **Details assumed (needs confirmation):** the Hindi label for "legacy" is "पुराना" (to be proofread).
- **Built 2026-11-02:** the item form offers only raw materials; old finished items show "पुराना" on the stock list, the item page, its edit form and the order's "from stock" picker; the stock screen's finished section links to the catalogue.

## Engineering decisions

### E-001 One writing push at a time per unit (#24, audit R01)
- **Status:** design approved by owner 2026-12-22; review round 1 corrections built 2026-12-23; review round 2 design (submission digest, `known`, device sync per unit) approved by owner 2026-12-23 and built on branch `fix/24-ledger-concurrency`, not merged. Web Locks deferred by the owner. Round 3 (owner decisions 2026-12-24) built 2026-12-24, not merged.
- **Problem:** each push read the unit's state (payments, locked months, stock, catalogue, role, permissions, organisation status) and then inserted, at READ COMMITTED, with no lock. Two overlapping pushes of one unit both passed their checks. `records.seq` is handed out at insert, not at commit, so a pull could pass a record that committed later, and that phone never received it. A second tab pushing the same pending record got `duplicate_id` for a record the server had stored.
- **Decision:**
  - A push that carries records first runs `SELECT … FROM units WHERE unit_id = $1 FOR NO KEY UPDATE` in its own transaction (`lockUnitForWrite`), then reads everything it checks, the organisation's status and modules included, from that point on.
  - `insertRecord` refuses to run without that lock.
  - Pull-only syncs take no lock.
  - A stored id is answered `accepted` only for the same submission (`server/replay.mjs`): same unit (else `duplicate_id`), an object payload (else `invalid_payload`), the author's login (else `forged_author`), and the same SHA-256 digest of the canonical submission (`records.submitted_digest`, nullable, added at start-up with `ADD COLUMN IF NOT EXISTS`, never sent out). While the sender may not see this type's prices, prices are left out on both sides and the resend is compared with the stored record, so the answer cannot test a guessed price (also when the original submission carried prices).
  - Legacy policy (rows without a digest; none is invented): the resend must match the stored record exactly, except that a user record's PIN fields are not required (the server adds them to every edit that lacks them and never sends them out). Anything else ambiguous is refused; the phone stores the server copy from `known` and keeps its attempt as evidence, so there is no second effect and nothing is lost. Cost: an old hidden-price operator edit retried after prices are shown again is refused instead of accepted; the result on the device is the same.
  - Push answers carry `known` (additive): the stored copy, in this login's view, of every pushed id the unit holds after the push, at most 500. The device stores exactly these copies.
  - Device (`app/src/sync/state.ts`, `client.ts`): sync state per unit (`sync.unit|<unitId>`: cursor, view, epoch, rebuild mark), moved once from the older single keys only when no other unit's server records are on the device. Every answer is applied in one IndexedDB transaction and only under the unit, token user and epoch it was asked in; the cursor never goes back; accepted/refused only change an entry still pending and unchanged. A rebuild is one transaction (delete the unit's synced records, strip hidden fields from refused entries and evidence, new view, epoch + 1, cursor 0, mark), the mark is cleared with the first page that reaches the end, and a restart continues. Evidence is append-only (one row per distinct author, reason and content), stripped on a permission change (privacy first), shown to its author and the owner only.
  - Another unit on the same device: joining or claiming it ends the old login; the old unit's entries stay, apart and unsent, and sync again on rejoining. Physical clean-up of inactive units is deferred (owner, 2026-12-23).
  - Limits are set transaction-locally: `lock_timeout` 10 s (then HTTP 503 `busy`), `statement_timeout` 30 s, `idle_in_transaction_session_timeout` 30 s.
  - A connection whose `ROLLBACK` fails is closed, never pooled.
  - Each server process lets at most 2 writing pushes per unit hold or wait for the lock. A third gets 503 `busy` at once, so one unit cannot take every pooled connection. This sheds load only and is not a correctness guarantee. The agent added it after measuring the problem: needs confirmation.
- **Why a row lock:** the unit row already exists and needs no schema change. A founder's pause or module change updates the same row, so it waits for an open push and an open push sees its result. Other units' rows are separate, and the lock ends with the transaction.
- **Alternatives not taken:**
  - Transaction-level advisory lock on a hash of the unit id: works, but the pause would not wait for it, and hashes can collide across units.
  - SERIALIZABLE isolation: needs whole-batch retries on serialization failures, and does not fix the cursor gap.
  - Unique index on (unit, worker, month) for payments: covers one rule only, is a schema change, and reversed payments make it partial.
  - A lock inside the Node process: does not hold across server instances.
  - One lock for all units: makes every unit wait for every other.
- **What is guaranteed:**
  - The pushes of one unit that write records take effect in one order, and each sees all earlier ones.
  - Within a unit, for records written by this version, `seq` order is commit order, so a pull does not skip such a record. This relies on the sequence's cache of 1, which a test checks. Gaps a device already has from before are not repaired, except by a pull from 0.
  - A push answered 503 stored nothing. A lost answer or a 500 is uncertain; resending the same records is safe because a stored record is never stored twice or changed. This is retry safety per record id, not a global exactly-once guarantee.
- **What is not guaranteed:**
  - PostgreSQL 16 has no total transaction time limit (`transaction_timeout` exists from PostgreSQL 17). The lock is held for as long as the push's own statements take: each statement at most 30 s, each gap at most 30 s, the total growing with the batch. A stalled request loses the lock within 30 s.
  - Waiting pushes hold a pooled connection (pool of 8) for up to 10 s. With the cap, one unit holds at most 2 per process, but 4 busy units at once can still fill the pool. The cap is counted per server process, after the unit key check and before the token check.
  - While an old server process still runs next to a new one during a deploy, the old one takes no lock.
  - A device that kept a different copy marked synced by an older client, or skipped records before this version, is repaired only when that record is pulled again.
- **Evidence:** `server/test/concurrency.test.mjs` (18 tests). Before the change, 13 of the first 17 failed on unchanged server code: double payment, entry after a lock, stock −1 kg, 6 of 5 carpets reserved, a device missing 2 records, a false `duplicate_id`, writes after a pause, no lock wait, no statement limit. After the change, all pass in repeated runs alongside the whole server suite. The PostgreSQL 16.15 behaviour (local settings revert on commit, rollback and error; no total limit) was measured on a disposable database. Details in WATCHINGLOGS.md 2026-12-23.
- **Review round 1 evidence:** `server/test/replay.test.mjs` (7 tests: 4 failed before the server correction: the retry after prices were shown, the price guess, legacy rows, the 500 on a malformed payload); `app/src/sync/reconcile.test.ts` (11 tests on the real sync client and fake IndexedDB: 7 failed before the client correction); `app/e2e/26-desktop-tabs.spec.ts` (two tabs in one browser profile; restart with a cut-off search). Details in WATCHINGLOGS.md 2026-12-23.
- **Review round 2 evidence:** before the changes, `server/test/replay.test.mjs` R2-01a and R2-01c failed (an owner's ₹560 order, or an operator's who may see prices, resent without the price was accepted), `app/e2e/27-desktop-replay.spec.ts` failed (the device kept the order synced without a price), and `app/src/sync/rebuild.test.ts` 4 of 4 failed (another tab's pending advance deleted by the rebuild; prices kept after a cut-off; 0 of 6 records back after a cut-off; the ₹900 evidence replaced). After: see WATCHINGLOGS.md 2026-12-23 23:55.
- **What is still not guaranteed (round 2):** no global exactly-once (per record id only); older app tabs next to a new one write the older keys; evidence of an earlier user stays on a shared device after logout (not shown to others); `known` is capped at 500 per answer (the phone sends 200).
- **Round 3 decisions (owner, 2026-12-24):**
  - One active identity per browser profile (option A). The identity record in IndexedDB is the authority; a tab bound to an older generation locks. Concurrent owner and operator need separate profiles.
  - Unsent financial entries are never changed or deleted. A switch to a login other than the owner, and joining or claiming another unit, wait while another login's (another unit's) unsent entries carry protected fields. Logout deletes nothing.
  - Held entries for `forbidden_price` and `forbidden_permission`, released automatically when the permission returns. Manual "send without price" and a server-side queue are deferred.
  - Permission changes never delete: hiding strips in place (one transaction, offline too), showing schedules a scan from 0 that replaces copies. Identity generations and epochs bound every answer.
  - Recovery write limits at the write boundary (`addRecord`, same transaction): while history is not proven complete, payments, locks, every reversal, stock out and adjustments, deliveries, reservations, sales, write-offs and edits of existing masters wait; while prices are being refreshed, edits of existing orders and carpets wait. A cursor never proves completeness: every device checks once from 0 after this update.
  - Authentication and active membership before writer admission, and again under the lock; bootstrap unchanged.
  - Dexie version 2 with the same tables and indexes (an older build can still open it), the migration inside the version-change transaction, and the older `sync.view` key kept equal to the active unit's view so an older build does not delete and re-pull. Apps before #24 get 426 from `/api/sync` and apply nothing.
  - One protected-field registry, `shared/protected-fields.json`, read by the server and the app; registry-driven tests. A future protected field (for example wages, D-005 stage 2) must be added there and gets digest, legacy-replay and redaction coverage from those tests.
  - Decision A (accepted with conditions): a replay answered `accepted` means the id already has its stored effect, not that every submitted byte matched. While the sender may not see prices, prices are not compared; right and wrong guesses get byte-identical answers (tested for every registry field).
- **Threat model (round 3):**
  1. Application authorization (the server): a restricted token never receives hidden fields and can never store a price. Guaranteed.
  2. Accidental disclosure (the app): while a restricted login is active, no screen, export, request or evidence row shows a hidden field, and the device does not fetch hidden data. Guaranteed by the read boundary, in-place stripping and one identity.
  3. Local-data confidentiality: not provided between people sharing a browser profile. Plaintext of protected fields remains only in unsent entries (another login's, an operator's own held ones) until sent.
  4. A user with developer tools: no protection for anything on the device.
  5. Data disclosed before a permission was removed: no retroactive secrecy.
- **Round 3 evidence:** WATCHINGLOGS.md 2026-12-24.
- **Round 4 (review, 2026-12-25):**
  - Edit forms seed per field: an untouched field follows the stored record (it may load late, or its price may return after a price refresh), a typed field is kept, one form instance per record. Chosen over "seed once" because a form opened during a price refresh would otherwise save the order without its price. Not guaranteed: a typed field does not follow a newer copy from another device; the save is the next version (append-only, as before).
  - 426 is an explicit state (`outdated`), kept on the device until a sync succeeds, with a translated notice and an Update button. No automatic reload after a 426 (that could loop). A service worker that takes over by itself reloads only when nothing typed on the screen is unsaved. Not guaranteed: apps already released before this change show only their old badge and need the manual notice in docs/deploy.md; "unsaved" is a heuristic (typed text fields), not a per-form registry, so a change made only with buttons or selects is not protected.
  - Evidence: WATCHINGLOGS.md 2026-12-25.
- **Round 5 (final review, 2026-12-25):** the "reload unless typed input is unsaved" rule still reloaded over changes made only with dropdowns or buttons, and every open tab reloaded on another tab's update. Now no service-worker event reloads a page: the notice is shown, and only a confirmed Update reloads. Update always asks, whatever was changed; the typed-input tracker (`lib/edits.ts`) is removed rather than extended to every form. Not guaranteed: a page left open on the old version keeps running it until the user confirms; it relies on its hashed chunks staying loadable (HTTP cache or still deployed).
- **Not in this decision:** atomic correction groups (reversal and replacement together) and server-side limits on advance recovery are separate work.

## History decisions (Sprint 3)

### H-001 Past months keep the figures that applied to them (#30, #31, #32, #33)
- **Status:** decided by owner (2026-12-26), items 1 to 6 below; the fallback before the first recorded version and the backdated-worker rule decided by owner the same day. The other engineering choices under "Chosen here" need confirmation.
- **Owner decisions:**
  1. Pay-rate and payroll-setting changes take effect from the month they are entered. Earlier months keep the values that applied to them. Paid snapshots never change. No missing historical rate is invented and a locked period is never altered silently.
  2. Deactivation never removes history or what is owed. An unpaid deactivated worker counts for month-lock eligibility.
  3. Order quantity and price amendments apply from their amendment date. Earlier months keep the order version that applied to them.
  4. An item's unit is fixed after its first movement, also one later reversed. Nothing is converted.
  5. Advance recovery on late payment, dated stock checks, stock reversals and deliveries above the order go to Sprint 4 (#34, #35, #36).
  6. Mid-month joining and leaving of monthly workers, and a leaving date, go to Sprint 9 (#37). No new payroll formula until then.
- **Chosen here (needs confirmation):**
  - **Version in force for a month:** the version with the latest effective day (`day`, the day it was entered) on or before the month end; on the same day the later entry wins. Applies to a worker's pay fields (`payType`, `salaryPaise`, `dailyRatePaise`, `pieceRatePaise`, `otRatePaise`), the unit's payroll settings (`workingDaysPerMonth`, `offDayPolicy`, `overtimeEnabled`) and an order's `qty`, `pricePaise` and `dueDate`. Names, joining date, photo, buyer, design, size, received date, slip sections and operator permissions are always the latest (corrections).
  - **A month before the first recorded version** (decided by owner 2026-12-26, resolving this decision): backdated employment, or history entered later, uses the **actual first recorded version**: the earliest effective day, then the earliest entry. No later version reaches back, not even one entered the same day. The same rule applies to the unit's payroll settings and to orders. Nothing else is filled in: with no recorded version there is no value. Example: a worker entered on 5 December with joining date 1 November at ₹400, raised to ₹450 on 20 December: November ₹400, December ₹450. If the first version was wrong (₹40 typed, changed to ₹400 the same day), November stays at ₹40 until the owner undoes the wrong version in the entry log (while the month is unlocked); the next recorded version then becomes the first.
  - **Consequence for a new unit:** its first recorded setting is the one stored when the invite is claimed, with the default rules (overtime off, Sundays and listed holidays paid, 26 working days). Months before the setup day keep those rules; a rule the owner changes in Settings applies from the month it is changed. e2e 03 and 10 now record the previous month's rules explicitly (option A of #38, owner 2026-12-26).
  - **Fallback months are flagged, not presented as checked** (owner 2026-12-26): while a month that ends before the unit's first recorded setting has unpaid wages, the wage sheet, pay screen, month report, the Excel Summary sheet and the worker's own page say that the figures use the rules first recorded on that day and are not checked. Only the owner can pay such a month, after reviewing it (device: `HistoryLockedError` `owner_review`; server: `owner_review`). A paid month shows its saved payment, as before.
  - **Configurable rules for months before setup:** a Sprint 8 requirement (#39). No configuration system is built now.
  - **Holidays** stay one list for every month (a holiday is a dated fact, so a later addition is a correction). Instead, adding or removing a holiday inside a locked month is refused.
  - **Locked months:** a worker or setting record, or the undo of one, that would change a locked month's pay values (the version in force, the joining date relative to that month, or its holidays) is refused with `period_locked`, on the device (`HistoryLockedError` in `addRecord`) and on the server. This includes **creating a worker whose joining date is on or before the end of a locked month**: the worker would appear in that month with pay due. The owner unlocks first, as for every other correction (SPEC-M14), or picks a joining date after the locked months.
  - **Who belongs to a month:** a worker who had joined by the month end and was active at any time in it, or who has attendance, pieces, an advance or a payment for it. An item that was active at any time in it, or has a non-zero opening, or moved in it. Home's "advances outstanding" counts every worker.
  - **Order summary of a month:** from the month's own order rows (as of the month end), so the screen, the Summary sheet and the Orders sheet agree.
  - **The worker's own page** receives the worker's own versions (`workerVersions`, never the access code) so it can show each month at its rate.
- **Known limit until Sprint 9 (#37):** a monthly worker who joins or leaves mid-month is shown the full month's salary; since #31 a worker deactivated mid-month also stays in that month at full salary. The owner corrects it with a wage-line override and a reason.
- **Evidence:** WATCHINGLOGS.md 2026-12-26.

## Limits decisions (Sprint 4)

### L-001 Stock by date, delivery limits and advance recovery (#34, #35, #36, #44, #46, #47, #48, #49)
- **Status:** D1 to D6 decided by owner (2026-12-28) on the Sprint 4 plan. The engineering choices under "Chosen here" need confirmation.
- **Owner decisions:**
  - **D1 (#36):** a late payment of a month recovers only advances dated on or before that month's last day (option A).
  - **D2 (#36):** the owner may still change the recovery line with an explicit reason, up to the available wages and the outstanding advances.
  - **D3 (#34):** stock is compared at the end of each business day. An entry or an undo that takes stock out at day D is refused (`insufficient_stock`) when any day's closing balance from D onward would go below zero, unless the owner overrides with a reason (the same `allowNegative` and `overrideReason` as today). Days that are already negative block only entries that take more stock out on those days.
  - **D4 (#46):** the server refuses a recovery above the worker's outstanding advances, and the undo of an advance that was already recovered.
  - **D5 (#44):** an order edit or an order undo that would leave the order below its active delivered quantity is refused. Reserved carpets do not count toward that floor.
  - **D6:** the problems found in the plan are raised as their own issues (#44, #45, #46, #47). Found while fixing #35: #48, #49 and #50; found in the independent verification: #51 (test interaction).
- **Sprint 4A, delivery integrity (#35, #44, #47; owner 2026-12-28):**
  - Every delivery is checked on the server against the order's pending quantity: plain deliveries, deliveries from a legacy finished item and catalogue deliveries. A delivery for an order the unit does not have, or whose versions were all undone, is refused (`unknown_order`); one above the pending quantity is refused (`exceeds_order`), also the second of two in one push or from two devices. There is no owner override and no tolerance. The catalogue's reservation and stock limits stay as they were.
  - An order version whose quantity is below the active delivered quantity is refused (`below_delivered`). An order undo that would bring back such a quantity is refused (`below_delivered`); one that would leave active deliveries without an order is refused (`order_has_deliveries`). The phone says what to undo first.
  - Undoing an order version in a push brings back the previous active version for the rest of that push, or no order when none is left (#47). Undoing a delivery gives its quantity back to the order.
  - Refused entries stay on the device, listed with their reason (Sprint 2); they never count in a total.
- **Chosen here (needs confirmation):**
  - **Current version of an order** for these checks: the latest by entry time (`at`), the same version the order list and order page show. The month sheets keep H-001's version as of the month end.
  - **Orders that are already over-delivered** (older data): nothing stored is changed. Further deliveries are refused (pending is 0). An order version or undo that does not lower the quantity is accepted even while it stays below the delivered quantity, so a raise toward the delivered quantity, a due-date or note edit, and undoing deliveries stay possible. Lowering the quantity further is refused.
  - **An undo of an entry sent in the same push** is accepted only when that entry was accepted earlier in the push; otherwise it is refused (`unknown_target`). Before, the undo of an entry the server had just refused was accepted and gave back a quantity that had never been taken, so a later delivery in the same push could exceed the order (#48). The same applies to stock.
  - **A second undo of an entry that is already undone** (stored or earlier in the push) is stored as written but changes nothing; it is not refused, so a harmless duplicate undo from two devices is not shown as refused (#49). Before, it took the entry's effect back again for the rest of the push. This holds also when the entry's month was locked after the first undo (independent verification, 2026-12-28): for such an undo only the locked-month check is skipped, because it changes nothing; login, "add entries", operator undo rights, module, reason, target existence and the unit are checked as for any undo. A first undo in a locked month stays refused, and a second undo of a reversed month lock does not unlock the month.
  - **Test fixture (#50):** `server/test/integrity.test.mjs` AC4 delivered to orders that did not exist; it now creates them first, with its assertions unchanged. `ord-1` orders exactly the 2 pieces on hand, so the refused delivery of 3 exceeds both the stock and the order and checks that the stock rule answers first.
  - **Test interaction (#51):** Playwright's `fill` selects the field and types in two separate steps; an edit form fills its fields from the stored record just after its first render, so a value arriving in between is kept and the typed text appended (20 → 2012). The app keeps what a person types (a key press marks the field touched). e2e 35 waits for the stored value before filling; older specs are #51. No production change.
  - **A delivery from a legacy finished item** that exceeds both the item's stock and the order is refused with `insufficient_stock`, because the stock rule runs first, as before.
- **Not in Sprint 4A:** dated stock checks (#34), advance recovery (#36, #46), the locked-month stock question (#45), atomic correction groups (Sprint 5).
- **Evidence:** WATCHINGLOGS.md 2026-12-28.
