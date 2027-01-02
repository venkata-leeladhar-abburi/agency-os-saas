/**
 * The automations (docs/02-product/automations.md): each is one plain sentence with a switch.
 *
 * To add one:
 *  1. Here: one entry in AUTOMATIONS (its sentence, group, default, the event it listens to, who
 *     could do it by hand, when there's nothing left to do, and its words). Settings, Today and
 *     the runner pick it up from here.
 *  2. In packages/db/src/automations/handlers.ts: one handler with the same key (load the facts,
 *     do the step by calling the function a person's click calls). TypeScript asks for it.
 *     In apps/web/lib/data/automations-example.ts: the same for the example workspace.
 *  3. Only when it needs a new event: add it to EVENT_KINDS, then write it beside the change with
 *     emitEvent(tx, ...) (jobs, webhooks and public links), a trigger that calls emit_event()
 *     (changes members make), or a line in emitTimedEvents (something that is due today).
 */
import { formatDate } from '../dates';
import { formatMoney } from '../money';
import type { Permission } from '../permissions';

export const AUTOMATION_GROUPS = {
  win: 'Win the work',
  start: 'Start the project',
  deliver: 'Deliver',
  paid: 'Get paid',
  grow: 'Finish and grow',
} as const;
export type AutomationGroup = keyof typeof AUTOMATION_GROUPS;

export const AUTOMATION_MODES = ['do', 'ask', 'off'] as const;
export type AutomationMode = (typeof AUTOMATION_MODES)[number];
export const MODE_LABELS: Record<AutomationMode, string> = {
  do: 'Do it',
  ask: 'Ask me first',
  off: 'Off',
};

/** What can start an automation. Each is a row in `events`, written with the change itself. */
export const EVENT_KINDS = [
  'proposal.viewed',
  'proposal.signed',
  'proposal.unsigned',
  'proposal.expiring',
  'lead.idle',
  'project.started',
  'checklist.finished',
  'gate.requested',
  'gate.approved',
  'gate.waiting',
  'gate.overdue',
  'payment.recorded',
  'invoice.paid',
] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

/** A step as Ready for you shows it, worked out when it's prepared and kept with it. */
export type PreparedStep = {
  title: string;
  detail: string;
  /** The button that approves it: a verb. */
  approve: string;
  /** The words the client gets, which can be changed before approving. */
  message?: string;
  /** Where to do it by hand instead, inside the workspace: "/invoices/new?part=…". */
  edit?: string;
  /** Set when only a person can finish it (a missing exchange rate): why. It always asks. */
  needsPerson?: string;
};

export type Automation<F> = {
  /** Its number in the catalogue in automations.md. */
  number: number;
  group: AutomationGroup;
  when: string;
  then: string;
  on: EventKind;
  default: AutomationMode;
  /** For the timed ones: how many days. */
  days?: number;
  /** Who could do it by hand: only they see it waiting, and it runs with their access. */
  needs: Permission;
  /** Why there is nothing to do (any more), or null when there is. */
  settled: (facts: F) => string | null;
  prepare: (facts: F) => PreparedStep;
  /** For the record's activity, after the name: "started Design because …". */
  did: (facts: F) => string;
};

// ---- What each automation needs to know ----

export type ProposalFacts = {
  title: string;
  client: string;
  status: 'draft' | 'sent' | 'viewed' | 'signed' | 'declined' | 'expired';
  /** YYYY-MM-DD. */
  expiresOn: string;
  /** Where the proposal was sent. */
  email: string | null;
};

export type LeadFacts = { name: string; open: boolean; hasFollowUp: boolean };

export type StartFacts = {
  proposalId: string;
  signed: boolean;
  client: string | null;
  name: string;
  budgetMinor: bigint | null;
  currency: string;
  /** The project already started from it. */
  existing: string | null;
};

export type BillFacts = {
  project: string;
  client: string;
  /** What made it due: "Acme Labs signed", "Designs was approved". */
  because: string;
  /** The parts due now that have no invoice yet. */
  parts: { id: string; label: string; amountMinor: bigint }[];
  currency: string;
  /** Not the workspace's own currency: a person adds the exchange rate. */
  foreign: boolean;
  /** An invoice that bills the same quote outside the plan. */
  otherInvoice: string | null;
};

export type PortalFacts = {
  clientId: string;
  client: string;
  contact: string | null;
  email: string | null;
  invited: boolean;
};

export type PhaseFacts = {
  projectId: string;
  project: string;
  because: string;
  /** Why this event doesn't start a phase (the invoice wasn't the advance, say). */
  notDue: string | null;
  phase: string | null;
  started: boolean;
};

export type SignoffFacts = {
  projectId: string;
  project: string;
  phase: string;
  gate: string | null;
  gateStatus: 'not_started' | 'waiting' | 'approved' | 'changes_requested' | 'skipped' | null;
  approver: string;
  /** Every item on the phase's checklist is ticked. */
  finished: boolean;
};

export type WaitingFacts = {
  projectId: string;
  project: string;
  gate: string;
  waiting: boolean;
  approver: string;
  email: string | null;
  days: number;
};

const settledProposal = (p: ProposalFacts) =>
  p.status === 'signed'
    ? `${p.client} has signed.`
    : p.status === 'declined'
      ? `${p.client} declined.`
      : p.status === 'expired'
        ? 'The proposal has expired.'
        : p.status === 'draft'
          ? 'The proposal isn’t sent.'
          : p.email
            ? null
            : 'There is no email address to write to.';

const invoiceOf = (f: BillFacts) => ({
  amount: formatMoney(
    f.parts.reduce((sum, p) => sum + p.amountMinor, 0n),
    f.currency,
  ),
  parts: f.parts.map((p) => p.label).join(' and '),
});

const settledBill = (f: BillFacts) =>
  f.otherInvoice
    ? `Invoice ${f.otherInvoice} already bills this quote.`
    : f.parts.length
      ? null
      : 'Everything due here already has an invoice.';

const prepareBill = (f: BillFacts): PreparedStep => {
  const { amount, parts } = invoiceOf(f);
  return {
    title: `${amount} invoice for ${f.client}`,
    detail: `${parts} · ${f.project}. ${f.because}.`,
    approve: 'Create draft',
    edit: `/invoices/new?part=${f.parts[0]!.id}`,
    ...(f.foreign ? { needsPerson: 'Add today’s exchange rate to create this invoice.' } : {}),
  };
};

const didBill = (f: BillFacts) => {
  const { amount, parts } = invoiceOf(f);
  return `drafted the ${amount} invoice for ${parts}. ${f.because}`;
};

const settledPhase = (f: PhaseFacts) =>
  f.notDue ??
  (f.started
    ? 'The next phase has already started.'
    : f.phase
      ? null
      : 'There is no phase left to start.');

const preparePhase = (f: PhaseFacts): PreparedStep => ({
  title: `Start ${f.phase} on ${f.project}`,
  detail: `${f.because}.`,
  approve: 'Start phase',
  edit: `/projects/${f.projectId}`,
});

const didPhase = (f: PhaseFacts) => `started ${f.phase}. ${f.because}`;

const settledWaiting = (f: WaitingFacts) =>
  f.waiting ? null : `“${f.gate}” is no longer waiting for approval.`;

const define = <F>(automation: Automation<F>) => automation;

/** In the order they run when one event starts several. */
export const AUTOMATIONS = {
  proposal_nudge: define<ProposalFacts>({
    number: 3,
    group: 'win',
    when: 'A proposal is opened but not signed for 3 days',
    then: 'Prepare a short nudge to the client',
    on: 'proposal.unsigned',
    default: 'ask',
    days: 3,
    needs: 'sales_docs.write',
    settled: settledProposal,
    prepare: (p) => ({
      title: `Nudge ${p.client} about their proposal`,
      detail: `Opened but not signed for 3 days. Email to ${p.email}.`,
      approve: 'Send nudge',
      message:
        'I wanted to check whether you have everything you need to decide on our proposal. If something is unclear or should change, reply to this email and we’ll sort it out.',
    }),
    did: (p) => `queued a nudge to ${p.client}. The proposal was opened but not signed for 3 days`,
  }),

  proposal_last_reminder: define<ProposalFacts>({
    number: 4,
    group: 'win',
    when: 'A proposal expires in 2 days',
    then: 'Prepare a last reminder and tell the sender',
    on: 'proposal.expiring',
    default: 'ask',
    days: 2,
    needs: 'sales_docs.write',
    settled: settledProposal,
    prepare: (p) => ({
      title: `Remind ${p.client} before the proposal expires`,
      detail: `Expires on ${formatDate(p.expiresOn)}. Email to ${p.email}.`,
      approve: 'Send reminder',
      message: `Our proposal is open until ${formatDate(p.expiresOn)}. If you’d like to go ahead, you can sign it online before then. If you need more time, reply to this email.`,
    }),
    did: (p) =>
      `queued a last reminder to ${p.client}. The proposal expires on ${formatDate(p.expiresOn)}`,
  }),

  lead_follow_up: define<LeadFacts>({
    number: 5,
    group: 'win',
    when: 'A lead has no activity for 7 days',
    then: 'Put a follow-up in the owner’s Today',
    on: 'lead.idle',
    default: 'do',
    days: 7,
    needs: 'leads.write',
    settled: (l) =>
      !l.open
        ? 'The lead is won or lost.'
        : l.hasFollowUp
          ? 'The lead already has a follow-up.'
          : null,
    prepare: (l) => ({
      title: `Follow up ${l.name}`,
      detail: 'Nothing has happened on this lead for 7 days.',
      approve: 'Set follow-up for today',
    }),
    did: () => 'set a follow-up for today. Nothing had happened for 7 days',
  }),

  project_from_proposal: define<StartFacts>({
    number: 8,
    group: 'start',
    when: 'A proposal is signed',
    then: 'Create the project from your phases, with the budget, dates and scope from the proposal',
    on: 'proposal.signed',
    default: 'do',
    needs: 'projects.write',
    settled: (f) =>
      f.existing
        ? `“${f.existing}” was already started from this proposal.`
        : !f.signed
          ? 'The proposal isn’t signed.'
          : f.client
            ? null
            : 'The proposal has no client yet.',
    prepare: (f) => ({
      title: `Start “${f.name}”`,
      detail: `${f.client} signed the proposal.${
        f.budgetMinor === null ? '' : ` Budget ${formatMoney(f.budgetMinor, f.currency)}.`
      }`,
      approve: 'Create project',
      edit: `/projects/new?proposal=${f.proposalId}`,
    }),
    did: (f) => `created the project “${f.name}”. ${f.client} signed the proposal`,
  }),

  // Listens to the project, not the signature: the invoice is a part of the project's billing
  // plan, so it waits until the project is there, whoever starts it.
  advance_invoice: define<BillFacts>({
    number: 9,
    group: 'start',
    when: 'A proposal is signed and its project has started',
    then: 'Draft the advance invoice from the payment schedule',
    on: 'project.started',
    default: 'ask',
    needs: 'invoices.write',
    settled: settledBill,
    prepare: prepareBill,
    did: didBill,
  }),

  portal_invite: define<PortalFacts>({
    number: 10,
    group: 'start',
    when: 'A proposal is signed',
    then: 'Invite the client to the portal',
    on: 'proposal.signed',
    default: 'ask',
    needs: 'clients.write',
    settled: (f) =>
      f.invited
        ? `${f.client} is already invited to the portal.`
        : f.email
          ? null
          : 'There is no email address to invite.',
    prepare: (f) => ({
      title: `Invite ${f.client} to the portal`,
      detail: `${f.contact ?? f.client} gets an email at ${f.email} with a link to sign in.`,
      approve: 'Send invite',
      edit: `/clients/${f.clientId}`,
    }),
    did: (f) => `invited ${f.contact ?? f.client} to the portal. They signed the proposal`,
  }),

  first_phase: define<PhaseFacts>({
    number: 13,
    group: 'start',
    when: 'The advance is paid',
    then: 'Start the first phase and tell the team',
    on: 'invoice.paid',
    default: 'do',
    needs: 'projects.write',
    settled: settledPhase,
    prepare: preparePhase,
    did: didPhase,
  }),

  signoff_request: define<SignoffFacts>({
    number: 15,
    group: 'deliver',
    when: 'A phase’s checklist is finished',
    then: 'Prepare the sign-off request',
    on: 'checklist.finished',
    default: 'ask',
    needs: 'gates.request',
    settled: (f) =>
      !f.gate || f.gateStatus === null || f.gateStatus === 'skipped'
        ? 'This phase has no sign-off.'
        : f.gateStatus === 'waiting'
          ? `${f.approver} has already been asked.`
          : f.gateStatus === 'approved'
            ? 'This phase is already approved.'
            : f.finished
              ? null
              : 'The checklist has open items again.',
    prepare: (f) => ({
      title: `Ask ${f.approver} to approve “${f.gate}”`,
      detail: `The ${f.phase} checklist is finished · ${f.project}.`,
      approve: 'Request approval',
      message: `The ${f.phase} work is ready for you to look at.`,
    }),
    did: (f) => `asked ${f.approver} to approve “${f.gate}”. The ${f.phase} checklist was finished`,
  }),

  signoff_reminder: define<WaitingFacts>({
    number: 16,
    group: 'deliver',
    when: 'A sign-off waits 3 days',
    then: 'Remind the client',
    on: 'gate.waiting',
    default: 'do',
    days: 3,
    needs: 'gates.request',
    settled: (f) =>
      settledWaiting(f) ?? (f.email ? null : 'There is no email address to write to.'),
    prepare: (f) => ({
      title: `Remind ${f.approver} about “${f.gate}”`,
      detail: `Waiting for ${f.days} days · ${f.project}. Email to ${f.email}.`,
      approve: 'Send reminder',
      message: `“${f.gate}” is waiting for your approval. If something should change, you can say so there too.`,
    }),
    did: (f) =>
      `queued a reminder to ${f.approver} about “${f.gate}”. It had waited ${f.days} days`,
  }),

  signoff_overdue: define<WaitingFacts>({
    number: 16,
    group: 'deliver',
    when: 'A sign-off waits 5 days',
    then: 'Tell the project lead',
    on: 'gate.overdue',
    default: 'do',
    days: 5,
    needs: 'gates.request',
    settled: settledWaiting,
    prepare: (f) => ({
      title: `“${f.gate}” has waited ${f.days} days`,
      detail: `${f.approver} hasn’t answered · ${f.project}. A call may help.`,
      approve: 'Tell the project lead',
      edit: `/projects/${f.projectId}`,
    }),
    did: (f) =>
      `told the project lead that “${f.gate}” is still waiting. It had waited ${f.days} days`,
  }),

  next_phase: define<PhaseFacts>({
    number: 17,
    group: 'deliver',
    when: 'The client approves a phase',
    then: 'Close it and start the next one',
    on: 'gate.approved',
    default: 'do',
    needs: 'projects.write',
    settled: settledPhase,
    prepare: preparePhase,
    did: didPhase,
  }),

  phase_invoice: define<BillFacts>({
    number: 17,
    group: 'deliver',
    when: 'The client approves a phase',
    then: 'Draft that phase’s invoice',
    on: 'gate.approved',
    default: 'ask',
    needs: 'invoices.write',
    settled: settledBill,
    prepare: prepareBill,
    did: didBill,
  }),
} as const;

export type AutomationKey = keyof typeof AUTOMATIONS;
export type FactsOf<K extends AutomationKey> = Parameters<(typeof AUTOMATIONS)[K]['settled']>[0];
export const AUTOMATION_KEYS = Object.keys(AUTOMATIONS) as AutomationKey[];

export function isAutomationKey(key: string): key is AutomationKey {
  return Object.hasOwn(AUTOMATIONS, key);
}

export function isAutomationMode(mode: string): mode is AutomationMode {
  return (AUTOMATION_MODES as readonly string[]).includes(mode);
}

/** The catalogue entry, for whatever its facts are. */
export function automation<K extends AutomationKey>(key: K): Automation<FactsOf<K>> {
  return AUTOMATIONS[key] as unknown as Automation<FactsOf<K>>;
}

/** Which automations an event can start, in the order they run. */
export function automationsFor(kind: string): AutomationKey[] {
  return AUTOMATION_KEYS.filter((k) => AUTOMATIONS[k].on === kind);
}

/** The catalogue in its groups, for Settings; empty groups are left out. */
export function automationGroups(): { name: string; keys: AutomationKey[] }[] {
  return (Object.keys(AUTOMATION_GROUPS) as AutomationGroup[])
    .map((group) => ({
      name: AUTOMATION_GROUPS[group],
      keys: AUTOMATION_KEYS.filter((k) => AUTOMATIONS[k].group === group),
    }))
    .filter((g) => g.keys.length);
}
