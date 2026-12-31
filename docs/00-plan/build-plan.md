# Build plan

How Agency OS goes from this pack to a launched product, mostly built by Claude Code, with the founder approving at five gates. Read with `../../CLAUDE.md` (the rules) and `progress.md` (where we are).

## The path

```mermaid
flowchart LR
  S[Start<br/>M0 setup] --> G0{G0<br/>research}
  G0 --> P1[Design system<br/>in code + wireframes<br/>M1–M4]
  P1 --> G1{G1<br/>system and<br/>wireframes}
  G1 --> P2[Hi-fi prototype<br/>+ usability round R2]
  P2 --> G2{G2<br/>design<br/>approval}
  G2 --> P3[Build R0 + R1<br/>M5–M16]
  P3 --> W1[Wave 1: Connected<br/>M17–M21]
  W1 --> G3{G3<br/>beta ready}
  G3 --> P4[Beta: One Stop +<br/>5–10 agencies<br/>while we build<br/>waves 2 and 3, M22–M36]
  P4 --> G4{G4<br/>launch}
  G4 --> N[After launch:<br/>marketplace, apps]
```

Research (G0) runs alongside M0 to M3: setting up the repo and the design system in code does not depend on its results. Nothing after G1 starts without the founder's approval of the gate before it.

## Gates

| Gate | The founder checks | Pass lines | Material Claude prepares |
| --- | --- | --- | --- |
| **G0 Research** | Interview and survey readout; assumptions A1 to A6 answered; roadmap changes | `../01-research/assumptions.md` pass lines; or the founder waives G0 in writing (recorded in `decisions.md`) | Synthesis template filled from the founder's notes; proposed PRD and roadmap edits |
| **G1 System and wireframes** | Design system in code (Storybook) matches the approved reference; wireframes of every MVP screen; tree test result | Tree test first-click success ≥ 80% on primary labels; every component has all states; contrast check green | Storybook link, `/prototype` link, screenshot set, list of differences from the reference |
| **G2 Design approval** | Hi-fi prototype of every MVP screen (S01 to S42 in R0/R1 scope), light and dark, phone and desktop; usability round R2 | ≥ 80% task success on T1 to T10; no blocker issues; SEQ ≥ 5.5 | Prototype link, test script, findings and fixes |
| **G3 Beta ready** | R0 + R1 and wave 1 (M17 to M21) built; One Stop has run real work on it for 2 weeks; CA has reviewed invoices; legal documents ready; security review done | All PRD acceptance criteria; CI green; performance budgets met; no open critical or high findings | Release notes, checklist results, known issues |
| **G4 Launch** | Waves 2 and 3 (M22 to M36) built; beta results: activation, retention, SUS, support load | Activation ≥ 60% of beta workspaces within 7 days; SUS ≥ 75; no data or money incident | Beta report, launch checklist, pricing page |

The founder approves by replying "Approve G1" (and so on) in the session, or on the pull request. Claude records the approval and date in `decisions.md`.

## Milestones (R0 and R1)

Each milestone is one or a few pull requests. Size: one to three Claude Code sessions each. The PRD epics are in `../02-product/prd-mvp.md`.

| # | Milestone | Contents | Done when |
| --- | --- | --- | --- |
| M0 | Repo setup | Monorepo (pnpm, Turborepo), `apps/web` (Next.js App Router, TypeScript), packages skeleton, ESLint, Prettier, Vitest, Playwright, Storybook, GitHub Actions CI, `.env.example`, README per package | `pnpm check` and CI green on an empty app; preview deploy works (after the founder connects Vercel) |
| M1 | Tokens and theme | `packages/tokens` from `tokens/` (generator + contrast check), `globals.css` in the app, Geist via the `geist` package, Phosphor, light/dark switch (`data-theme`) | Token pages in Storybook; contrast check in CI |
| M2 | Core components | shadcn components installed and restyled to match `design/`: Button, IconButton, Input, Textarea, Select, Checkbox, Switch, Badge, Avatar, Tabs, Segmented, Card, Alert, Toast, Dialog, Sheet, Tooltip, Dropdown, Popover, Skeleton, Progress, EmptyState | Every state in Storybook; visual check against `design/screens/` and `design/showcase.html`; axe clean |
| M3 | Patterns | Sidebar, Topbar, CommandPalette, DataTable, PipelineBoard, RecordHeader, ActivityFeed, MetricCard, PhaseStepper, GateCard, InvoiceSummary, Checklist, portal shell | Same as M2; the three reference screens rebuilt from these parts match the design |
| M4 | Wireframes → **G1**, then hi-fi prototype → **G2** | `/prototype` routes for every R0/R1 screen with example data, light and dark, phone and desktop; test script for R2 | Gate approvals |
| M5 | Accounts and workspaces (E0.1, E0.2) | Schema, RLS functions and policies, auth (Google, magic link; phone OTP behind a flag), workspace setup, invitations, roles, switcher | RLS tests; e2e 1 and 10 |
| M6 | App shell and platform (E0.3, E0.5) | Navigation per role, command palette with search, notifications, settings, audit log, data export, plans and limits, Razorpay subscriptions (test mode) | e2e 11, 12 |
| M7 | Onboarding (E0.4) | Checklist, sample data load and removal | e2e 2 |
| M8 | Leads (E1.1) | Board and table, stages, activity, follow-ups, lost reasons, CSV import and export, enquiry form | e2e 3 |
| M9 | Clients and conversion (E1.3, E1.4) | Client records, contacts, lead to client, portal invite | e2e 5 (first half) |
| M10 | Quotes and proposals (E1.2) | Quote builder (GST via `core/tax`), proposal blocks and templates, public view, accept and sign, PDFs | e2e 4 |
| M11 | Projects, phases and gates (E1.6) | Templates (seven phases), project setup, gate requests and decisions | e2e 5, 6 |
| M12 | Tasks and team (E1.7, E1.10) | Board, list, calendar, my tasks, daily updates | e2e 13 |
| M13 | Invoices and payments (E1.8) | Invoice types, numbering, PDFs, payment links, webhooks, manual payments, reminders | e2e 7, 8, 9; tax unit tests 100% |
| M14 | Client portal (E1.5) | Home, project, approvals, invoices and pay, messages, branding | e2e 6 (portal half); portal performance budget |
| M15 | Dashboard and Today (E1.9) | Metrics, at-risk projects, team load, Today | Numbers match test data; each links to its list |
| M16 | Hardening → **G3** | Emails and notification settings, performance, accessibility pass, security review, CA and legal items, production setup, dogfooding by One Stop | G3 pass lines |

Built-in content (phase template, pipeline defaults, proposal template, invoice defaults, onboarding, empty states, notifications, plan limits) comes from `../02-product/defaults-and-content.md`; the tax and money unit tests start from `../04-engineering/tax-test-cases.md`.

## Milestones after the core (M17 to M36)

Added 31 December 2026 (D-077, proposed; confirm in open question 25). Built **one at a time, in this order**. Each one is a short spec, screens in the design system, the build, tests, then a pull request. Automation numbers refer to `../02-product/automations.md`. Size: S is one session, M is two or three, L is more and splits into several pull requests. **How to build each one is in `build-specs.md`.**

### Wave 1: Connected (before G3)

| # | Milestone | What we build | Joins | Size | Done when | Needs from the founder |
| --- | --- | --- | --- | --- | --- | --- |
| M17 | Carry everything forward | Payment schedule on quotes and proposals (parts by percent; due on signing, on a phase's approval, or on a date). A billing plan on the project. Quote to invoice. Proposal to project with budget, dates and scope. Invoice linked to its phase. "Next" on every record | Quote, proposal, project, phase, invoice | M | From a signed proposal, the project and every invoice are made without retyping a field; the billing plan always adds up to the quote's total, tested to the paisa | Default schedule (27) |
| M18 | Automations | Events, rules and runs; Settings, Automations; Ready for you in Today. Automations 3 to 5, 8 to 10, 13, 15 to 17 | Everything above | L | Signing in the test gives a client, project, draft advance invoice and waiting portal invite; the same event run twice changes nothing; every automation can be switched off | Which act alone (27) |
| M19 | Retainers and recurring invoices | Amount, billing day, start, end, pause; drafts on the day; monthly recurring revenue on the dashboard; price change from a date; automation 28 | Client, project, invoice | M | A year of billing days in a test gives 12 correct invoices with gapless numbers, including the 31st and a pause | |
| M20 | India money, complete | TDS on a payment and its certificate; receipts; "I've paid" with proof; credit notes; GST return export; UPI QR on the PDF; automations 25 to 27 and 29 | Invoice, payment, portal, reminders | M | An invoice paid less TDS shows as settled and reminders stop; the export matches the invoices to the paisa | CA review (10) |
| M21 | Files, questionnaires, client to-dos | Files on every record; questionnaire templates by service, with uploads; a to-do list for the client in the portal; automations 11 and 12 | Storage, portal, project, knowledge base | L | A client answers and uploads from a phone; the project shows what is still missing | Supabase Storage (7) |

**M16 and its checks still close wave 1.** One Stop can start using the core as soon as the keys in question 7 are set; it doesn't wait for M17 to M21.

### Wave 2: The whole agency (during the beta, after G3)

| # | Milestone | What we build | Joins | Size | Done when | Needs from the founder |
| --- | --- | --- | --- | --- | --- | --- |
| M22 | Requests and changes | Clients raise requests in the portal; included or extra; allowance per retainer; an extra becomes a priced change the client approves; automations 18 and 19 | Portal, task, billing plan, retainer | L | A request becomes approved, billed work without retyping, and the allowance is right at the month's end | |
| M23 | Meetings | Booking page with your hours; Google Calendar and Meet; agenda and notes on the record; reminders; automation 2 | Lead, client, project, Today | M | A lead books, both calendars show it with a Meet link, and it's on the lead | Google Cloud project |
| M24 | Time, costs and profit | One-tap timer and manual time; cost and bill rates; expenses; contractor payouts; profit per project, client and retainer; cash forecast from the billing plan and retainers; automation 22 | Task, project, invoice, team | L | Profit for the test project matches a hand calculation; a member never sees cost rates | |
| M25 | Tasks that run themselves | Tasks from the phase checklist; repeats; tasks without a project; estimates and start dates; workload per person; automation 14 | Phase template, team, Today | M | A new project opens with its tasks assigned, and workload shows who has room | |
| M26 | Documents | NDA, service agreement and scope of work from templates with your clauses; signing as proposals do; weekly status report; automation 21 | Client, proposal, project, portal | L | A signed proposal fills the agreement; the report drafts from real work | Lawyer's templates (11) |
| M27 | Renewals and care plans | Domains, hosting, certificates and licences per client with dates; care plan on a retainer; automation 30 | Client, retainer, invoice | S | A domain 30 days from expiry gives a notice and a draft renewal invoice, once | |
| M28 | Feedback on the work | Comments pinned on images and PDFs; versions; resolved list; feedback becomes tasks | File, sign-off, task, portal | M | A client pins a comment on a phone and the team sees it as a task | |
| M29 | Handoff | Handoff page (links, stack, files, guides); logins shared through an encrypted vault, shown once; acceptance certificate; automations 31 and 34 | Project, files, knowledge base, invoice | L | A client accepts and downloads everything; the server can't read a stored login | |
| M30 | People | Attendance, leave and approvals, holidays, payslips | Team, workload, payouts | M | Approved leave lowers that week's workload; only HR and owners see pay | |

### Wave 3: Faster, everywhere (before G4)

| # | Milestone | What we build | Joins | Size | Done when | Needs from the founder |
| --- | --- | --- | --- | --- | --- | --- |
| M31 | AI first drafts | Quote from a brief, proposal, follow-up, status report, notes to tasks (20), replies; always labelled, edited and sent by a person; uses only that workspace's records and knowledge base | Everything | L | Every draft shows what it used; nothing is sent without a person; one workspace's data never reaches another's draft | Provider and budget (29) |
| M32 | AI connector and API | A connector so an assistant can read and draft with your permissions; API keys; outgoing webhooks | Core services | M | A connected assistant can do no more than the person who connected it, and each action is in the audit log | |
| M33 | WhatsApp | Sign-offs, invoices, reminders and receipts by WhatsApp, with consent and email as the fallback | Notifications, automations | M | One message per event, never without consent; delivery shows on the record | Meta business account (28) |
| M34 | Leads from everywhere | Meta, Google Ads and IndiaMART leads; a web address for any other form; duplicates joined; automation 6 | Lead | M | A test lead from each source arrives once with its source | Accounts to test with |
| M35 | On the phone, on your domain | Installable app with notifications; the portal on the agency's own domain | Portal, notifications | M | Installs on Android and iPhone; a sign-off notification opens the right page | |
| M36 | The next client | Reviews tied to finished projects; public profile and "How we work"; case studies with the client's consent; referral links; automations 32 and 33 | Handoff, knowledge base, lead | L | A finished project gives a review on the profile, and a referral arrives as a lead with its source | Badge rules (6) |

### Every milestone from M17

- Works from the record before it. **No field the user already entered is asked for again.**
- Adds its automations to the catalogue, with a setting and a test that running one twice changes nothing.
- Appears in the palette, the data export, the audit log, the example data and the right roles.
- Is checked in a browser signed in, in light and dark, on a phone and on a desktop.

After G4, what's left in `../02-product/roadmap.md` runs the same loop: short spec → wireframes → founder check → build → test → release.

## How Claude works on its own

**Start of every session**
1. Read `CLAUDE.md`, then `handover.md`, `progress.md` and the milestone's spec in `build-specs.md`.
2. Check `open-questions.md` for answers the founder has added.
3. Pull the latest `main`; create the milestone branch.

**During the session**
- Work in small, tested steps; commit often with Conventional Commits.
- Follow the design system and rulebook exactly; when unsure, choose the option the docs describe and note it.
- Keep the app runnable at every commit.

**End of every session**
- Update `progress.md` (done, in progress, next, blockers) and `decisions.md` if anything was decided.
- Push the branch; open or update the pull request with screenshots and test evidence.
- If CI is green and the milestone is not a gate, merge (if the founder has allowed it; see open question 13), else leave it for review.

## When to ask the founder

**Ask (and keep working on something else meanwhile)** when a decision:
- spends money or needs an account, key, KYC or legal sign-off;
- changes pricing, plans, the brand, the product name or the domain;
- changes scope, the roadmap order or a gate;
- affects clients' money or legal documents (tax wording, signing, terms);
- conflicts between two docs in this pack.

**Don't ask; decide, record in `decisions.md`, and mention it in the PR** when the choice is reversible and the docs point to a sensible default (a library version, a component detail, a test approach, file layout).

**How to ask:** batch questions in one message, number them, give a recommended answer and what happens if there is no reply. Add each to `open-questions.md` with the default.

**Never:** invent research results, testimonials, metrics or customer names; ship without tests; commit secrets; use colours, fonts or icons outside the design system; describe a feature as coming from another product; skip a gate; deploy to production before G3.

## Risks and how the plan handles them

| Risk | Mitigation |
| --- | --- |
| Building before research confirms demand | Gate G0 before hi-fi; research runs during M0 to M3 |
| GST mistakes | Pure, fully tested tax module; CA review blocks G3 |
| Data leaking between agencies | RLS on every table, cross-tenant tests in CI |
| Scope creep in R1 | PRD out-of-scope list; new ideas go to the roadmap, not the milestone |
| Launch waits for too much | One milestone at a time, each usable alone. At every wave's end the founder can move the launch line earlier (question 25) |
| Automations annoy clients or bill wrongly | Anything that reaches a client or makes a bill asks first; one message a day; never twice (`../02-product/automations.md`) |
| A generic-looking UI | Approved design system; visual checks against `design/` at every UI milestone |
| Long autonomous runs drifting | `progress.md` each session; gates; small PRs |
