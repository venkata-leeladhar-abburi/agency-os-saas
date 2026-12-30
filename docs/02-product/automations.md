# Automations: one step starts the next

How Agency OS connects its parts, so an agency enters something once and the next step is ready. Built in M17 and M18 and extended by every milestone after them (`../00-plan/build-plan.md`). Status: proposed 31 Dec 2026 (D-077, D-078).

## The idea

Every record comes from the one before it, and every finished step prepares the next.

```mermaid
flowchart LR
  E[Enquiry] --> L[Lead] --> Q[Quote] --> P[Proposal<br/>signed]
  P --> C[Client<br/>+ portal]
  P --> J[Project<br/>from your phases]
  P --> B[Billing plan]
  C --> F[Questionnaire<br/>+ files] --> J
  J --> G[Client approves<br/>a phase]
  G --> I[Invoice]
  B --> I --> Y[Paid by UPI<br/>matched]
  Y --> J
  R[Client request] --> X[Change request<br/>priced] --> I
  J --> T[Time + costs] --> M[Profit]
  Y --> M
  J --> H[Handoff<br/>accepted] --> V[Review<br/>+ case study]
  H --> K[Care plan<br/>+ renewals] --> I
  V --> E
```

## Rules

1. **No builder.** Each automation is one plain sentence with a switch. People choose; they don't assemble. A custom rule editor waits until beta agencies show they need it.
2. **Three settings:** **Do it**, **Ask me first**, **Off**.
3. **Ask first when it reaches a client or creates a bill.** The work is prepared and waits in Today under **Ready for you**, with one button to approve and one to edit. After five approvals in a row unedited, offer to switch that one to **Do it**. Never switch it silently.
4. **Already on.** A new workspace gets the defaults below. Nothing to set up on day one.
5. **Always explain.** Each automatic step shows in the record's activity: what happened, why, and a link to its setting. Undo where the step can be undone.
6. **Never twice.** One trigger causes one result, even if the job runs again.
7. **Stop when the reason is gone.** Paid cancels reminders; signed or declined cancels nudges; a reply cancels a chaser.
8. **Kind to clients.** At most one automatic message a day to a contact, 09:00 to 19:00 in their time zone. WhatsApp only with consent.
9. **Not metered.** Automations aren't counted or sold in packs. Which plans get which is question 26.

## The catalogue

"Now" means the behaviour is in the app today; its emails wait for Resend and Inngest.

### Win the work

| # | When | Then | Default | Built in |
| --- | --- | --- | --- | --- |
| 1 | An enquiry arrives | Make the lead, set a follow-up for the next working day, tell the owner | Do it | Now |
| 2 | An enquiry arrives | Reply with thanks and a link to book a call | Ask me first | M23 |
| 3 | A proposal is opened but not signed for 3 days | Prepare a short nudge | Ask me first | M18 |
| 4 | A proposal expires in 2 days | Prepare a last reminder and tell the sender | Ask me first | M18 |
| 5 | A lead has no activity for 7 days | Put a follow-up in the owner's Today | Do it | M18 |
| 6 | A lead arrives from Meta, Google Ads or IndiaMART | Make the lead with its source; join it to an existing one with the same phone or email | Do it | M34 |

### Start the project

| # | When | Then | Default | Built in |
| --- | --- | --- | --- | --- |
| 7 | A proposal is signed | Win the lead and make the client | Do it | Now |
| 8 | A proposal is signed | Create the project from the phase template, with budget, dates and scope from the proposal | Do it | M18 |
| 9 | A proposal is signed | Draft the advance invoice from the payment schedule | Ask me first | M18 |
| 10 | A proposal is signed | Invite the client to the portal | Ask me first | M18 |
| 11 | A project starts | Send the questionnaire for its service, and list what we need from the client | Ask me first | M21 |
| 12 | The questionnaire is overdue by 2 days | Remind the client | Do it | M21 |
| 13 | The advance is paid | Start the first phase and tell the team | Do it | M18 |

### Deliver

| # | When | Then | Default | Built in |
| --- | --- | --- | --- | --- |
| 14 | A phase starts | Create its tasks from the checklist and give them to the usual people | Do it | M25 |
| 15 | A phase's checklist is finished | Prepare the sign-off request | Ask me first | M18 |
| 16 | A sign-off waits 3 days | Remind the client, then tell the project lead after 5 | Do it | M18 |
| 17 | The client approves a phase | Close it, start the next, draft that phase's invoice | Next phase: do it. Invoice: ask | M18 |
| 18 | A client asks for something outside the scope | Offer to make it a priced change request | Ask me first | M22 |
| 19 | A change request is approved | Add the work to the project and the price to the billing plan | Do it | M22 |
| 20 | A meeting ends | Turn the notes into tasks | Ask me first | M31 |
| 21 | Friday, 16:00 | Draft the week's status report from finished tasks, sign-offs and what's next | Ask me first | M26 |
| 22 | A budget reaches 80% | Tell the project lead and owner | Do it | M24 |

### Get paid

| # | When | Then | Default | Built in |
| --- | --- | --- | --- | --- |
| 23 | An invoice is due soon, due, or late | Remind the client (3 days before, on the day, 3 and 7 days after) | Do it | Now |
| 24 | An online payment arrives | Match it, mark the invoice, stop reminders | Do it | Now (waits for Razorpay) |
| 25 | A payment is recorded | Send a receipt | Do it | M20 |
| 26 | A client says they paid, with proof | Pause reminders and ask finance to confirm | Do it | M20 |
| 27 | A client deducts TDS | Settle the invoice, and track the certificate until it arrives | Do it | M20 |
| 28 | A retainer's billing day comes | Draft the invoice | Ask me first | M19 |
| 29 | The month ends | Prepare the GST return export for the accountant | Do it | M20 |

### Finish and grow

| # | When | Then | Default | Built in |
| --- | --- | --- | --- | --- |
| 30 | A domain, hosting plan or certificate expires in 60, 30 or 7 days | Tell the lead, and draft the renewal invoice at 30 | Tell: do it. Invoice: ask | M27 |
| 31 | The last phase is approved | Build the handoff page from the project's links, files and guides, and draft the final invoice | Ask me first | M29 |
| 32 | The handoff is accepted | Ask for a review and offer a care plan | Ask me first | M36 |
| 33 | A review arrives with 4 or 5 stars | Draft a case study and a referral link | Ask me first | M36 |
| 34 | A project closes | Ask the team what they learned and save it to the knowledge base | Ask me first | M29 |

## How it works

- **Events.** Each change writes a row to `events` in the same transaction, so an event exists exactly when the change did. This is the pattern the email outbox already uses.
- **Rules.** `packages/core/automations` holds the catalogue and pure functions: given an event, the setting and the facts, return the steps. Fully unit-tested, like the tax code.
- **Runs.** An Inngest job reads new events, runs the rules through `withService(workspaceId)`, and records each result in `automation_runs`. A unique key on workspace, automation and event is what makes rule 6 true.
- **Waiting steps.** A run with status `waiting` holds the prepared draft and shows in Ready for you. Approving calls the same server action a person would, as that person, with their permissions and plan limits.
- **Timed ones** (3 days unsigned, 30 days to expiry) come from the morning job that already sends reminders, in the workspace's time zone.
- **Without Inngest** nothing is lost: events wait in the table until the job runs.

| New table | Main columns |
| --- | --- |
| `events` | `workspace_id`, `kind`, `subject_type`, `subject_id`, `payload`, `created_at`, `processed_at` |
| `automation_settings` | `workspace_id`, `automation`, `mode` (do, ask, off), `options`, `changed_by` |
| `automation_runs` | `workspace_id`, `automation`, `event_id`, `status` (done, waiting, dismissed, failed), `subject`, `result`, `decided_by`, `decided_at` |

All three have `workspace_id` and RLS. Only owners and admins change settings.

## Screens

- **Settings, Automations:** the sentences above in five groups, each with its three-way switch and "last ran".
- **Today, Ready for you:** drafts waiting for approval, newest first, at the top of the page.
- **On a record:** "Next" shows what will happen after this step, such as "When Priya approves, a ₹1,20,000 invoice will be ready for you".

Every screen has its empty, loading, error and no-access states, and works by keyboard and on a phone.

## How we'll know it works

Counted from our own data, with no targets until the beta gives a baseline: time from signature to project started; time from approval to invoice sent; share of prepared steps approved unedited; automations switched off, by which one.
