# Roadmap

**Updated 31 December 2026** after the market teardown (`../01-research/market-teardown-2026-12.md`, D-077, proposed). The themes R0 to R7 below keep their names and numbers, because other documents refer to them. **What changed is the order:** the parts agencies need to run on one platform now come before launch, in three waves.

## The order now

| Wave | Milestones | What an agency can do at the end | Gate |
| --- | --- | --- | --- |
| **Core** (R0, R1) | M0 to M16 | Lead to paid, with a client portal | |
| **1 Connected** | M17 to M21 | Enter it once: a signature starts the project, an approval starts the invoice, retainers bill on time, GST and TDS close cleanly | **G3** beta |
| **2 The whole agency** | M22 to M30 | Requests, meetings, time and profit, contracts, renewals, feedback, handoff and people, with no second tool | |
| **3 Faster, everywhere** | M31 to M36 | AI drafts, WhatsApp, ad and marketplace leads, on the phone, with reviews that bring the next client | **G4** launch |
| **After launch** | Planned at G4 | Marketplace, team chat, Gantt and whiteboard, native apps, e-invoicing, accounting sync, public knowledge site | |

The steps are in `../00-plan/build-plan.md`. How they join up is in `automations.md`.

### Why this order

1. **Joins before features.** The parts we have stop handing over after a signature. Fixing that makes every later part worth more.
2. **Money next.** It is the clearest gap we found: Indian tax is where tools from abroad stop, and the closest Indian rival records payments without collecting them. Interviews still have to confirm it matters most.
3. **Then the second tool.** Each wave 2 milestone removes one more reason to keep another subscription.
4. **AI after the data is joined.** Drafts are only good when the lead, scope, tasks and invoices are one record.
5. **Marketplace last.** It needs agencies with reviews and profiles first, and those come from the waves before it.

### What we won't build

It keeps the product simple. Revisit only if beta agencies ask with evidence.

- **A workflow builder.** Switches in plain words instead (`automations.md`).
- **Funnels, email marketing, ad management, website building.** We take the leads in and stop there.
- **A full accounting ledger or payroll filings.** Export to the accountant; sync later.
- **Marketing analytics reports.** Attach or link the report the agency already makes.
- **Per-person pricing or metered automations.**

## Themes (R0 to R7)

Follows the deck's build order ("we run our own agency on it first, then fill the gaps we found, then build the parts nobody else has"), adjusted for building from scratch: R0 and R1 include the base that every later release needs. Each release ends at a gate (see `../00-plan/build-plan.md`).

| Release | Theme | Contents | Why now |
| --- | --- | --- | --- |
| **R0** | Foundation | Monorepo, design system in code, auth (Google, email magic link, phone OTP), workspaces and roles, app shell (sidebar, command palette, notifications, settings), plans and limits, audit log, data export | Everything else stands on it |
| **R1** | Core loop (MVP) | Leads pipeline and sources; quotes and proposals with e-sign; lead to client in one click; clients; client portal (home, project, files, approvals, invoices, messages); projects from phase templates with gates; tasks (board, list, calendar); team members; invoices with GST and export-under-LUT, any currency, Razorpay payment links and reminders; owner dashboard and Today; email and in-app notifications, WhatsApp share links | One Stop runs its own projects on it; proves the loop from lead to paid |
| **R2** | Playbook | All nine item types (process and SOPs, prompts, tools, saved websites, components, templates, checklists, boards, learnings); visibility (private, team, client, public); phase templates become projects; Figma and Miro boards on projects; Google Calendar and Meet | Our edge, and the content that makes profiles worth visiting |
| **R3** | Get found | Public profiles and "How we work" pages; verified reviews and badge; free tools (invoice, GST and rate calculators, time-zone converter, templates, PRD and SOW generator, estimate calculator); hirer sign-up and marketplace; Solo plan | Profiles need Playbook content and portal reviews before hirers arrive |
| **R4** | Deliver+ | Document studio (PRD, SOW, NDA, MSA, change request, status report); change requests that become quotes; time tracking and payouts; expenses; retainers and MRR; attendance, leave, payslips (HR portal); six project views (adds Gantt, whiteboard, goals) | Deepens daily use once teams are inside |
| **R5** | Premium and handoff | Handoff package and reveal-once vault; acceptance certificate; full international client mode (dual time zones, overlap finder, holiday calendars, preferred channel, SLA, DPA); weekly status reports; portal on the agency's own domain; FIRA/FIRC records | What justifies agency pricing |
| **R6** | Scale | AI first drafts (quote, proposal, PRD, status report); installable web app (PWA); Meta, Google Ads and IndiaMART lead sync; requirement briefs from hirers; MCP connector; WhatsApp Business notifications | Growth features once the core loop works |
| **R7** | Mobile apps | Native Android first, then iOS: push, offline drafts, camera capture, widgets, biometric login | Leads, approvals, payments and check-ins happen away from a desk |

## Where each theme is built now

| Theme | Moved to |
| --- | --- |
| R2 Playbook | First part done (D-072). Calendar and Meet: M23. Phase templates that create tasks: M25. Public items: M36 |
| R3 Get found | Profile, reviews, case studies, referrals: M36. Marketplace, hirer accounts, free tools: after launch |
| R4 Deliver+ | Retainers: M19. Change requests: M22. Time, expenses, payouts, profit: M24. Documents and status reports: M26. Attendance, leave, payslips: M30. Gantt, whiteboard, goals: after launch |
| R5 Premium and handoff | Handoff and vault: M29. Own domain: M35. Time zones, SLA and DPA per client: after launch |
| R6 Scale | AI drafts: M31. AI connector and API: M32. WhatsApp: M33. Lead sync: M34. Installable app: M35 |
| R7 Mobile apps | After launch |

## Changes from the deck, and why

- **The Playbook's first part moves into R1** (founder, 31 Oct 2026, D-072): the knowledge base with folders, the nine item kinds, visibility (private, team or chosen roles, clients) and client guides in the portal. Public items, phase templates as projects and embedded boards stay in R2 and R3.

- **GST invoices move into R1** (deck question Q3). Indian clients expect GST-ready invoices from the first invoice, and fixing tax later means migrating data. Basic export invoices under LUT and per-invoice currency come with it, because the tax engine handles both at little extra cost (research assumption A10). Full international mode stays in R5.
- **Team basics move into R1** (members and roles), because a project needs people. HR features stay in R4.
- **The client portal is in R1,** not later, because it is the moment that sells the product to clients (assumption A3).

Each change is recorded in `../00-plan/decisions.md` and can be reversed by the founder at gate G0.
