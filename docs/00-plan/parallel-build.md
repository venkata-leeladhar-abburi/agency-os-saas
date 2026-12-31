# Parallel build: where each branch stopped

On 31 Dec 2026 the founder asked for the next milestones quickly, with several agents at once. On 1 Jan 2027 they asked to stop and remember the work. **Nothing below is merged or finished.** Each part is on its own pushed branch, made from `main` at `a936257`. Delete this page when all of them are merged.

## Do this first

**Finish the workspace isolation review and land its fixes on their own branch, before merging any branch below and before the hosted database is restored.** This repository is public, so the findings aren't here: they are in the founder's private notes on their Mac (Claude's memory for this project). In another account, ask the founder for them, or run the review again.

## Where each branch stopped

Checked on 1 Jan 2027: core and database tests pass on M18, M19 and M20. None has been reviewed line by line, and none has had `pnpm check` or `pnpm build`.

| Branch | Built | Still to do |
| --- | --- | --- |
| `feat/m18-automations` | The catalogue and `plan()` in core, with tests. Tables, access rules and triggers that write events. Handlers for automations 3, 4, 5, 8, 9, 10, 13, 15, 16, 17 (`packages/db/src/automations/handlers.ts`), **untested** | Fix 2 type errors (the `automation.update` notification kind isn't in core yet). The runner, retries and "only once" tests, the morning job, up to 20 events when Today loads, Ready for you, Settings, example mode, browser test |
| `feat/m19-retainers` | Rules in core and everything in the database: a year of billing days, two jobs at once, roles and other workspaces are tested | Type errors in `apps/web` (search and `exists.ts` don't know retainers yet). Every screen, example mode, dashboard figure, portal, data export, browser test |
| `feat/m20-india-money` | Rules in core with tests: settling, TDS, claims, credit notes, UPI link, GST export. Tables and guards; the older database tests still pass | Type error: the invoice page doesn't know the `paused` reminder state. **Tests for the new guards.** The functions in `packages/db/src`, every screen, PDFs, QR code, export screen, example mode, browser test |
| `feat/m16-public-pages` | Three fixes with tests: letters lost when copying from PDFs, choices lost after a failed save, Today greeting the wrong person. Home and pricing pages, first version, types pass | Review the pages for look, wording and accessibility. Sentry and PostHog (not started). Legal pages wait for the lawyer |
| `feat/m21-files-questionnaires` | Nothing | All of it: questionnaires and client to-dos first, files second (they wait for Storage) |
| `docs/production-readiness` | Nothing in the repository | The 111-item checklist into `docs/PRODUCTION-READINESS.md`, and browser tests for the critical paths that have none |

## Merge order

1. The isolation fixes, then M16, M18, M19, M20, M21. One pull request each.
2. **M18, M19 and M20 each have migrations 0032 and 0033.** After merging `main` into the next branch: keep `main`'s journal and snapshots, delete the branch's generated table migration and make it again (`pnpm --filter @agency-os/db generate --name <name>`), then add its hand-written `_rls` file again under the next number (`generate --custom --name <name>_rls`).
3. **Functions replaced:** M19 replaces `remove_example_data()`; M20 replaces `apply_payment()`. If the isolation fixes change them too, join the two versions by hand.
4. **Join to the automations,** one catalogue entry and one handler each: 28 (`retainerPeriodsDue`, `draftRetainerInvoice` in M19), 25, 26, 27 and 29 (M20), 11 and 12 (M21).

## Assumptions to confirm

- **TDS rates and sections** (`packages/core/src/tds.ts`) are marked as awaiting the chartered accountant (question 10). The government pages refused automated reading, so they rest on search results and commentary.
- M20 adds two small packages: `uqr` (draws the QR code) and `jsqr` (reads it back, in tests only).

## Found on the way

- **A test that fails between midnight and 05:30 in India,** on `main` too: "keeps one daily update per person a day" in `apps/web/lib/data/db/team.db.test.ts` takes today's date in UTC. Use the workspace's date in the test.

## Working with several agents

- One agent per branch, each in its own worktree, committing after every working piece. Six at once used up a five-hour usage limit.
- One generated table migration and one hand-written one per branch. New code in new files; small edits to shared ones (`example-store.ts`, `types.ts`, `export.ts`, `nav.ts`). Agents don't edit `docs/00-plan`, push or merge; one coordinator does.
- One Postgres for all, on a spare port, with `TEST_DATABASE_URL` set. Tests make and drop their own databases. Without Docker, the npm package `@embedded-postgres/darwin-x64` holds the programs; allow 400 connections.
- Each agent reports: what works in both modes, exact test results, functions replaced, decisions, new wording, and what it did not check.
