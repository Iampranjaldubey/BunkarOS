# Bunkar MVP — Task Board

Status: TODO · DOING · BLOCKED · DONE. Spec ids in `SPECS.md`. Evidence required before DONE.

## Now
- All of M00–M06 built and verified (2026-10-23). Not yet deployed to Render: needs the user to connect the repo in the Render dashboard (render.yaml is ready). Since 2026-10-31, `main` = `mvp` (7a1cc1a): the old SQLite-based BunkarOS main was replaced by force-push at the user's request. Render can deploy from either branch.
- Open items: real-device check on an Android phone; partner data entry; pilot usage review via /month → "ऐप का इस्तेमाल".

## Build sequence (after approval)
| # | Spec | Deliverable | Status | Evidence |
|---|---|---|---|---|
| 1 | M00 | Scaffold app + server + docker compose; copy foundation files; types; sync; login/setup; shell; i18n; photos | DONE | tsc 0 · build OK · server 12/12 · e2e 3/3 (2026-10-23) |
| 2 | M01 | Workers + attendance screens, domain, tests | DONE | vitest attendance 4/4 · e2e 02-workers-attendance 2/2 (2026-10-23) |
| 3 | M02 | Advances, wage engine, settlement, slip, lock | DONE | vitest wage 5/5 (AC1 exact) · e2e 03-wages 1/1 (2026-10-23) |
| 4 | M03 | Items, stock in/out/adjust, finished stock | DONE | commit 4d625a9 · vitest stock 3/3 · e2e 04-stock 1/1 (re-verified 2026-11-01) |
| 5 | M04 | Buyers, orders, status, deliveries | DONE | vitest orders 2/2 · e2e 05-orders 1/1 (2026-10-23) |
| 6 | M05 | Dashboard, monthly analysis, xlsx export, print | DONE | vitest export 1/1 · e2e 06-dashboard-month 1/1 incl. real .xlsx download (2026-10-23) |
| 7 | M06 | render.yaml, seed demo, README, e2e green | DONE | seed 93 accepted / 0 rejected · full e2e 11/11 · vitest 15/15 · server 12/12 · build precache 90 / 1205 KiB (2026-10-23) |
| 8 | — | Git: branch `mvp` on Iampranjaldubey/BunkarOS (remote pinned to ShubhamKang account) | DONE | pushes 0be160f…9b9cc90 + final |

## Round 2 (approved 2026-10-23)
| # | Spec | Deliverable | Status | Evidence |
|---|---|---|---|---|
| 9 | M07 | Server: short_code, worker_links, /api/worker-links, /api/w/* + tests | DONE | server 16/16 (worker-links 4 new) |
| 10 | M07 | App: /w routes, worker page (month, pay history, advances, profile), owner "send link", access code | DONE | e2e 07-worker-page 1/1 (link, shop code, reload, revoke) |
| 11 | M08 | One-year tokens; UI polish (home, forms, lists, login/setup) | DONE | full e2e 12/12 · screenshots reviewed |
| 12 | M09 | Platform admin: ADMIN_KEYS login, /api/admin/*, /admin pages | DONE | server admin.test 4/4 (20/20 total) · e2e 08-admin 1/1 (13/13 total) |

## Round 3 (user goal 2026-11-01, branch `desktop-first`, on main: fcacb46, PR #1)
| # | Spec | Deliverable | Status | Evidence |
|---|---|---|---|---|
| 13 | — | Full test run on the new main; fix date-dependent e2e (03, 07) | DONE | tsc 0 · vitest 17/17 · server 20/20 · e2e 13/13 |
| 14 | M10 | Holidays editor (Settings), holiday note on attendance, orders sheet in Excel (5 sheets), TASKS M03 status | DONE | vitest dashboard 4/4 + export 1/1 · e2e 09-holidays 1/1 · full e2e 14/14 |
| 15 | M11 | PIN hashes never sent to phones; user edits keep the stored hash; photos need a login; login checked by the server, offline only with this phone's verifier | DONE | server security.test 6/6 (26/26) · vitest session 8/8 (29/29) · seed 31 accepted / 0 rejected · full e2e 14/14 |
| 16 | — | docs/ARCHITECTURE.md (features, schema, API, rules) | DONE | 213 lines; versions, routes, rules and formulas checked against package.json, routes.mjs, rules.mjs, domain/* |
| 17 | M12 | Desktop-first UI/UX, phone keeps working | DONE | tsc 0 · build OK · vitest 9 files / 33 (incl. contrast AA both themes) · server 26/26 · e2e 27/27 twice (12 mobile + 15 desktop; 01–09 in both projects, new 22-desktop-ux, sweeps 1024/1440/1920 + 390/768 × 3 languages, 44 px target audit) · screenshots docs/screenshots/m12/after (4 widths × 19 routes, 0 overflow, 0 page errors) |
| 18 | — | Commit branch `desktop-first` | DONE | commit fcacb46 on desktop-first (190 files, +2974/−233); push waits for the user (agent config denies `git push`) |
| 19 | — | docs/audit.md: code vs product brief, fix list in §9 order | DONE | 367 lines; probe of 5 server gaps; checks in audit §17 |
| 20 | — | Owner decisions D-001 overtime setting, D-002 paid off days (provisional), D-003 A4 slip → docs/decisions.md + SPECS D2/D12/M02 + brief updated; DM-001..003 recorded as needs confirmation | DONE | docs only, no code; AC5/AC6 numbers checked by script (₹9,846; off days 8, 9, 15, 29 → ₹9,000) |
| 21 | M02 | Implement D-001, D-002, D-003 | DONE | built with rows 23–24 (2026-11-02): AC5–AC9 · see row 23 evidence |
| 22 | — | Product direction (D15): brief "Product direction" section; decisions P-000, D-001…D-006, DM-004; SPECS D2, M00, M02, M03, M04, M13, M14, M15 | DONE | docs only, no code; override and off-day example amounts checked by script |
| 23 | M13 | Unit settings (overtime, off-day policy, slip sections) + operator toggles stage 1 (add entries, edit past, see prices removed by the server with forced resync, export) | DONE | vitest 12 files / 61 (rules.test 13, lines.test 5, client resync + push order) · server 36/36 (permissions.test 6) · e2e 35/35 ×2 (new 10-wage-rules, 12-operator in both projects) · tsc 0 · lint 0 errors / 53 warnings · build OK · seed 34 / 0; docs/run-summary.md |
| 24 | M14 | Owner override on any wage line before payment, with a reason; logged unlock → reverse → pay → lock correction | DONE | vitest Example C exact · server M14 overrides + correction steps · e2e 11-override (AC1–AC9, A4 slip 1 PDF page, WhatsApp link) in both projects; docs/wage-examples.md "Actual results" |
| 25 | M15 | Finished carpet catalogue incl. sold directly and written off; finished kind hidden; legacy label | DONE | vitest 13 files / 75 (catalogue.test 14) · server 40/40 (catalogue.test 4, raw operator response has no price field) · e2e 41/41 ×2 (new 13-catalogue in both projects: offline add with queued photos, AC1–AC15, operator price hiding) · tsc 0 · lint 0 errors / 55 warnings · build OK · seed 42 / 0; docs/run-summary.md |
| 26 | — | Owner answers 2026-11-02 → docs/decisions.md (D-004, D-005, D-006, DM-004), SPECS M13–M15, brief; docs/wage-examples.md | DONE | docs only, no code; every example value recomputed by script |
| 27 | M13 stage 2 | "See wages" toggle together with server-side wage redaction and forced resync | LATER | not before stage 1 is built; no toggle shown until then |
| 28 | M16 | Server integrity (locked-month reversals, wage net/rounding/paid limits, stock below zero only with owner override, same-day undo by server date, photo ids per unit) + paid month from the saved snapshot | DONE | server 30/30 (integrity.test 4 new) · vitest 40/40 (paidview 6, photo 409) · e2e 27/27 ×3 · tsc 0 · lint 0 errors / 53 warnings · build OK · seed 34 accepted / 0 rejected; docs/run-summary.md |

## Round 4 — Visual redesign (user MCQ 2026-11-05, SPEC-M17, D-007; built 2026-11-06, on main: 1fe1b9d)
| # | Spec | Deliverable | Status | Evidence |
|---|---|---|---|---|
| 29 | M17 | Baseline + deps: React 19.3.1, @fontsource/eczar 5.3.0 (motion and @number-flow/react tried and removed; Tiro removed) | DONE | baseline before change: tsc 0 · lint 0 errors / 55 warnings · vitest 13 files / 75 |
| 30 | M17 | Design system: tokens (both themes), fonts, logo + favicon + PWA icons + theme colour | DONE | contrast test 27 pairs × 2 themes pass |
| 31 | M17 | Carpet pieces: guard border, knot cell, naksha grid, drawn rug, woven progress | DONE | screenshots docs/screenshots/m17/after |
| 32 | M17 | UI kit + shell (side menu, top bar, bottom bar, sheets, toasts, tags, inputs) | DONE | e2e 20/21 sweeps + 44 px audit pass |
| 33 | M17 | Screens: login/setup, home, attendance, workers, wages + pay, advances, stock, orders, catalogue, month, log, settings, more, worker page, admin, slip | DONE | 36 before / 36 after screenshots in docs/screenshots/m17 |
| 34 | M17 | Motion: knot tie, ripple, weave-in, rolling figures, page rise; reduced motion | DONE | reduced motion: longest animation and transition 0.01 ms (normal: 360 / 200 ms) |
| 35 | M17 | Verify | DONE | tsc 0 · lint 0 errors / 55 warnings · vitest 76/76 · server 40/40 · build OK (precache 127 / 1403 KiB) · JS +7.8 KB gz · e2e final full run 40/41, the 1 failure (22 desktop OT keyboard step) passed 3/3 on repeat; 12 passed 2/2 after removing <ViewTransition>; 10, 11 passed 6/6 after the print fix |

## Blocked
- (none) — `desktop-first` was pushed by the user and merged into `main` via PR #1 on 2026-11-02 (merge commit 9dd1d69).

## Round 5 — Platform base (SPEC-M18, P-001; approved 2026-11-06; built 2026-11-06, on main: bcf6fb8)
| # | Spec | Deliverable | Status | Evidence |
|---|---|---|---|---|
| 36 | M18 | Server: units columns, invites, platform_events, row-level security, industries + module map | DONE | server 46/46 (platform.test AC1: unfiltered query sees only its unit; forged insert refused by the database) |
| 37 | M18 | Server: module_off, org_paused, org in sync, invite-only creation, founders' API (create, invite, modules, status, usage) | DONE | platform.test AC2–AC6 pass; admin unit page has no records; worker_links stay filtered in code (looked up by token before the unit is known) |
| 38 | M18 | App: org from sync, modules in can() and menus / Home / report / export / worker page, paused banner, join by invite | DONE | vitest modules.test 3, org.test 2 (offline org); e2e 14 AC8 module off + AC9 paused |
| 39 | M18 | Industry packs: carpet = today; bags v0 (words, job titles, materials, sizes, drawn bag, stitch line) | DONE | e2e 14 AC7 (bag words, jobs, cm, drawn bag, stitch line); e2e 15 bags sweep: no carpet word on 18 routes × 3 languages |
| 40 | M18 | Founders' console: organisations, new organisation, modules, people, changes, packs | DONE | e2e 14 AC7 (3-step wizard), e2e 08 usage only; e2e 15 console sweep (overflow, 44/48 px) |
| 41 | M18 | Tests: server AC1–AC6, e2e AC7–AC10 (fixtures, 08 admin, new 14-platform, 15-platform-sweep), seed script, README | DONE | server 46/46; seed carpet + bags 56 accepted / 0 rejected each; README updated |

## Round 6 — Public landing page (SPEC-M19, D-008; approved 2026-11-29; built 2026-11-30 on branch `landing-page`)
| # | Spec | Deliverable | Status | Evidence |
|---|---|---|---|---|
| 42 | M19 | Route change: landing at `/`, app home at `/home` (nav, side menu, bottom bar, login redirect, usage record, PWA start_url); English default on the landing page only | DONE | e2e 24: logged-in and installed devices go to /home; Hindi in the app after leaving the front page; fixtures expect /home |
| 43 | M19 | Copy in three languages with rules enforced by a test | DONE | vitest landing.copy.test 10/10 |
| 44 | M19 | Sections, demo screens with "Demo data" badges, photos with credits; owner picked hero B, modules A, month A, roles B, CTA A from local versions | DONE | e2e 24 (11 tests): layout at 320 to 1920 px, light and dark, three languages; photos load and are credited |
| 45 | M19 | Independent review findings fixed: app language after leaving, bags badge, focus ring on indigo, Hinglish wording, slip figures, softer research claim, Home and End keys | DONE | e2e 24 11/11; review report 2026-11-30 |
| 46 | M19 | Hindi and Hinglish proofreading by a person | TODO | strings in app/src/i18n/landing.hi.ts and landing.hin.ts |
| 47 | M19 | Pull request into main | DONE | PR #10, CI green, merged 2026-11-30 as 33b979c (by Janu-Chaudhary); live demo serves the landing page |
| 47a | — | Save waits until a picked photo is stored (#11, found by CI on PR #10) | DONE | PR #12, CI green, merged as af2edd6 |
| 48 | M20? | Proposed: home page for every manufacturing unit, industry chooser before login, industry-themed login (reverses 5a33117) | PROPOSED | plan shown 2026-11-30; needs spec and approval |

## Round 7 — PR-only rule for main (owner 2026-11-30, AGENTS.md rules g and h)
| # | Spec | Deliverable | Status | Evidence |
|---|---|---|---|---|
| 49 | — | Rules g and h in AGENTS.md | DONE | PR #5 |
| 50 | — | CI workflow: app, server, e2e on every PR | DONE | PR #5; CI green on PR #6 (run 46326178300: app, server, e2e 54/54) |
| 51 | — | Issues raised: #2 (14-platform stitch line), #3 (README deploy steps), #4 (stale status notes, product.md §8.9), #7 (save not awaited), #8 (pause before sync) | DONE | GitHub issues |
| 52 | — | Fixes for #2, #7, #8 in PR #6, merged into `ci/add-workflow` | DONE | PR #6 merged (eef2b8c) |
| 53 | — | Merge PR #5 into main when green | DONE | owner yes 2026-11-30; merged as d92cda1; #2, #7, #8 closed; demo /api/health ok |
| 54 | — | Protect main: PR required (0 approvals), app/server/e2e required and up to date, admins included, no force-push or deletion | DONE | owner yes 2026-11-30; GitHub API read-back |
| 55 | — | Open #3 and #4 for any collaborator | OPEN | GitHub issues |

## Round 8 — Every manufacturing unit, industry-themed login (SPEC-M20; approved 2026-11-30; on main: PR #15, b96998b)
| # | Spec | Deliverable | Status | Evidence |
|---|---|---|---|---|
| 56 | M20 | Industry resolution for setup and login (unit > invite > chooser > none), pure and tested | DONE | vitest auth-industry.test 6/6 |
| 57 | M20 | Themed setup and login: industry art, signature band, words | DONE | browser check: /setup?industry=bags shows bag art and stitch line, carpet shows rug and knotted border, none shows the neutral look |
| 58 | M20 | Industry chooser behind "Log in" on the landing page | DONE | browser check 390 and 1440: Log in opens the chooser, Bags opens /setup?industry=bags with the stitch line |
| 59 | M20 | Home page copy and photos for every manufacturing unit | DONE | copy test 10/10; 3 new photos (brass, wood, pottery) credited, 3 unused carpet photos removed; 12 photos load at 1440 |
| 60 | M20 | e2e: chooser, themed login, unit wins, bags invite stitch line, landing names no other trade | DONE | e2e 25-industry-login 6/6, 24-landing 11/11 |
| 61 | M20 | Hindi and Hinglish proofreading, once at the end (#9) | TODO | |

## Round 9 — Docs match the code (#21, owner 2026-12-17)
| # | Spec | Deliverable | Status | Evidence |
|---|---|---|---|---|
| 62 | — | docs/ARCHITECTURE.md and the product brief updated for M18 to M20; SPEC-M20 status | DOING | branch `docs/21-architecture-brief`; claims checked against the code (WATCHINGLOGS 2026-12-17) |

## Round 10 — Sprint 1: ledger concurrency and sync integrity (#24, audit R01 + Q01 parts; owner 2026-12-22)
| # | Spec | Deliverable | Status | Evidence |
|---|---|---|---|---|
| 63 | E-001 | Issue #24 (R01 plus two found while checking it: two tabs pushing one record, pause racing a push) | DONE | https://github.com/Iampranjaldubey/BunkarOS/issues/24 |
| 64 | E-001 | Per-unit write lock (`lockUnitForWrite`, FOR NO KEY UPDATE) before any checked read; organisation status read under the lock; `insertRecord` refuses without the lock; same-record check on a stored id; 503 `busy`; transaction-local limits; broken connections not pooled; at most 2 writing pushes per unit wait at once | DONE | branch `fix/24-ledger-concurrency`, not committed |
| 65 | E-001 | `server/test/concurrency.test.mjs` (Tests 1–12, guard, writer cap, pool hygiene) | DONE | before the change 13 of 17 failed on unchanged server code; after: see WATCHINGLOGS 2026-12-23 |
| 66 | E-001 | docs/ARCHITECTURE.md §7, §7a, §9, §13; docs/decisions.md E-001 | DONE | PG 16.15 behaviour measured on a disposable database |
| 67 | — | Commit, push, PR with `Fixes #24` | DONE | PR #25 merged 2026-12-27 as 5dfe3ce |
| 68 | E-001 | Review round 1: S1-01 retry identity independent of permissions; S1-03 hidden prices never decide the answer; S1-04 malformed payload under a stored id refused per record | DONE | server/test/replay.test.mjs: 4 of 7 failed before, 7/7 ×5 after; server suite 77/77 ×3 |
| 69 | E-001 | Review round 1: S1-02 the server's copy wins on the phone; refused or different copies kept under `sync.conflict.<id>`; search for refused entries' server copies; forced resync keeps refused entries; log shows the kept reason | DONE | app/src/sync/reconcile.test.ts: 7 of 11 failed before, 11/11 ×3 after; e2e 26-desktop-tabs 20/20 (×10); Vitest 109/109; full e2e 73/73 |
| 70 | E-001 | Review round 1: S1-08 docs (ARCHITECTURE §3, §7 rule 1, §7a, §9, §13; decisions E-001) | DONE | claims checked against the code and the runs above (WATCHINGLOGS 2026-12-23 07:30) |
| 71 | E-001 | Review round 2, R2-01: `records.submitted_digest` (canonical SHA-256 of the submission), replay classification in `server/replay.mjs`, `known` in push answers | DONE | replay.test 15/15 ×5 (R2-01a, R2-01c failed before); server suite 85/85 ×3; e2e 27 passes (failed before) |
| 72 | E-001 | Review round 2, R2-02 to R2-04 and unit isolation: device sync state per unit, conditional answers, one-transaction rebuild with a resume mark, append-only evidence, other units kept apart | DONE | rebuild.test 18 (the original 4 reproductions failed before); Vitest 128/128 ×3; e2e 26–28 20/20 (×5); full e2e 75/75 |
| 73 | E-001 | Review round 2 docs: SPECS M13 forced resync + M16 sync integrity, ARCHITECTURE §3, §5, §6, §7 rule 1, §7a, §9, §13; decisions E-001 | DONE | claims checked against the code and the runs (WATCHINGLOGS 2026-12-23 23:55) |
| 74 | E-001 | Review round 3, R3-01: held entries (`forbidden_price`, `forbidden_permission`) kept whole and released when the permission returns | DONE | identity.test (R3-01 cases) 5/5 ×5; e2e 29 R3-01 ×5 (held whole, 0 rows in PostgreSQL, then one row with ₹900) |
| 75 | E-001 | Review round 3, R3-02: one identity per browser profile (generations, locked tabs, write check), read-boundary redaction, switch blocks, one protected-field registry | DONE | identity.test (R3-02, export, registry) ×5; e2e 29 R3-02 ×5 (stale tab locks, no price in IndexedDB under staff, switch waits, staff .xlsx has no price); admission.test registry tests |
| 76 | E-001 | Review round 3, R3-03: no deletion on permission changes, scans from 0 with stored position, history check after the update, recovery state offline, write limits at `addRecord` | DONE | rebuild.test 19 ×5; identity.test (R3-03); e2e 28 ×5 (offline restart shows the refresh, priced edit refused, prices come back) |
| 77 | E-001 | Review round 3, R3-04: authentication and active membership before writer admission and under the lock; 426 for apps before #24; Dexie v2 migration | DONE | admission.test 7/7 ×5 (no token never waits, deactivated refused before and under the lock, bootstrap, 426, two processes); migration.test 3/3 (every-write cut-off, rollback); e2e 30 ×5 with the baseline 2bee565 build |
| 78 | E-001 | Review round 3 docs: SPECS M13/M16, ARCHITECTURE §3, §6, §7a, §8, §9, §13; decisions E-001, DM-001 | DONE | claims checked against the code and the runs (WATCHINGLOGS 2026-12-24 08:30) |
| 79 | E-001 | Review round 4, blocker 1: edit forms keep typed values while records arrive (order, worker, stock item, carpet), one form per record | DONE: e2e 31 failed 2/2 before (typed "Kashan Royal" became "Kashan"), 2/2 after ×3; PostgreSQL holds exactly the original and one new version |
| 80 | E-001 | Review round 4, blocker 2: explicit `client_outdated` state, lasting translated notice, Update after the new service worker is active, no reload over unsaved input | DONE: pre-fix production build showed no notice after 3 refused syncs and its service worker reload wiped a typed name; outdated.test 2/2; e2e 32 (production builds, service worker) 1/1 ×3 |
| 81 | E-001 | Review round 4 docs: SPECS sync integrity, ARCHITECTURE §13, decisions E-001, deploy.md release notice, DEPLOY-OCI | DONE |
| 82 | E-001 | Review round 5: no automatic reload on any service-worker update (own, controllerchange, other tab); Update always asks; Cancel keeps the page | DONE: round-4 build reloaded both tabs and lost a dropdown and a button choice; e2e 32 1/1 ×3 after; outdated.test 2/2 |

## Round 11 — Sprint 2: offline entry preservation and truthful sync status (#26, #27, #28; owner 2026-12-25; branch `fix/26-28-sync-truth` from 4c12289, not committed)
| # | Spec | Deliverable | Status | Evidence |
|---|---|---|---|---|
| 83 | — | Issues #26 (paused entries lost), #27 (badge not truthful), #28 (failed save silent) | DONE | GitHub issues |
| 84 | Sync (Sprint 2) | #26: `org_paused` held and sent once when active; legacy refusals recovered only when intact, not reversed, not entered again; `module_off` stays refused | DONE | paused.test 4/4 (3 of 4 failed before) · e2e 33 #26 2/2 |
| 85 | Sync (Sprint 2) | #27: `syncStatus()`; unfinished cycles (pull, photo) are errors; last finished sync per unit; refused entries and photos for author and owner only, banner, log filter, "seen"; other logins' entries by name; logout warning | DONE | status.test 7/7, queue.test 3/3 · e2e 33 #27 6/6 |
| 86 | Sync (Sprint 2) | #28: `LocalSaveError`, "not saved on this device" toast, form kept | DONE | save-error.test 2/2 · e2e 33 #28 2/2 |
| 87 | — | Verify | DONE | Vitest 163/163 · typecheck 0 · lint 0 errors / 54 warnings · build OK (scratch) · full Playwright 89 passed, 2 skipped (30, 32), then 30 and 32 with scratch builds 2/2 · e2e 33 10/10 ×3 |
| 88 | — | Hindi and Hinglish proofreading of `i18n/truth.*.ts` (#9) | TODO | |
| 89 | — | Commit, push, PR `Fixes #26, #27, #28` (after #25) | DONE | PR #29 merged 2026-12-27 as e80e0e8 |

## Round 12 — Sprint 3: historical figures (#30, #31, #32, #33; owner 2026-12-26; branch `fix/30-33-history` from 4d39a21, not committed)
| # | Spec | Deliverable | Status | Evidence |
|---|---|---|---|---|
| 90 | H-001 | Issues #30 (rates and payroll settings), #31 (deactivated workers and materials), #32 (orders as of the month), #33 (item unit); deferred #34, #35, #36 (Sprint 4), #37 (Sprint 9) | DONE | GitHub issues |
| 91 | H-001 | #30: pay fields and payroll settings in force for the month (`domain/history.ts`); every wage screen, the worker page (`workerVersions`) and the export; locked-month guard on device and server (`server/history.mjs`) | DONE | history.test 23 incl. export; server history.test 3/3; e2e 34 |
| 92 | H-001 | #31: `workersForMonth`, `itemsForMonth`; Home advances over every worker; lock eligibility counts unpaid deactivated workers | DONE | as above |
| 93 | H-001 | #32: month summary from the month's rows; order quantity, price, due date as of the month end | DONE | as above |
| 94 | H-001 | #33: unit fixed after the first movement (form, `addRecord`, server `unit_locked`) | DONE | as above |
| 95 | — | Verify | DONE | Vitest 186/186 · server 95/95 · typecheck 0 · lint 0 errors / 54 warnings · build OK (scratch) · full Playwright 91 passed, 2 skipped, then 30 and 32 with scratch builds 2/2 |
| 96 | — | Hindi and Hinglish proofreading of `i18n/history.*.ts` (#9) | TODO | |
| 97 | — | Commit, push, PR `Fixes #30, #31, #32, #33` (after #29) | DONE | PR #40 merged 2026-12-27 as f30e4e6 |
| 98 | H-001 | Resolved before review: before the first recorded version a month uses the first recorded version (end of its first day), for workers, settings and orders; a new worker joining on or before a locked month's end is refused | DONE | history.test 4 cases failed before; affected Vitest 97/97, server 36/36, e2e 03, 10, 11, 13, 34 16/16 |
| 99 | H-001 | Fallback is the actual first recorded version (earliest day, then earliest entry), for workers, settings and orders; no same-day exception | DONE | history.test 1 failed before, 22/22 after; server history.test 3/3; e2e 34 2/2 |
| 100 | — | #38 option A: e2e 03 and 10 record the previous month's rules explicitly (`setMonthRules`), assertions unchanged | DONE | e2e 03, 10, 34 8/8 (phone and desktop) |
| 101 | H-001 | Fallback months flagged (wage sheet, pay screen, month report, Excel Summary, worker page); owner-only payment (`owner_review`, device and server) | DONE | Vitest 4 failed before, 107/107 after; server history 4/4, permissions 6/6 |
| 102 | — | #39: owner-recorded payroll rules for months before setup | LATER | Sprint 8 |
| 103 | H-001 | Release blocker (review by Sol): a joining-date edit or its undo could change a locked month (daily ₹400: November ₹2,000 → ₹800); `workerSignature` now includes the joining day inside the month | DONE | Vitest 3 failed before, 32/32 after; server history 1 failed before, history + rules 12/12; e2e 34 failed before, 4/4 after (phone and desktop) |

## Round 13 — Sprints 1–3 on main and live (owner 2026-12-27)
| # | Spec | Deliverable | Status | Evidence |
|---|---|---|---|---|
| 104 | — | Merge #25, #29, #40 in order, each with green PR CI and a healthy deploy at 1erp.solutions | DONE | merges 5dfe3ce, e80e0e8 (main CI green after one rerun each, #41, #42), f30e4e6 (main `app` red twice on #42); issues #24, #26–#28, #30–#33, #38 closed |
| 105 | — | #41: e2e 20-desktop 44 px test fails intermittently on /attendance | TODO | later, its own fix |
| 106 | — | #42: `rebuild.test.ts` R2-03 scan test at the 5 s default timeout on CI; its own 15 s limit | DONE | branch `fix/42-rebuild-test-timeout`; 10/10 at 3.3 s, 5/5 at 6.9–7.2 s (one core shared 2 ways), 5/5 at 10.6–10.8 s (3 ways) |

## Round 14 — Sprint 4A: delivery integrity (#35, #44, #47; owner 2026-12-28; branch `fix/35-44-47-delivery-integrity` from 78c783a, not committed)
| # | Spec | Deliverable | Status | Evidence |
|---|---|---|---|---|
| 107 | L-001 | Sprint 4 plan decisions D1–D6 recorded; issues #44 (order below delivered), #45 (locked-month stock, investigation), #46 (server advance recovery), #47 (order undo within one push); found during the fix: #48 (undo of an entry refused in the same push), #49 (second undo of an undone entry), #50 (integrity.test fixture) | DONE | GitHub issues; docs/decisions.md L-001 |
| 108 | L-001 | #35: the server checks every delivery against the order's pending quantity (`exceeds_order`, `unknown_order`) | DONE | delivery.test 13 of 14 failed before, 14/14 after; e2e 35 two devices: 28 of 20 in PostgreSQL before, 20 of 20 after |
| 109 | L-001 | #44: order versions and order undos below the delivered quantity refused (`below_delivered`, `order_has_deliveries`) on the form, the undo sheet and the server | DONE | order-limits.test 7 of 8 failed before, 8/8 after; e2e 35 order edited to 12 with 15 delivered before, refused after |
| 110 | L-001 | #47, #48, #49: an order undo in a push brings back the previous version for the rest of the push; an undo of an entry refused in the same push is refused (`unknown_target`); a second undo changes nothing | DONE | delivery.test; probes: −1 kg and 8 of 4 before, refused after |
| 110a | — | #50: integrity.test AC4 creates the orders it delivers to (assertions unchanged) | DONE | server 111/111 |
| 111 | — | Verify: focused Vitest, server, typecheck, lint, e2e 35 on phone and desktop | DONE | Vitest 59/59 (6 files) and 77/77 (sync, db) · server 111/111 · typecheck 0 · lint 0 errors / 54 warnings (as main) · e2e 35 4/4, e2e 05, 12, 13, 34 14/14 |
| 111a | L-001 | Independent verification (REQUEST CHANGES): #49 a second undo of an undone entry in a since-locked month was refused `period_locked`; now accepted as a no-op, other checks kept | DONE | delivery.test 3 of 18 failed before, 18/18 after; integrity, rules, history, permissions, catalogue, replay 41/41; probe: 4/4 and 4/9 refused before, all accepted after, 2 undos stored, locks kept |
| 111b | — | #50 fixture: `ord-1` orders 2, so the refused 3 exceeds stock and order (stock rule first) | DONE | integrity 4/4; probe: both → `insufficient_stock`, order only → `exceeds_order` |
| 111c | — | Phone run saved 2012 for 12: Playwright two-step `fill` racing the form's seed (test interaction, B); e2e 35 waits for the stored value; older specs raised as #51 | DONE | investigation: hand-made interleaving 2012 stored in PostgreSQL; fill at once 1/10 (CPU 1×), 4/10 (6×) 2012; after waiting 20/20 correct; key press before the seed kept; e2e 35 12/12 (3 repeats) |
| 111d | — | #51: older e2e specs (28, 34) wait for the stored value before filling | TODO | its own fix |
| 112 | — | Hindi and Hinglish proofreading of the new `orders.*.ts` strings (#9) | TODO | |
| 113 | — | Independent verification, then commit, push, PR `Fixes #35, #44, #47` | TODO | owner's yes |
| 114 | L-001 | Sprint 4B: #34 stock by date; Sprint 4C: #36 and #46 advance recovery; #45 investigation | LATER | |
