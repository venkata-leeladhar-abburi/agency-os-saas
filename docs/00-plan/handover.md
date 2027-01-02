# Handover: everything a new session needs

Read this first. It says what Agency OS is, what is built, what isn't, what to build next and how to carry on. It is written so that **any Claude account, on any computer, can continue** with no memory of earlier chats. The repository is the only shared memory: if it isn't written here or in a file this page links to, the next session won't know it.

**Last updated:** 2 Jan 2027 · **Now building:** stopped part way through M16 and M18 to M21; read `parallel-build.md` next · **Next gate:** G3 (beta ready)

## The product in five lines

Agency OS is one platform for agencies and freelancers: get found, win the work, deliver, get paid, hand over. India first (GST, TDS, UPI, WhatsApp, ₹) and built for clients abroad too. The promise is **enter it once and the next step is ready**. Simple comes first: plain words, few settings, automations as switches. Built by One Stop Solutions, which runs its own agency on it.

## Start a session

1. Read this page, then `progress.md` (latest entry), then the milestone you're on in `build-specs.md`.
2. `git fetch`, then look at open pull requests (`gh pr list`) before starting anything: the newest work may be on a branch, not on `main`.
3. Check `open-questions.md` for new answers from the founder.
4. Work on one milestone, on its own branch (`feat/m17-carry-forward`), in small tested commits.
5. Before stopping, even mid-milestone: commit, push, and update "Where we are" below and `progress.md`. **Unpushed work is lost to the next account.**

### Say this to start in a new account

> Read docs/00-plan/handover.md and continue building from where it says we are.

### On a new computer

| Need | How |
| --- | --- |
| Node 22 and pnpm 10.28 | `.nvmrc`; `corepack enable`. Newer Node works with a warning, but CI uses 22 |
| Packages | `pnpm install --frozen-lockfile` (about 223 MB) |
| A test database | Any Postgres 16+ with ICU. Set `TEST_DATABASE_URL` (default `postgresql://postgres:postgres@localhost:5432/postgres`). Without one, only the database tests fail; CI always runs them |
| See the app with no keys | `EXAMPLE_MODE=true pnpm --filter @agency-os/web dev`, then open `/w/one-stop` |
| All checks | `pnpm check`, then `pnpm build` |
| Keys | Names only in `apps/web/.env.example`; steps in `../04-engineering/environments-and-deploy.md`. Never in the repo or the chat |

## Which file holds what

| Question | File |
| --- | --- |
| What to build, in what order, and when it's done | `build-plan.md` |
| Exactly how to build each remaining milestone | `build-specs.md` |
| How the parts trigger each other (34 automations) | `../02-product/automations.md` |
| What the core must do, with acceptance criteria | `../02-product/prd-mvp.md`; status of each in `gate-g3.md` |
| Built-in templates, wording, limits | `../02-product/defaults-and-content.md` |
| Who may see and do what | `../02-product/information-architecture.md`, `packages/core/src/permissions.ts` |
| Tables, tax rules, access rules | `../04-engineering/data-model.md` |
| How the code is organised and written | `../04-engineering/architecture.md`, `conventions.md`, `testing.md` |
| Look, wording, usability rules | `../03-design/` and `design/showcase.html` |
| Why something is the way it is | `decisions.md` (D-001 onward) |
| What only the founder can answer | `open-questions.md` |
| What the market does | `../01-research/market-teardown-2026-12.md` |

## What is built

Checked against the code on 31 Dec 2026. Each part has its database tables, access rules, screens and tests, and works in example mode and on the database. "Waits" means the code is there and needs a key or an account.

| Part | Works now | Waits or missing |
| --- | --- | --- |
| Accounts | Email link sign-in, workspace setup, invitations, six roles, workspace switcher, sign out everywhere | Google and phone sign-in need providers; two-factor is built but switched off until checked on Supabase |
| App shell | Sidebar per role, search and commands, notifications, settings, audit log, data export (CSV and JSON), plans and limits, light and dark | Paying for a plan (Razorpay) |
| Onboarding | Setup checklist from real records; example data loaded and removed in one click | |
| Leads | Board, table, stages, notes, follow-ups, lost reasons, filters, saved views, CSV in and out, public enquiry form | |
| Quotes and proposals | Quote builder with GST and a payment schedule, proposal from a template, public link, view count, sign with an emailed code, decline, ask a question, PDFs | Code emails (Resend); stored PDFs (Storage). |
| Clients | Records, contacts, GSTIN, portal invitation; a signed proposal makes the client | Files (Storage) |
| Projects | Started from a client's quote or a signed proposal with everything filled in; a billing plan with one invoice per part; seven-phase or blank template, checklists, sign-offs that can't be skipped, messages with the client | Saving your own template has no screen yet |
| Tasks and team | Board, table, calendar, my tasks, subtasks, comments, mentions, daily updates | Attachments; tasks without a project (M25) |
| Invoices | From a part of the billing plan or a quote; delete a draft, cancel an unpaid invoice; GST, export under LUT, bill of supply, any currency, yearly numbering without gaps, part payments, pay link, reminders, PDFs | Paying online (Razorpay); proforma isn't built; TDS, receipts, credit notes (M20) |
| Client portal | Projects, sign-offs, invoices, messages, guides, account, agency colours; no password | Logo (Storage) |
| Dashboard and Today | Money, pipeline, win rate, projects at risk, team load, today's list, daily digest | |
| Knowledge base | Folders, nine kinds of item, private, team or client visibility, client guides | Files (Storage) |
| Jobs and email | Outbox, sending, invoice reminders at 08:00, daily digest | Resend and Inngest keys |

**Not built, and it had no milestone until now** (added to M16): the public home page is a placeholder; pricing, terms, privacy and refund pages don't exist; error tracking (Sentry) and usage analytics (PostHog) are planned but not in the code; the interface text isn't in translation files, though `conventions.md` asks for it.

## What needs to be built

Details for each are in `build-specs.md`.

| Order | Milestone | Status |
| --- | --- | --- |
| 1 | **M17** Carry everything forward | **Built**, merged (pull request 39) |
| 2 | M18 Automations | Started, `feat/m18-automations`: database and jobs built, no screens |
| 3 | M19 Retainers and recurring invoices | Started, `feat/m19-retainers`: screens built, not reviewed or browser tested |
| 4 | M20 India money: TDS, receipts, credit notes, GST export, UPI QR | Started, `feat/m20-india-money`: database built, no screens |
| 5 | M21 Files, questionnaires, client to-dos | Started, `feat/m21-files-questionnaires`: rules and database, no screens; files need Storage |
| 6 | M16 Hardening and public pages, then **gate G3**: the beta opens | Partly done; public pages, consent, analytics and error reports on `feat/m16-public-pages`, not reviewed |
| 7 to 15 | M22 Requests and changes · M23 Meetings · M24 Time, costs, profit · M25 Tasks that run themselves · M26 Documents · M27 Renewals and care plans · M28 Feedback on the work · M29 Handoff · M30 People | Not started |
| 16 to 21 | M31 AI drafts · M32 AI connector and API · M33 WhatsApp · M34 Leads from everywhere · M35 On the phone, own domain · M36 The next client, then **gate G4**: launch | Not started |
| After launch | Marketplace, team chat, Gantt and whiteboard, native apps, e-invoicing, accounting sync, public knowledge site | Later |

## Waiting on the founder

| What | Blocks | Question |
| --- | --- | --- |
| Resend, Inngest, Supabase Storage, Razorpay test keys | Every email, scheduled job, upload and online payment | 7, 8 |
| `LINK_SIGNING_SECRET` in each environment | Issuing invoices and sending proposals on the database | 17 |
| A chartered accountant, a lawyer | Gate G3 | 10, 11 |
| Prices; what must be ready for launch | G3, G4 | 25, 26 |
| Product name and domain; beta agencies | G3 | 2, 15 |

## Where we are

Update this at the end of every session.

- **2 Jan 2027: stopped again at the founder's request.** The isolation fixes are merged (pull request 42, D-083). Five agents took M16 and M18 to M21 further; every branch is pushed, types pass, none is reviewed or merged. **`parallel-build.md` has the state of each, what is left and how to merge.**
- **1 Jan 2027: stopped at the founder's request, part way through.** They had asked for the next milestones quickly with several agents, which also answers "ask before starting M18". M16, M18, M19 and M20 are on their own pushed branches; M21 and the readiness check hadn't produced anything yet. **`parallel-build.md` says how far each got, what to do first and the merge order.** `main` is unchanged since M17.
- **31 Dec 2026:** the founder told us to start building after planning. The plan (pull request 37), M17 (39) and the dependency fixes (38) are merged into `main`. M17 has tests in both modes and a browser run on phone and desktop.
- **The hosted database is not reachable (31 Dec 2026).** The Supabase project's address no longer exists, so it is paused or deleted, and the live site's `/api/health` answers 503. The founder needs to open Supabase and restore it, or create a new project and update the keys.
- **Then, before M17 works there:** apply migrations 0030 to 0033 (the "Migrate database" workflow).
- **Fixed on `feat/m16-public-pages`, not merged:** text copied out of our PDFs loses letters in "ff", "fi" and "fl".

## Things that will catch you out

- **Two modes.** Every screen reads either the example store (`apps/web/lib/data/example-store.ts`) or the database (`apps/web/lib/data/db/`). A feature isn't done until both work.
- **What was signed is hashed.** `snapshot()` in `packages/db/src/sales-docs.ts` is what the client signs. Adding a key to it breaks proposals already sent, so add new keys only when they have a value.
- **The database guards its own rules.** Issued invoices, payments, signed proposals and sign-off order are protected by triggers in the hand-written `*_rls.sql` migrations. A new column on those tables needs adding to its guard.
- **Migrations come in pairs:** the tables (made by Drizzle, `pnpm --filter @agency-os/db generate`), then access rules by hand. The dev database has 0000 to 0029; 0030 to 0033 still need applying.
- **New table or function?** It needs a `workspace_refs` trigger for its references and its own grants (migration 0033); `record-guards.test.ts` says what is missing.
- **New permission or table?** Also add it to the data export, search, audit log, example data and the cross-tenant tests.
- **Sales documents are always 18% GST in the forms** (`checkLines` in `apps/web/lib/forms.ts`), though the tables hold any rate.
- **CI stops at the dependency audit first.** When a new advisory is published, every pull request goes red before a single test runs. Fix it on its own branch.
- **`next build` can stop after it has compiled,** with "Your version of Next.js is affected by a known security vulnerability". Update Next.js on its own branch (last done 31 Dec 2026, to 16.4.5).
- **M17's browser test needs example mode:** `EXAMPLE_MODE=true pnpm --filter @agency-os/web exec playwright test e2e/carry-forward.spec.ts` (add `SKIP_BUILD=1` after a build). It changes the example data, so use a fresh server each time.
- **A form with a controlled select or checkbox forgets it after a failed save,** because React resets the form. Stop the reset, as `quote-editor.tsx` does. Not checked yet: new client, workspace setup and lead import.
- **Stale branches.** `claude/*` and `feat/m07`, `m13`, `m14`, `m15` on GitHub are older versions of work already on `main`. Don't build on them. Pull request 16 (a view per role from the home page) is still open.
- **Never describe a feature as coming from another product,** in code, docs for users or the interface.
