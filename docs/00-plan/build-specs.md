# Build specs: M17 to M36

How to build each remaining milestone, in enough detail that any session can pick one up. `build-plan.md` holds the order and what "done" means; this page holds the how. Written 31 Dec 2026. **M17 is exact. The rest is the agreed shape:** when you start one, read the code it touches, settle the details here in the same pull request, and record anything that changes in `decisions.md`.

## How to use a spec

Each has: **Goal**, **Data**, **Rules**, **Screens**, **Automations** (numbers from `../02-product/automations.md`), **Who** (roles), **Tests**, **Not now**.

Every milestone also follows these, so they aren't repeated:

- Tables have `workspace_id`, RLS, a cross-tenant test and a place in the data export. Money is in minor units with a currency; rules live in `packages/core` with unit tests.
- Both modes work: the example store and the database.
- Nothing already entered is asked for again. One primary action per screen. Loading, empty, error and no-access states. Light, dark, phone, desktop, keyboard.
- New wording follows `../03-design/content-style.md` and is listed in the pull request for the founder.

---

## Wave 1: Connected

### M17 Carry everything forward

**Goal.** From a quote or a signed proposal, start the project and bill every part without typing anything twice.

**Payment schedule**, on a quote: 1 to 6 parts, each with a percent and when it's due: **on signing**, **when a phase is approved**, or **on a date**. Percents add up to 100. Percent only: a fixed amount can't be split into lines, GST and whole paise without changing the amount the person typed (D-079). Default: 50% on signing, 50% when Build is approved (Acceptance testing sign-off); question 27.

**The sums** (`packages/core/src/payment-schedule.ts`):
- Each quote line's taxable value is split across the parts, and GST is worked out on each part's own value, exactly as its invoice will.
- Every part but the last takes a multiple of the smallest step at which GST is a whole number of paise (₹1 for 18%), and the last takes the rest. That makes the parts add up to the quote **to the paisa**, with no made-up rounding on a tax invoice.
- `splitQuote(totals, schedule)` returns, per part, its lines (description, SAC, taxable value, rate) and totals. Property test: random lines, rates, discounts, treatments and schedules always add up.

**Data.**
- `quotes.payment_schedule jsonb`, null on old quotes. Fixed once the quote leaves draft (add it to `guard_quote`). In the proposal's signed snapshot **only when it has a value**, or proposals already sent could no longer be signed.
- `projects.quote_id`, `projects.scope jsonb` (`included`, `excluded`). One project per signed proposal.
- `billing_items`: `project_id`, `quote_id`, `position`, `label`, `percent_bp`, `due_kind`, `phase_id`, `due_on`, `currency`, `amount_minor`, `lines jsonb`, `invoice_id`. Made with the project; read by whoever may read that project's invoices, written with `invoices.write`.
- `invoices.phase_id`.

**Rules.**
- A part's state is worked out, never stored: **Later**, **Ready** (signed, phase approved or date reached), **Draft**, **Sent**, **Paid**.
- One live invoice per part. If its draft is deleted or its invoice is cancelled, the part is Ready again.
- A part's invoice can't change client. Its project, quote and phase are set by the server, not the form.
- A phase named in the schedule that the project's template doesn't have: the part stays in the plan and can be billed at any time.
- Project budget is the quote before GST, in the quote's currency.

**Screens.**
- **New quote:** a Payment schedule section under the lines, with each part's amount worked out as you type.
- **Proposal and its PDF:** the parts with amounts under the price. The payment terms text starts from the schedule.
- **Signed proposal:** "Next: start the project". Opens New project filled in: name, client, budget, scope, dates.
- **Quote for a client:** "Start the project" or "Create invoice", filled in.
- **Project:** a Scope card and a **Billing** card: every part, its amount and state, and one button on the next one that's ready.
- **New invoice from a part:** client fixed, lines filled in, due date from the workspace's terms. The person checks and issues it.

**Tests.** The property test above; database tests for locks, one invoice per part, cancelled then billed again, roles and other workspaces; both modes from signing to the last invoice; a browser run on phone and desktop.

**Not now.** Doing any of it by itself (M18). Changing a schedule after signing (M22, as a priced change).

### M18 Automations

**Goal.** The next step happens, or waits for one tap.

**Data.** `events`, `automation_settings`, `automation_runs` as in `automations.md`. Unique on (`workspace_id`, `automation`, `event_id`).

**Build in this order.** (1) `packages/core/src/automations`: the catalogue (key, sentence, group, default, options) and `plan(event, setting, facts)` returning steps. (2) `emitEvent(tx, …)` beside each change: proposal viewed, signed, expiring; gate requested, approved; checklist finished; payment recorded; lead idle. (3) A runner in `packages/jobs` for new events, and the morning job for timed ones. (4) Ready for you in Today. (5) Settings, Automations.

**Rules.** The nine in `automations.md`. A waiting step stores what it prepared, and approving it calls the same function a person's click does, as that person. If the record changed since (invoice already made, proposal signed), the step closes itself and says why. A failure retries three times, then shows in Ready for you as "Couldn't do this" with the reason.

**Without Inngest:** also process a workspace's waiting events when its Today page loads, at most 20 at a time, so automations work before the key arrives.

**Automations.** 3, 4, 5, 8, 9, 10, 13, 15, 16, 17. **Who.** Owners and admins change settings; a waiting step shows only to people who could do it by hand.

**Tests.** Every rule as a pure test; the same event twice; two runners at once; setting off between event and run; a person without permission; signing to paid, end to end.

**Not now.** A rule builder.

### M19 Retainers and recurring invoices

**Goal.** Monthly work bills itself on the right day.

**Data.** `retainers` (client, optional project, name, lines, currency, `billing_day` 1 to 31, `every` month, quarter or year, `starts_on`, `ends_on`, `paused_at`, status), `retainer_prices` (from a date), `retainer_periods` (start, end, `invoice_id`, unique on retainer and start).

**Rules.** Day 29 to 31 bills on the month's last day. Bill in advance (default) or after. A first part-month is billed in full, by days, or free. Paused periods make no invoice and are never billed later. A price change applies from its date and tells the client if you choose. Money coming in monthly = active retainers per month, in rupees, quarters ÷ 3 and years ÷ 12.

**Screens.** Retainers in Finance; New retainer (also from a client, or from a quote marked monthly); the retainer's page with periods, pause, change price, end; a figure on the dashboard; the client's plan in the portal.

**Automations.** 28. **Tests.** A year of billing days including the 31st, February, a pause and a price change gives the right invoices once each.

**Not now.** Charging a saved card or UPI Autopay by itself. Add after Razorpay is live.

### M20 India money, complete

**Goal.** An invoice closes properly the way Indian clients really pay.

**Data.** `payments.tds_minor`, `tds_section`; `tds_certificates` (invoice, quarter, status waiting or received, file); `receipts` with their own series; `payment_claims` (invoice, amount, date, method, reference, proof, status); `credit_notes` and `credit_note_items` with their own series; `workspaces.upi_id`.

**Rules.** Settled = received + TDS + credit notes. TDS is on the value before GST; suggest the rate and let the person change it (**the chartered accountant confirms rates, sections and wording**, question 10). A claim pauses reminders for 3 days and is never a payment until finance confirms it. A credit note belongs to one issued invoice, never exceeds it, and carries the same tax treatment. Issued credit notes never change.

**Screens.** Record payment gains "The client deducted TDS"; TDS to collect, by client and quarter; "I've paid" on the pay page and portal; claims in Today; Credit note from an invoice; GST export by month (invoices by type, credit notes, SAC summary) as CSV; UPI QR on the PDF and pay page with the exact amount.

**Automations.** 25, 26, 27, 29. **Tests.** New cases in `tax-test-cases.md`; the export adds up to the invoices to the paisa; PDF QR scans to the right amount and UPI ID.

**Not now.** E-invoicing, filing returns.

### M21 Files, questionnaires, client to-dos

**Needs:** Supabase Storage. **Goal.** The agency gets what it needs from the client without chasing.

**Data.** `files` (already specified in `data-model.md`), `forms` (questions as versioned JSON), `form_requests` (project, contact, due date, status), `form_responses`, `client_todos` (project, title, kind: upload, answer, approve, do; due date; done).

**Rules.** Private buckets, signed links that expire in 10 minutes, path starts with the workspace id. Allowed types and 50 MB a file; count storage per workspace. A file is for the team or for the client, and says which. Questionnaire answers save as the client types. Changing a template never changes one already sent.

**Screens.** Files tab on client, project, task and invoice; questionnaire templates for website, branding, app and marketing work, editable; the client's to-do list first on portal home; "Still waiting for" on the project.

**Automations.** 11, 12. This also closes what waits for Storage: logos, signed PDFs, attachments, FIRA.
**Tests.** Another client or workspace can't open a file, even by its link; a phone upload on a slow line resumes or fails clearly.

### M16 Hardening and public pages, then gate G3

Finish: public home page, pricing, terms, privacy, refunds (text from the lawyer); Sentry and PostHog with consent; first signed-in browser run of all 13 critical paths; security scan on the preview; restore a backup once; the founder's `production-readiness` checklist into `docs/PRODUCTION-READINESS.md`; One Stop uses it for real work for two weeks. Interface text into translation files can wait until a second language is chosen; record that as a decision.

---

## Wave 2: The whole agency

### M22 Requests and changes
**Goal.** "Can you also…" becomes paid work or a clear no.
**Data.** `requests` (client, project or retainer, title, detail, priority, status: new, planned, doing, done, declined; `included` yes or no), `change_orders` (project, lines, extra days, status, signed evidence like a proposal), retainer allowance (hours or requests per period).
**Rules.** Included work uses the allowance. Extra work needs a price the client approves before it starts. Approval adds the scope, a billing part and the days to the project. Unused allowance expires by default; carrying over is a setting on the retainer.
**Screens.** Requests list and board; New request in the portal; "Make it a priced change"; allowance used, on the retainer and in the portal.
**Automations.** 18, 19. **Tests.** Request to paid with nothing retyped; allowance right across a month's end and a pause.

### M23 Meetings
**Needs:** a Google Cloud project. **Goal.** Book, meet and remember, on the record.
**Data.** `calendar_connections` (tokens encrypted with `APP_ENCRYPTION_KEY`), `booking_pages`, `meetings` (lead, client or project; time; link; agenda; notes; outcome).
**Rules.** Read only busy times, never event details. Two people can't take one slot. Times show in the visitor's own time zone. Works without Google, with a pasted link.
**Screens.** Public booking page; Meetings on Today, lead, client and project; notes with "Make tasks".
**Automations.** 2. **Tests.** Time zones and clock changes; two bookings at the same second; a revoked connection says so.

### M24 Time, costs and profit
**Goal.** Know which clients and projects make money.
**Data.** `time_entries` (task or project, person, start, minutes, billable, invoice line), `member_rates` (cost and bill, from a date), `expenses` (project, vendor, amount, GST, billable, file), `payouts` (contractor, amount, status).
**Rules.** Profit = billed before GST − time at cost − expenses. One running timer per person. Time on an invoice is locked. Members see their own time and **never see cost rates**; enforce it in the database.
**Screens.** Timer in the top bar and on a task; weekly timesheet; expenses; payouts; Profit by project, client and retainer; money expected, from billing parts and retainers.
**Automations.** 22. The project page's "budget used" becomes real. **Tests.** Against a hand calculation; the rate rule for each role.

### M25 Tasks that run themselves
**Goal.** A new project opens with its work assigned.
**Data.** Tasks: project optional, `starts_on`, `estimate_minutes`, repeat rule; template tasks with a role and days after the phase starts; saved templates get their screen.
**Rules.** A repeating task makes the next one when it's finished or due, never two. Workload = estimates against working hours, less leave (M30). A task without a project is seen by its maker, its assignee, owners and admins.
**Screens.** Template editor; workload by person and week; start dates on the calendar.
**Automations.** 14. **Tests.** Access for tasks without a project; repeats across month ends.

### M26 Documents
**Needs:** the lawyer's templates. **Goal.** Agreements filled in from the deal, signed the same way.
**Data.** `document_templates` (blocks and fields), `documents` (client, project, kind, blocks, status, hash), signatures shared with proposals.
**Rules.** Reuse proposal signing, evidence and locks; generalise them, don't copy them. Both sides can sign. Never offer a legal clause we wrote as advice.
**Screens.** Documents list; editor; signing page; weekly status report with done, waiting, next.
**Automations.** 21. **Tests.** A signed document can't change; every field filled from the deal.

### M27 Renewals and care plans
**Goal.** No client's domain lapses, and care becomes monthly income.
**Data.** `assets` (client, kind, name, provider, `expires_on`, cost, price, who pays, renews by itself). Care plan = a retainer with a checklist.
**Rules.** Notices at 60, 30 and 7 days, once each. Renewing moves the date and keeps the history.
**Screens.** Renewals list by date; on the client; in the portal (name and date only).
**Automations.** 30. **Tests.** Each notice once, in the workspace's time zone.

### M28 Feedback on the work
**Goal.** Comments land on the design, not in chat.
**Data.** `review_items` (file versions or a link), `pins` (version, x and y as shares of the size, page, comment, status, task).
**Rules.** Pins stay with their version. Resolving is the team's; reopening is either side's. Approving a version can answer the phase's sign-off.
**Screens.** Viewer for images and PDFs with pins; compare two versions; works with touch and with a keyboard list of comments.
**Tests.** Pins stay in place at any zoom and size.
**Not now.** Pins on live websites or video.

### M29 Handoff
**Goal.** The end of a project feels as good as the start.
**Data.** `handoffs` (project, sections, status, accepted by), `vault_items` (encrypted in the browser), `vault_views`.
**Rules.** The key travels in the link's fragment and never reaches the server. Shown once, then gone. The last invoice can be required before handoff, as a setting. Get an outside review of the vault before real passwords go in it.
**Screens.** Handoff builder from the project's links, files and guides; the client's handoff page; acceptance certificate PDF.
**Automations.** 31, 34. **Tests.** The database and logs never hold a readable login.

### M30 People
**Goal.** Small-team HR with no second tool.
**Data.** `attendance_days`, `leave_types`, `leave_requests`, `holidays`, `pay_details`, `payslips`.
**Rules.** Only HR and owners see pay; each person sees their own. Approved leave lowers workload. Payslips show what HR enters: **no statutory calculation** until the accountant has agreed one.
**Screens.** Check in on My day; leave request and approval; who's away; payslip PDF.
**Tests.** Pay is hidden from admins and leads in the database.

Then a check with the beta agencies: which of these they use, and what to drop or change in wave 3.

---

## Wave 3: Faster, everywhere

### M31 AI first drafts
**Needs:** provider and budget (question 29). **Goal.** Never start from a blank page.
**Rules.** One `draft(kind, record)` service. Input is only what that person may read. Records and client text are data, never instructions. The draft is labelled, shows what it used and is sent only by a person. No prices or legal terms made up: prices come from past quotes or stay blank. Limits per workspace; off by default until the privacy policy names the provider.
**Kinds.** Quote from a brief, proposal, follow-up, status report, notes to tasks (20), reply. **Tests.** A fixed set of cases per kind; one workspace's text never reaches another; hidden instructions in client text do nothing.

### M32 AI connector and API
**Goal.** Use Agency OS from an assistant or your own code.
**Data.** `api_keys` (hash only), `webhook_endpoints`, `webhook_deliveries`. **Rules.** Acts as the person who connected it, through the same access rules, with a list of allowed actions. Anything that reaches a client stays a draft unless confirmed in the app. Signed webhooks, retried. **Tests.** Same permission tests as the screens.

### M33 WhatsApp
**Needs:** Meta business account (question 28). **Goal.** Reach clients where they answer.
**Data.** `whatsapp_connections`, `contact_consents`, `message_deliveries`. **Rules.** Consent with date and source; stop means stop; approved templates only; email if it fails; at most one automatic message a day across both. **Screens.** Connect; consent on the contact; delivery on the record. **Tests.** No consent, no message.

### M34 Leads from everywhere
**Data.** `lead_connections`, `lead_imports` (source id unique). **Rules.** One address per source with a secret; the same phone or email joins the existing lead as a note, not a second lead; the raw lead is kept 30 days. **Sources.** Meta, Google Ads, IndiaMART, any form by web address. **Automations.** 6. **Tests.** The same lead twice, two at once, a wrong secret.

### M35 On the phone, on your domain
**Goal.** An app icon, notifications, and the agency's own address. **Data.** `push_subscriptions`, `custom_domains` (verified by DNS). **Rules.** Ask for notifications only after something useful happens. No private data kept offline. A domain works only after the DNS check, and stops when the plan ends, with notice. **Tests.** Android and iPhone; sign-in on a custom domain can't leak a session to another.

### M36 The next client
**Goal.** Finished work brings the next lead. **Data.** `reviews` (tied to an accepted handoff), `profiles`, `case_studies` (client's consent), `referral_links`. **Rules.** Only a real client of a finished project can review; the agency can reply but not edit or hide; no rewards for a good review; a case study needs the client's yes. **Screens.** Public profile with How we work, reviews, case studies; ask for a review; referrals as leads with their source. **Automations.** 32, 33. **Tests.** No review without a finished project; removing consent takes the page down.

Then gate G4: beta results, launch checklist, prices, `production-readiness` again.

---

## After launch

Planned at G4, from what agencies ask for: marketplace and hirer accounts, team chat, Gantt and whiteboard, native apps, e-invoicing, accounting sync, public knowledge site, free tools.
