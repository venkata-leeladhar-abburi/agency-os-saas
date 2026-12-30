# Market teardown, December 2026

Reviewed on 31 December 2026. It extends `competitive-analysis.md` and `desk-research.md` (October 2026), which missed two Indian products aimed at agencies, and corrects them where the market has moved. What we do about it: `../02-product/automations.md`, `../02-product/roadmap.md` and `../00-plan/build-plan.md`.

## How this was done, and its limits

- **Public pages only.** Vendor sites, public help docs, and files vendors publish for AI readers. No accounts, no app inspection, no code read, nothing copied.
- **Clienter's terms forbid reverse engineering, copying and automated scraping of the service**, so its app was not opened. Everything about it comes from its public site, help docs, `llms.txt`, `llms-full.txt` and `pricing.md`, which it publishes to be read and quoted.
- **"Documented" means the vendor says so.** Nothing here was tested in a product. Clienter's pages also disagree in places (38 currencies on one page, about 30 on another), so treat its docs as claims.
- **Not readable:** HighLevel, Wayfront and Clutch refused automated reading. AgencFlow's site shows nothing without a browser. Their rows use other sources and are marked.
- **This is not customer research.** Assumptions A1 to A12 are still open.

## The short version

1. **We have a direct Indian rival we hadn't listed.** Clienter covers leads, quotes, e-signed contracts, projects, tasks, a client portal, GST invoices, retainers, payroll, reviews and a directory, for the same buyer (web and software agencies of about 2 to 15 people).
2. **It is much cheaper.** ₹399 a month for 5 team members and 20 clients; ₹799 a month with no limits on either. Our proposed plans are ₹1,499 (5 members, 10 portal clients) and ₹3,499 (20 members).
3. **Several things we called differentiators are no longer unique:** handoff packages, a credentials vault, verified reviews, a directory, GST invoices, flat pricing.
4. **The opening is in the joins.** By its own docs, Clienter records payments but doesn't collect them, sends one automatic payment reminder, sends retainer invoices with no review step, and doesn't email about renewals. The larger tools automate more, but charge for it, need setting up, and don't handle Indian tax.
5. **Our own joins are missing too.** We stop carrying data forward right after a proposal is signed (see "Where Agency OS stands"). Fixing that comes first.
6. **AI connectors are now normal.** Nine of the products below advertise one. We had it in R6; it moves before launch.

## Clienter in detail

| Area | What its pages document | Source |
| --- | --- | --- |
| Plans | Free: 3 clients, 5 projects, 1 teammate, 20 active leads, 100 MB. Pro ₹399 or $19: 20 clients, 40 projects, 5 members, 200 leads, 1 GB. Ultra ₹799 or $39: unlimited, 10 GB, payroll, white label, own domain | C1, C2 |
| Leads | Pipeline, follow-ups, CSV, files, meetings; Meta, Google Ads, IndiaMART and webhook sync on paid plans | C1, C3 |
| Lead to client | One click. Contact details, quotes, contracts, files and discovery answers move; notes and history stay on the lead | C4 |
| Documents | Quotes, contracts, e-signature, AI drafts (3, 25 or 100 a month) | C1, C2 |
| Projects | Weighted milestones drive progress; activity timeline with per-event client visibility; budget; retainers with a billing day | C5, C6 |
| Tasks | Boards, recurring tasks, client-tagged tasks, boards shared with clients | C7 |
| Onboarding | Discovery forms, welcome page, share page that needs no account | C8 |
| Delivery | Deliverables with approve or request revisions, handoff package, encrypted vault, case study | C9, C10 |
| Money | GST invoices, part payments, receipts, expenses, payouts, payroll, forecast of up to 12 months | C2, C11, C12, C13 |
| Portal | Projects, invoices, documents, messages, client tasks, deliverables, reviews, secrets; clients can report a payment with proof | C10 |
| Growth | Public profile, directory, reviews tied to finished projects, badge, partner commission of ₹40 or ₹160 a month for 12 months, 13 free tools, templates, many comparison and audience pages | C1, C14, C15 |

### What it does automatically, and where that stops

| Moment | Documented behaviour | The gap |
| --- | --- | --- |
| Retainer billing day | Creates, numbers and emails the invoice (paid plans) | "Invoices go out without a review step" |
| Invoice due | One automatic email on the due date (paid plans); more by hand | Nothing before or after the due date |
| Payment | The agency types it in; "Clienter records and tracks client payments; it does not collect them" | No pay button, no automatic matching |
| Domain or hosting expiring | Shows on the dashboard within 30 days; "does not send an email for renewals" | No renewal invoice by itself |
| All milestones done | Prompts to mark complete | Final invoice, review and case study are prompts |
| Proposal signed | Nothing on the pages we read describes a project, invoice or portal being set up from it | The main handover is manual, as it is in ours today |

## The wider market

Prices are list prices read on 31 December 2026, per month, before tax.

| Product | Price | Automation and AI on its pages | What to learn |
| --- | --- | --- | --- |
| HoneyBook | $36, $59, $129; not sold in India | Trigger, action, wait and condition; can preview and edit emails; AI builds a flow from a description; Essentials plan and up | Automate the client's next step, with a human check |
| Dubsado | $35, $55 | Multi-step flows from form, signature, payment or booking; templates for the whole journey; meeting notes | One link for proposal, contract and invoice. Flows take work to set up (per reviews) |
| Bonsai | $9, $19, $29 per user, billed yearly | AI connector | Clear split: clients, projects, money |
| Moxie | $12, $25, $40 (5 members) | Workflow automation and client requests from Pro | Requests as a first-class thing |
| Plutio | $19, $49, $199 | 500, 5,500 or 50,000 workflow actions a month | Metering automations makes people avoid them |
| Productive | $10, $29 per user | Automations written in plain words; draft invoices on retainers; overdue notices to clients; meeting notes into tasks | Profit is live, because time, cost and budget are one record |
| Teamwork.com | 9.99, 24.99 per user, billed yearly | Metered automations, AI agents, intake forms, proofs | Requests become tasks; tracked time shows what support costs |
| Scoro | From €15 per user, 5 seats minimum | AI assistant, AI connector | Quote, deliver, track and bill as one flow |
| ManyRequests | $39 (2 seats), $99 (5 seats) | Auto-assign and status rules on every plan, AI connector | Request queue, pinned comments on designs, hours against retainers |
| Assembly | Free, $39, $149, $399, billed yearly | Automation builder from $149, AI connector | The portal is the product |
| SuiteDash | $19, $49, $99; unlimited users | Triggers across forms, signatures, payments, bookings | One database, no connectors. Very broad, which costs simplicity |
| Agiled | $24, $59, $99, $199, billed yearly | "AI workers" that ask before acting until allowed to run alone | Trust grows step by step |
| Taskip | Not read | AI agent, workflow automation, WhatsApp, AI connector | Aims at agencies of 10 to 20 people |
| Clientjoy | $19 per member | Not described | Clients are always free |
| AgencyAnalytics | $20 per client, billed yearly | Scheduled client reports, AI connector | Marketing agencies need reports. Link to one rather than rebuild it |
| Refrens | Free for 15 documents, then paid | AI connector | Billing depth for India |
| BillTrio (India) | Free for 25 invoices a month; paid prices not read | WhatsApp delivery and reminders, recurring invoices, GSTR-1 export, GSTIN lookup, UPI QR | The bar for GST invoicing: milestones, GSTR-1, WhatsApp |
| AgencFlow (India) | ₹2,999 for its Agency plan (directory listing) | Razorpay and WhatsApp (directory listing) | Aimed at performance marketing agencies |
| HighLevel | $97, $297, $497 (blogs, conflicting on details) | Marketing automation sold on to clients | A different product. We don't do funnels |

## What agencies expect by now

**Baseline, seen almost everywhere:** pipeline, quotes, proposals, e-sign, portal, tasks, invoices, reminders, recurring invoices, forms, scheduling, time tracking, files, AI help, an AI connector.

**Separates the good ones:** profit per client from real time and cost; requests with an allowance; feedback pinned on the design; steps that trigger the next step.

**Still open, on the pages we read:**
1. **Signing starts the work.** Client, project, billing plan, first invoice, portal and questionnaire from one signature, with no setup.
2. **Approval starts the billing.** The client approves a phase and that phase's invoice is ready.
3. **Paid by UPI and matched by itself,** with GST by state and TDS handled.
4. **Automation without a builder.** Switches in plain words, already on, that ask before anything reaches a client.
5. **The agency's process as the source.** The Playbook feeds the project, the checklists, the client guides and the drafts.

## Where Agency OS stands

Checked in the code on `main` (`ce58325`).

**Strong already:** GST, LUT and multi-currency invoices with full tax tests; gapless numbering; reminders 3 days before, on, and 3 and 7 days after the due date; phase sign-offs enforced by the database; signing with an emailed code and an unchangeable record; the knowledge base with per-client guides; roles enforced in the database; search in under 100 ms at 10,000 records. Emails, online payment and files are built or planned but wait for the founder's keys.

**Missing joins, most important first:**

| # | Gap | Evidence | Fixed in |
| --- | --- | --- | --- |
| 1 | Signing makes the client and stops. Project and advance invoice are separate forms that receive only the client | `signProposal` in `packages/db/src/sales-docs.ts`; `invoices/new` and `projects/new` read only `client` | M17, M18 |
| 2 | A quote can't become an invoice in the app. `invoices.quote_id` and `projects.proposal_id` exist but no screen fills them | `apps/web/lib/data/db` | M17 |
| 3 | Payment terms are text in the proposal, so nothing can be billed from them | proposal blocks | M17 |
| 4 | An invoice can't point to a phase or sign-off | `invoices` has `project_id` and `quote_id` only | M17 |
| 5 | "Retainer" is a label on a project with no billing behind it | `projects.type` | M19 |
| 6 | TDS isn't handled. A client who deducts it leaves an invoice part-paid forever, and still getting reminders | no mention in code or docs | M20 |
| 7 | No credit notes, receipts or GST return export | same | M20 |
| 8 | No files or questionnaires; client to-dos are only sign-offs and dues | no `files` table yet | M21 |
| 9 | No change requests, so extra work goes unbilled | — | M22 |
| 10 | No time or cost, so no profit | — | M24 |
| 11 | Every task needs a project; no repeats, estimates or start dates | `tasks` | M25 |
| 12 | Events notify people but never start the next step | `deliverEvent` | M18 |

## India facts that shape the build

Confirm the tax points with the chartered accountant (question 10).

- **TDS moved to section 393** of the Income-tax Act, 2025 for payments from 1 April 2026 (was 194J and 194C). One published table gives technical services 2% and professional services 10%, above ₹50,000 a year (I1). Which applies to web and design work is the CA's call.
- **Recurring payments** up to ₹15,000 can run without a fresh OTP once a mandate is set up (I2, press reports of the April 2026 framework). UPI Autopay needs the customer told at least 24 hours before each debit (I3). So autopay suits care plans; bigger retainers keep the pay link.
- **WhatsApp charges per message,** by category and country. Since 1 October 2026 replies are charged too, after 1,000 free service messages per number each month (I4). Read the INR rate card before setting a plan allowance.
- **IndiaMART pushes leads in real time** to a web address, for its paid sellers only (I5).

## Corrections to earlier research

- **F8 and insight 6** said no one presents handoff as a feature. Clienter documents a handoff package and a vault. Handoff stays in our plan as something to do better, not as something only we do.
- **F7** said most tools only offer trials. Clienter, Assembly, Teamwork.com and Refrens have free plans. "Free forever" is no longer a difference by itself.
- **The positioning map** puts us alone at "whole journey, built for India". Clienter sits there too.
- **"Flat price per workspace"** is shared with Clienter, SuiteDash, Plutio and ManyRequests.

## Sources (read 31 December 2026)

**Clienter:** C1 [llms-full.txt](https://clienter.co.in/llms-full.txt) · C2 [pricing](https://clienter.co.in/pricing) and [pricing.md](https://clienter.co.in/pricing.md) · C3 [lead integrations](https://clienter.co.in/features/lead-integrations) · C4 [converting leads](https://clienter.co.in/docs/leads/converting) · C5 [progress](https://clienter.co.in/docs/projects/progress) · C6 [retainers](https://clienter.co.in/docs/projects/retainer) and [auto-invoicing](https://clienter.co.in/docs/invoicing/auto-invoice) · C7 [recurring tasks](https://clienter.co.in/docs/tasks/recurring) · C8 [onboarding](https://clienter.co.in/docs/agency-workflows/onboarding) · C9 [delivery](https://clienter.co.in/docs/agency-workflows/delivery) · C10 [portal](https://clienter.co.in/docs/portal/features), [vault](https://clienter.co.in/docs/projects/secrets-vault), [domains and hosting](https://clienter.co.in/docs/projects/domain-hosting) · C11 [payments](https://clienter.co.in/docs/invoicing/payments) and [reminders](https://clienter.co.in/docs/invoicing/reminders) · C12 [payouts](https://clienter.co.in/docs/team/payouts) · C13 [forecast](https://clienter.co.in/docs/dashboard/forecast) · C14 [partner programme](https://clienter.co.in/docs/partner-program/how-it-works) · C15 [FAQ](https://clienter.co.in/faq) · [terms](https://clienter.co.in/terms)

**Others:** [HoneyBook pricing](https://www.honeybook.com/pricing) and [automations](https://www.honeybook.com/automations) · [Dubsado](https://www.dubsado.com/llm-info) · [Bonsai](https://www.hellobonsai.com/pricing) · [Moxie](https://www.withmoxie.com/pricing) · [Plutio](https://www.plutio.com/pricing) · [Productive](https://productive.io/pricing/) · [Teamwork.com](https://www.teamwork.com/pricing/) · [Scoro](https://www.scoro.com/pricing/) · [ManyRequests pricing](https://www.manyrequests.com/pricing) and [features](https://www.manyrequests.com/features) · [Assembly](https://assembly.com/pricing) · [SuiteDash pricing](https://suitedash.com/pricing/) and [features](https://suitedash.com/features/) · [Agiled](https://agiled.app/pricing) · [Taskip](https://taskip.net/) · [Clientjoy](https://www.clientjoy.io/pricing) · [AgencyAnalytics](https://agencyanalytics.com/pricing) · [Refrens](https://www.refrens.com/pricing) · [BillTrio](https://billtrio.com/) · AgencFlow through [Capterra](https://www.capterra.com/p/10037775/AgencFlow/) search results · HighLevel through search results

**India:** I1 [TDS table, TaxGuru](https://taxguru.in/income-tax/tds-rates-thresholds-fy-2026-27-effective-01-04-2026-income-tax-act-2025.html) · I2 [e-mandate limit, Business Today](https://www.businesstoday.in/personal-finance/news/story/rbi-caps-recurring-payments-at-rs15000-without-otp-under-new-e-mandate-framework-526759-2026-04-21) · I3 [UPI Autopay, Razorpay](https://razorpay.com/docs/payments/recurring-payments/upi/) · I4 [WhatsApp pricing, Meta](https://developers.facebook.com/docs/whatsapp/pricing) · I5 [IndiaMART push API](https://help.indiamart.com/knowledge-base/integration-of-indiamarts-lead-manager-crm-push-api-with-third-party-crms-real-time-push-of-leads)
