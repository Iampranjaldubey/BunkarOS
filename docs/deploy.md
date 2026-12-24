# Free demo deployment: Render + Neon

Temporary setup for pitches and a few trial customers. It costs nothing and needs no card. Do not add a card to either service, so that nothing can be billed.

| Part | Service | Free limit |
|---|---|---|
| App + API | Render free web service (`render.yaml`), Singapore | 750 hours a month; sleeps after 15 idle minutes, about a minute to wake |
| Database | Neon free plan, Postgres 16, Singapore | 1 GB storage, 100 CU-hours a month; compute stops until next month if used up |

Render says free instances are not for production. Move to paid plans before charging customers.

## Set up

1. **Neon:** create a project with Postgres 16 in `aws-ap-southeast-1`, and cap autoscaling at 0.25 CU.
2. **Connection address:** in **Connect**, turn **Connection pooling** off, so the host has no `-pooler`. The app sets its role through connection options, which the pooler does not support. Replace everything after `?` with `sslmode=verify-full`.
3. **Admin keys:** make one per founder, in the form `name:key,name:key`, with `openssl rand -hex 24` for each key.
4. **Render:** New → Blueprint → this repo, branch `main`. Every push to `main` redeploys the site. Enter `DATABASE_URL` and `ADMIN_KEYS` when asked. Render generates `BUNKAR_SECRET`; keep it, because changing it logs everyone out.
5. **Check the deploy log** for `Row-level security mode: role`. Any other value means organisations are less strictly separated, so do not add customers until it is fixed.

Founders sign in at `/admin`. Keep admin keys out of chat and out of the repo.

## Demo data

```bash
cd server
SEED_ADMIN="name:key" BASE=https://1erp.solutions node seed-demo.mjs                 # carpet
SEED_ADMIN="name:key" BASE=https://1erp.solutions node seed-demo.mjs --industry bags # bags
```

Each run prints the unit code, key and PIN (1234). Keep these private. Organisations cannot be deleted in the console, so run this once.

## Back up and restore

Neon's free restore history is only 6 hours. Take a backup every week and before any risky change, and keep the files in a private folder. They contain wage and worker data. `pg_dump` must be version 16 or newer.

```bash
umask 077
export PGSSLROOTCERT=system   # psql, pg_dump and pg_restore need this for sslmode=verify-full
pg_dump "$DATABASE_URL" -Fc -f "bunkar-$(date +%F).dump"                                          # back up
pg_restore --no-owner --no-privileges -d "$TARGET_DATABASE_URL" bunkar-YYYY-MM-DD.dump            # restore
```

Restore into an empty database or a new Neon branch, never over live data without a fresh backup. Start the server on it once afterwards, because startup recreates the role and its permissions.

## Before a pitch

1. Open the site 2-3 minutes early, because it may be asleep.
2. Log in to the demo unit and check that it shows **synced**.
3. Check Neon usage: CU-hours and storage.
4. Have the phone's installed app open too, in case the venue's internet is poor.

## Releasing a version that changes the sync protocol

The server refuses sync from app versions that are too old (HTTP 426). From #24 round 4 the app shows "Update needed" and an Update button when that happens. Versions released before it, including the one live before #24, cannot show that notice: they only show unsent entries waiting.

1. Before the release, send every unit owner a short message (for example on WhatsApp): "We are updating 1ERP today. Afterwards, open the app once while online and reload the page (or close and open it again). Your saved entries stay on the phone and are sent after the update." Never ask users to clear browser data or reinstall the app; that would delete unsent entries.
2. Deploy so that the old and new servers never run at the same time on the same database: suspend the service, deploy, check `/api/health`, resume.
3. After the release, check the founders' console for units whose devices have not synced, and contact those owners.

## Limits to watch

- **Neon CU-hours:** each open phone syncs every 30 seconds and can keep the database awake. At 0.25 CU, 10 hours a day uses about 75 CU-hours a month. Act at 60.
- **Storage:** photos live in the database, at up to about 300 KB each.
- **Render:** a restart can happen at any time. If a monthly limit is reached, the service stops until the next month.

Tell trial customers this is a trial.

## Domain

The site is at **https://1erp.solutions** (added in Render → the service → Settings → Custom Domains, 2026-12-01). Render issues and renews the HTTPS certificate; `http://` and `www.` redirect to the bare domain. The Render address `https://bunkar-demo.onrender.com` still serves the same app and database.

**Moving a phone from the old address.** Each phone keeps its offline entries per web address, so `1erp.solutions` starts empty on a phone that used `bunkar-demo.onrender.com`. On that phone: open the old address once while online and wait for "सिंक हो गया", so nothing is left unsent; then open https://1erp.solutions and join again with the unit code and key from Settings (or a new invite). The data on the server is shared, so nothing is lost. Keep the old address working until every phone has moved.
