# 1ERP

**Attendance, wages, stock and orders for small manufacturing units, in Hindi, Hinglish and English. It works on a phone and without internet.**

[![CI](https://github.com/Iampranjaldubey/BunkarOS/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Iampranjaldubey/BunkarOS/actions/workflows/ci.yml)

**Live: [1erp.solutions](https://1erp.solutions)**

![1ERP landing page](docs/screenshots/landing-1440.jpg)

Small units still run on paper registers and Excel: wages are disputed, advances (peshgi) go untracked, nobody knows the raw material in stock, and orders live in the owner's memory. 1ERP puts the daily work of the owner and the supervisor (munshi) in one register that is fast enough to use on the shop floor.

**Status:** pilot stage. It is invite only: the founders create each organisation and invite its owner. There is no public sign-up.

## What it does

| Area | What you can do |
|---|---|
| **Workers and attendance** | One screen for the whole shop: present, half or absent, "all present", piece counts for piece-rate workers. Paid Sundays and holidays follow a setting the owner chooses. |
| **Advances and wages** | Monthly, daily and per-piece pay. Advances are recovered from the wage. The owner can change any calculated line with a reason, and the history keeps both values. Printable A4 wage slips. The owner locks a month. |
| **Stock** | Raw material in, out and adjustments, with a live balance, a monthly ledger and low-stock flags. Photos are required for large purchases. |
| **Orders and catalogue** | Buyer orders with stages (New, In production, Finished, Delivered), due dates and partial deliveries. A catalogue of finished goods with photos, design and size, reserved or delivered against an order. |
| **Reports** | Month report, entry log with who changed what, and Excel export. |
| **Worker's own page** | Each worker sees their month, advances and pay history from a WhatsApp link. No login. |
| **Roles** | The owner sees and edits everything. Operators get only what the owner allows, and the server removes the rest from what it sends. |

**Industry packs.** The platform is the same for every unit. A pack gives a trade its own words, jobs and sizes. Carpet and bags exist today. Setup and login are themed by trade.

## How it works

- **Offline first.** Every entry is saved on the phone (IndexedDB) and sent to the server when there is a connection.
- **Append-only history.** Nothing is updated or deleted. An edit adds a new version and a correction is a reversal, so the owner always sees who wrote what, when, and the old value.
- **The server decides.** It checks the author, owner-only record types, locked months, duplicate wage payments and wage arithmetic. Each request runs under Postgres row-level security.
- **No rounding drift.** Money is in whole paise and quantities in whole thousandths (grams for kg). Days are `YYYY-MM-DD` in Asia/Kolkata.

## Stack

| Part | Technology |
|---|---|
| `app/` | React 19, Vite 8, TypeScript, Tailwind v4, Dexie (IndexedDB), service worker (PWA) |
| `server/` | Node 24, `pg`, Postgres 16. It serves the built app and `/api`. |
| Tests | Vitest (domain logic), `node --test` (server), Playwright (phone 390×844 and desktop 1440) |
| CI | GitHub Actions: `app`, `server` and `e2e` must pass before anything reaches `main` |

## Run locally

You need Node 24 and Docker.

```bash
docker compose up -d db                                         # Postgres 16 on :5432 (bunkar/bunkar)
cd server && npm ci && ADMIN_KEYS="dev:<long-random-key>" npm start  # API on http://localhost:8791
cd app && npm ci && npm run dev                                 # app on http://localhost:5174 (proxies /api to :8791)
```

Organisations are created by the founders. Open **http://localhost:5174/admin**, sign in with the name and key from `ADMIN_KEYS`, choose **New organisation** (business, industry, modules, owner) and send the owner the invite link or 8-character code. The owner opens `/join/<link>` (or types the code on `/setup`) and sets a 4-digit PIN. Staff are added in Settings. A second phone joins with the unit code and key from Settings. Creating a unit without an invite is refused.

### Demo data

```bash
cd server && SEED_ADMIN="dev:<long-random-key>" node seed-demo.mjs                  # carpet demo unit
cd server && SEED_ADMIN="dev:<long-random-key>" node seed-demo.mjs --industry bags  # bags demo unit
```

Each run prints the unit code, key and PIN 1234.

## Tests

```bash
cd app && npm run typecheck && npm test      # tsc + Vitest (attendance, wage, stock, orders, export)
cd server && npm test                        # node --test on a throwaway Postgres schema
cd app && npm run test:e2e                   # Playwright, starts its own servers
```

The Playwright suite uses ports 5174 and 8795. While it runs, start the dev app on another port (`npx vite --port 5175`).

## Deploy

The site runs on Render at **https://1erp.solutions** (a custom domain on the Render service). `http://` and `www.` redirect to it. The Render address `https://bunkar-demo.onrender.com` still works.

`render.yaml` defines one web service that builds the app and runs the server. The database is on Neon. Every merge into `main` redeploys the site. Full steps: [`docs/deploy.md`](docs/deploy.md). An Oracle Cloud alternative is in [`docs/DEPLOY-OCI.md`](docs/DEPLOY-OCI.md).

Seed the live site with a founder key from `ADMIN_KEYS`:

```bash
cd server
SEED_ADMIN="name:key" BASE=https://1erp.solutions node seed-demo.mjs                  # carpet
SEED_ADMIN="name:key" BASE=https://1erp.solutions node seed-demo.mjs --industry bags  # bags
```

**Environment variables**

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | The Neon address, entered by hand |
| `ADMIN_KEYS` | Founder names and keys, `name:key,name:key`, entered by hand. Without it the admin login answers 403 and no organisation can be created. |
| `BUNKAR_SECRET` | Signs tokens. Render generates it. Changing it logs everyone out. (The code still uses the old project name, Bunkar.) |
| `TRUST_PROXY` | `1` on Render |
| `NODE_VERSION` | `24` |
| `PORT` | Render sets it |

**Moving a phone from the old address.** A phone keeps its offline entries per web address, so `1erp.solutions` starts empty on a phone that used `bunkar-demo.onrender.com`. On that phone, open the old address once while online and wait for "सिंक हो गया" so nothing is left unsent. Then open https://1erp.solutions and join again with the unit code and key from Settings (or a new invite). The data on the server is shared, so nothing is lost.

## Worker's own page

- **Link (normal way).** The owner or munshi opens the worker, taps "लिंक भेजें", checks the WhatsApp preview and sends it. The worker taps the link once and the page is remembered on that phone (`/w`). "लिंक बंद करें" cancels it.
- **Shop code (fallback).** The worker opens `/w/join`, enters the 6-digit shop code (in Settings), taps their name and enters the 4-digit worker code shown on their worker page.

The page never shows login vocabulary. "यह मेरा फ़ोन नहीं है" in the profile makes the phone forget it. Owner and staff logins last a year unless they log out.

## Founders' console

`/admin` is the founders' console: every organisation with its industry, status and this month's use; create an organisation and invite its owner; switch modules; pause or resume; and a log of every founder action. Founders see usage only, never an organisation's workers, wages, stock or entries.

```bash
ADMIN_KEYS="name:<long-random-key>,name:<long-random-key>" node index.mjs   # locally, from server/
```

Admin tokens are separate from unit logins and can never write a unit's records. Unit requests run as the limited Postgres role `bunkar_app`, which is created at start-up when the database user may create roles.

## Repository

```
app/        the PWA (src/landing, src/app, src/features, src/domain, src/industries, src/i18n)
server/     API, rules, auth, seed script and tests
docs/       architecture, deploy guides, decisions, wage examples, audit
SPECS.md    specifications and decisions
TASKS.md    task board
WATCHINGLOGS.md   log of every meaningful step
```

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md): how the code is built and which rules the server enforces
- [`docs/decisions.md`](docs/decisions.md): decisions and why
- [`docs/wage-examples.md`](docs/wage-examples.md): worked wage examples
- [`SPECS.md`](SPECS.md): what each feature must do

## Contributing

Nothing goes into `main` directly. Raise a problem as a GitHub issue first (what is wrong, where, how to see it, what "fixed" looks like). Fix it on its own branch and open a pull request that says `Fixes #<number>`. A pull request is merged only when `app`, `server` and `e2e` are all green. The full rules are in [`AGENTS.md`](AGENTS.md).

## Contact

To ask about 1ERP for your unit, use **Contact us** on [1erp.solutions](https://1erp.solutions).
