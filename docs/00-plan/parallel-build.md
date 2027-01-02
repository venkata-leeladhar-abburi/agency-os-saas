# Parallel build: where each branch stopped

The founder asked for the rest of wave 1 quickly, with several agents at once, and asked to stop and remember the work twice: on 1 Jan and on 2 Jan 2027. **The five milestone branches below are pushed but not merged, not finished and not reviewed.** Delete this page when all of them are merged.

## Done

**Pull request 42 is merged** (2 Jan 2027): the workspace isolation review and its fixes, D-083. Migrations 0032 and 0033. The daily update test no longer fails between midnight and 05:30 in India.

**Before the hosted database is used again:** restore it, then apply migrations 0030 to 0033 before anyone signs in.

## Where each branch stopped

Checked on 2 Jan 2027, about 19:20. Types pass on all five. Lint, design rules, Prettier, web tests, build and browser tests were not run on the final state of any of them.

| Branch | Built | Core tests | Database tests | Still to do |
| --- | --- | --- | --- | --- |
| `feat/m16-public-pages` | Home and pricing pages, terms, privacy and refunds pages without legal text, usage analytics after consent, error reports with private data removed, browser tests for public pages, consent and critical paths | 143 pass | 212 pass | Run the new browser tests (the agent was about to run the critical paths and consent ones), all checks, look at the pages, bundle size. Say which of the 13 critical paths are covered |
| `feat/m18-automations` | Catalogue, tables, handlers, the runner with retries and waiting steps, the five-minute job, messages sent in the client's day, and the "what happens next" rules in core | 203 pass | 230 pass, 6 fail (see below) | **The whole web part:** up to 20 events when Today loads, Ready for you, Settings (Automations), "Next" on records, example mode, browser test |
| `feat/m19-retainers` | Everything up to the screens: list, new, one retainer, change price, dashboard figure, the client's plan in the portal; both data modes; search, export, audit, example removal | 166 pass | 225 pass, 6 fail (see below) | Look at every screen (light, dark, phone, desktop), browser test, all checks |
| `feat/m20-india-money` | Rules, tables, guards and functions for TDS, receipts, claims, credit notes and the GST month, with tests. Data layer for both modes, last commit part way | 181 pass, 1 fails: the notification list expects 15 kinds and there are 16 | 238 pass, 6 fail (see below) | Every screen, the PDFs, the QR code, GST export screen, example mode check, browser test |
| `feat/m21-files-questionnaires` | Rules and built-in question sets in core. Tables, access rules and functions for questionnaires, to-dos and files, last commit part way | 160 pass | 236 pass, 7 fail: the 6 below, and the settings test expects 15 notification kinds and there are 19 | Review the database part, the storage interface, both data modes, every screen, browser test |

**The 6 database tests that fail on M18 to M21** are the same ones in `accounts`, `invoices`, `leads`, `platform` (2) and `sales-docs`. Those branches have the new test setup, which gives the default grants of a hosted project, but not migration 0033 from pull request 42, which takes them away. All six pass on `main`, so they should pass once `main` is merged in. Not checked yet.

## How to carry on

1. For each branch, in this order: M16, M18, M19, M20, M21. Merge `main` in, renumber the migrations (next section), finish what is listed above, review it, run every check, open a pull request, merge when green. One at a time.
2. Resume an agent with one branch and its row above. Each branch's worktree is in `.claude/worktrees/` on the founder's Mac; anywhere else, check out the pushed branch.

## Merging the branches

- **M18, M19, M20 and M21 each have migrations 0032 and 0033, and so does `main` now.** After merging `main` in: keep `main`'s journal and snapshots, delete the branch's generated table migration and make it again (`pnpm --filter @agency-os/db generate --name <name>`), then add its hand-written `_rls` file again under the next number (`generate --custom --name <name>_rls`).
- **Every new table needs** its `workspace_refs` trigger (`same_workspace()`) for each reference to another workspace table, and explicit grants for tables and functions, including functions used in access rules. `packages/db/test/record-guards.test.ts` reads the catalogue and names what is missing.
- **Functions replaced:** M19 replaces `remove_example_data()`; M20 replaces `apply_payment()`. M20's new amounts on invoices may need adding to `guard_invoice_paid()` (0033).
- **Notification kinds:** M18, M20 and M21 each add some, and two tests count them. Add them together when merging.
- **Join to the automations,** one catalogue entry and one handler each: 28 (`retainerPeriodsDue`, `draftRetainerInvoice` in M19), 25, 26, 27 and 29 (M20), 11 and 12 (M21).

## Assumptions to confirm

- **TDS rates and sections** (`packages/core/src/tds.ts`) are marked as awaiting the chartered accountant (question 10).
- M20 adds two small packages: `uqr` (draws the QR code) and `jsqr` (reads it back, in tests only).
- The built-in questionnaires (`packages/core/src/questionnaire-templates.ts`, M21) are new wording for the founder to read.

## Not started

`docs/production-readiness`: the 111-item checklist into `docs/PRODUCTION-READINESS.md`, after M16.

## Working with several agents

- One agent per branch, each in its own worktree, committing after every working piece. Six at once used up a five-hour usage limit on 1 Jan.
- New code in new files; small edits to shared ones (`example-store.ts`, `types.ts`, `export.ts`, `nav.ts`). Agents don't edit `docs/00-plan`, push or merge; one coordinator does.
- One Postgres for all, on a spare port, with `TEST_DATABASE_URL` set. Tests make and drop their own databases. Without Docker, the npm package `@embedded-postgres/darwin-x64` (17.10.0-beta.17) holds the programs: run its `scripts/hydrate-symlinks.js`, then `initdb` and `pg_ctl`, with 400 connections.
- Give each agent 2 test workers, and queue builds and browser runs, or the Mac slows to a crawl.
- Each agent reports: what works in both modes, exact test results, functions replaced, decisions, new wording, and what it did not check.
