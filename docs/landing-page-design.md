# 1ERP landing page: design (draft for approval)

Status: **draft, 2026-11-29. Not approved, nothing built.** On approval this becomes SPEC-M19 in SPECS.md and tasks in TASKS.md (AGENTS.md rule b). Product.md does not list a landing page, so the owner's approval of this doc is the scope decision.

Process and rules come from `Chardi-Prototype-HANDOVER.md` (design, approve, plan, build, check in a real browser, publish only on an explicit "yes"). Structure inspiration: https://www.modern-tek.com (a Bhadohi agency selling Carpet ERP). We copy its page structure, not its claims.

## 1. Goal
A public front page for 1ERP so a stranger understands what it is, sees the real product, and can ask for a demo. Today `/` is the app itself (login or the logged-in Home), so a visitor has nowhere to land.

Not a Phase 2 deliverable. No sign-up, no pricing, no proof from partners.

## 2. Owner decisions so far (2026-11-29)
1. Name on the page: **1ERP**.
2. Audience: **multi-industry platform**. The 40 conversations were carpet, but the product is now multi-tenant (SPEC-M18). Carpet is the deepest pack; bags is the second.
3. Location: **same app, at `/`**.
4. Not for Phase 2: **no testimonials, logos or counters**.
5. Pricing: **not shown**. Call to action is "Request a demo" on WhatsApp.

Assumed, needs a yes or no:
6. Languages: Hindi default, Hinglish and English switch, same as the app. All copy in i18n dictionaries, Hindi flagged for proofreading.
7. Scope: one home page now. Glossary, guides and other pages later.

## 3. Routing (small change)
- Landing at `/`. A visitor with a stored session is sent to the app home, so the 365-day login is untouched.
- App home moves from `/` to `/home`. The other app routes (`/workers`, `/wages` and so on) do not move.
- Four places reference the old home: `LoginPage.tsx` navigate, two entries in `nav-items.ts`, and `start_url` in `vite.config.ts`.
- Offline data is stored per address, not per path, so no phone loses data. An already-installed PWA keeps `start_url: '/'` and lands on the landing page until reinstalled, then redirects to `/home` if logged in.
- The landing code is lazy-loaded so it adds nothing to the app bundle.
- "Log in" goes to `/login`. There is no "Sign up": organisations are created by the founders only (SPEC-M18), so the honest action is "Request a demo".

## 4. Page structure (modelled on Modern Tek's sections)
| # | Section | Content |
|---|---|---|
| 1 | Header | 1ERP mark, language switch, "Log in", "Request a demo" |
| 2 | Hero | One plain line on what it does, a product screenshot, "Request a demo" |
| 3 | The problem | Paper registers and Excel: wage disputes, untracked advances, no view of stock or orders. Wording from the 40 conversations, no numbers |
| 4 | Modules | Attendance, wages and slips, advances, raw material stock, buyer orders, finished goods catalogue. Each with one real screen |
| 5 | A month in 1ERP | Attendance, advances, wage calculation, owner override with reason, A4 slip, month lock |
| 6 | Owner and munshi | Owner sees and edits everything; owner decides what the munshi may do; hidden prices are removed by the server |
| 7 | Works where you work | Offline first, phone and PC, Hindi, Hinglish, English, worker's own page by WhatsApp link |
| 8 | Industries | Carpet (built). Bags (pack built, setup in progress). "More with partners" |
| 9 | How we start | Founders set up your unit, the owner gets an invite link, workers added, first month |
| 10 | FAQ | Offline? Who sees wages? Can we change a calculated wage? Who owns the data? How do we start? |
| 11 | Final call to action and footer | "Request a demo" on WhatsApp, "Log in" |

Modern Tek sections we deliberately leave out: years-of-experience and happy-client counters, awards, testimonials, portfolio logos, "best company" copy. Handover rules 1 and 2 forbid them without evidence and written approval.

## 5. What the page may claim (live features only)
Checked against product.md section 8 (Built items).
- Attendance with Present, Half, Absent; piece counts for per-piece workers.
- Wages: monthly, daily and per-piece; advances recovered up to what remains of the pay; each figure shows how it was calculated.
- Owner overrides a calculated wage line before payment, with a reason, kept in the history.
- Off-day policy and overtime are owner settings.
- A4 wage slip with sections the owner chooses.
- Month lock; append-only history with who changed what.
- Raw material stock with ledger and low-stock flag; buyer orders with New, In production, Finished, Delivered; finished goods catalogue with photos.
- Operator permissions; what the owner hides is removed by the server.
- Worker's own page through a WhatsApp link.
- Excel export. Offline entry and later sync. Three languages.

Never claimed: invoicing or GST, payment gateway, AI, barcodes, multi-branch, native apps, CSV export or import, a "see wages" toggle, "only on 1ERP" or "no rival has", competitor names, savings or time-saved numbers, customer counts, any customer name.

## 6. Honesty rules (from the handover, adapted)
1. No invented numbers, results or testimonials.
2. Screens are the demo unit's fictional data (Ideal Carpet (Demo), Kanpur Bags (Demo)), each with a visible "Demo data" label.
3. Bags is described as "pack built, partner setup in progress" until a partner confirms in writing.
4. The default off-day policy is Provisional (product.md 8.3), so the page says "you choose the off-day policy", not "Sundays are paid".
5. Say what it does not do (no invoicing or GST) in the FAQ.

## 7. Visual direction
Reuse the existing "Loom and register" tokens (SPEC-M17, `app/src/index.css`): undyed-wool neutrals, one indigo `#2f3f91`, turmeric accent, Eczar for headings, Mukta for body, the pixel-diamond mark from `favicon.svg`, light and dark. The landing page and the app should look like one product. Use the unslop skill's checklist at build time (no gradients, glows, emoji labels or uneven spacing).

From the handover: one page width (max 90rem, padding 20px phone to 80px wide), text at least 12px, contrast at least 4.5:1 in both themes, tap targets at least 44px, one `h1` and ordered headings, content visible before any animation, no-motion fallback, motion limited to position, size and opacity (cubic-bezier(0.22,1,0.36,1), about 600ms).

## 8. Tests (written first)
- Copy rules over the landing dictionaries in all three languages: no em dashes, no ampersands in prose, none of: robust, leverage, synergy, seamless, cutting-edge, innovative, revolutionary, game-changing, effortless, AI-powered.
- Deny list: no competitor names, no "Only on", no real customer or partner names, no digits in short feature lines.
- Routing: `/` shows the landing page without a session and redirects to `/home` with one; `/login`, `/setup` and `/admin` still work.
- Playwright at 390, 1024, 1440, 1920 in light and dark: no horizontal scroll, axe clean, the "Request a demo" button opens the WhatsApp link.
- Existing suites (server, Vitest, Playwright, typecheck, lint, build) stay green.

## 9. Open items
- **WhatsApp number** for "Request a demo" and the pre-filled message text. Needed before build.
- **Demo screenshots**: capture from the seeded demo unit, in all three languages. Needs the demo unit to be running.
- **Hindi copy** needs human proofreading.
- **Search visibility**: a Vite single-page app is rendered by JavaScript. Add title, description and social-share tags now; prerendering later only if search traffic matters.
- **Domain**: done 2026-12-01, the site is at https://1erp.solutions. Phones that used the `onrender.com` address sync there once, then join again on the new address (offline data is per address; README, Deploy).

## 10. Build plan (after approval)
1. Foundation: route change, landing shell, i18n dictionary files, the copy-rules test.
2. Sections in parallel, each in its own file (hero and header; problem and modules; month and roles; industries, FAQ and footer).
3. Run all tests, real build, open every width and theme.
4. Independent review, fix findings.
5. You look at it locally. Publish only on your explicit "yes".
