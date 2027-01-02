// Server only. Carrying a quote forward (M17): the project it starts, the parts it is billed in
// and an invoice for each part. The split, the GST and each part's state come from packages/core.
import { randomBytes } from 'node:crypto';
import {
  billingInvoiceLines,
  billingState,
  BLANK_TEMPLATE,
  can,
  DEFAULT_SCHEDULE,
  emptyParts,
  formatInvoiceNumber,
  nextToBill,
  scopeOf,
  SEVEN_PHASES,
  splitQuote,
  type BillingFacts,
  type InvoiceTotals,
  type PaymentSchedule,
} from '@agency-os/core';
import { AccountError } from '@agency-os/db';
import type { InvoiceInput } from '../forms';
import { ctxFor } from './ctx';
import * as dbBilling from './db/billing';
import { newId, store } from './shared';
import type { BillingItem, BillingRow, Invoice, Project } from './types';
import { invoiceState, invoiceTotals, istDate, quoteTotals } from './views';

/** What a project is started from: a proposal, or a quote that needs none. */
export type StartFrom = { proposalId?: string; quoteId?: string };

/** What a project takes from its quote or signed proposal, or why it can't start yet. */
export type ProjectStart = {
  quoteId: string;
  proposalId: string | null;
  quoteNumber: string;
  name: string;
  clientId: string | null;
  clientName: string;
  currency: string;
  /** The quote before GST. */
  budgetMinor: bigint;
  scope: { included: string[]; excluded: string[] };
  schedule: PaymentSchedule;
  /** The project already started from this quote. */
  existing: { id: string; name: string } | null;
  /** An invoice that already bills this quote; a project's plan would bill it again. */
  invoice: { id: string; number: string | null } | null;
  blocked: 'no_client' | 'not_signed' | 'declined' | null;
};

/** A project's billing plan as its page shows it. */
export type ProjectBilling = {
  rows: BillingRow[];
  /** The part to act on next; null when nothing is ready or waiting to be sent. */
  next: BillingRow | null;
  totalMinor: bigint;
  /** Issued invoices only; a draft or a cancelled invoice isn't billed yet. */
  invoicedMinor: bigint;
  paidMinor: bigint;
  currency: string;
  /** Whether the person may create the next invoice. */
  canBill: boolean;
};

export type BillingPartView = {
  part: BillingRow;
  projectName: string;
  clientName: string;
  clientId: string;
};

export type PartInvoiceInput = {
  dueOn: string;
  exchangeRate: string | null;
  reminders: boolean;
  issue: boolean;
};

// ---------- Starting a project ----------

/** The project already started from a quote, if there is one. */
export async function projectForQuote(
  quoteId: string,
  slug?: string,
): Promise<{ id: string; name: string } | null> {
  const ctx = await ctxFor(slug);
  if (ctx) return dbBilling.projectForQuoteFor(ctx, quoteId);
  const p = store().projects.find((x) => x.quoteId === quoteId);
  return p ? { id: p.id, name: p.name } : null;
}

/** Everything a new project is filled in with; null when the quote or proposal isn't there. */
export async function projectStart(from: StartFrom, slug?: string): Promise<ProjectStart | null> {
  const ctx = await ctxFor(slug);
  return ctx ? dbBilling.projectStartFor(ctx, from) : exampleStart(from);
}

function exampleStart({ proposalId, quoteId }: StartFrom): ProjectStart | null {
  const s = store();
  const asked = proposalId ? s.proposals.find((p) => p.id === proposalId) : undefined;
  if (proposalId && !asked) return null;
  const quote = s.quotes.find((q) => q.id === (asked?.quoteId ?? quoteId));
  if (!quote) return null;
  const proposal = asked ?? s.proposals.find((p) => p.quoteId === quote.id);
  const client = s.clients.find((c) => c.id === quote.clientId);
  const totals = quoteTotals(quote, s.settings);
  const scope = proposal?.blocks.find((b) => b.type === 'scope');
  const existing = s.projects.find((p) => p.quoteId === quote.id);
  const invoice = s.invoices.find((i) => i.quoteId === quote.id && !i.cancelled);
  const clientName = client?.name ?? quote.recipient;
  return {
    quoteId: quote.id,
    proposalId: proposal?.id ?? null,
    quoteNumber: quote.number,
    name: `${quote.lines[0]?.description ?? 'Project'} for ${clientName}`,
    clientId: client?.id ?? null,
    clientName,
    currency: quote.currency,
    budgetMinor: totals.subtotal.amountMinor,
    scope:
      scope && scope.included.length + scope.excluded.length
        ? { included: [...scope.included], excluded: [...scope.excluded] }
        : { included: quote.lines.map((l) => l.description), excluded: [] },
    schedule: scheduleFor(quote.schedule, totals, 'seven_phases'),
    existing: existing ? { id: existing.id, name: existing.name } : null,
    invoice: invoice ? { id: invoice.id, number: invoice.number } : null,
    blocked:
      proposal?.status === 'declined'
        ? 'declined'
        : proposal && proposal.status !== 'accepted'
          ? 'not_signed'
          : client
            ? null
            : 'no_client',
  };
}

const ONE_PART: PaymentSchedule = [
  { label: 'Full payment', percentBp: 10_000, due: { kind: 'signing' } },
];

/**
 * The quote's own schedule. A quote made before schedules gets the default one, or a single part
 * when the template has no Build phase or a half would come to nothing.
 */
function scheduleFor(
  own: PaymentSchedule | null,
  totals: InvoiceTotals,
  template: Project['template'],
): PaymentSchedule {
  if (own) return own;
  if (template !== 'seven_phases') return ONE_PART;
  return emptyParts(splitQuote(totals, DEFAULT_SCHEDULE)).length ? ONE_PART : DEFAULT_SCHEDULE;
}

const START_ERRORS = {
  declined: 'quote_declined',
  not_signed: 'proposal_not_signed',
  no_client: 'quote_no_client',
} as const;

/** Example mode: what the new project is made from, refused for the reasons the database gives. */
export function exampleProjectStart(from: StartFrom) {
  const start = exampleStart(from);
  if (!start) throw new AccountError('quote_not_found');
  if (start.existing) throw new AccountError('quote_has_project');
  if (start.blocked || !start.clientId)
    throw new AccountError(START_ERRORS[start.blocked ?? 'no_client']);
  return { ...start, clientId: start.clientId };
}

/** Example mode: the new project's billing plan, split from its quote. */
export function addExampleBilling(project: Pick<Project, 'id' | 'template'>, quoteId: string) {
  const s = store();
  const quote = s.quotes.find((q) => q.id === quoteId);
  if (!quote) throw new AccountError('quote_not_found');
  const totals = quoteTotals(quote, s.settings);
  splitQuote(totals, scheduleFor(quote.schedule, totals, project.template)).forEach((part, n) =>
    s.billingItems.push({
      id: newId('part'),
      projectId: project.id,
      quoteId,
      position: n,
      label: part.label,
      percentBp: part.percentBp,
      due: part.due,
      currency: quote.currency,
      totalMinor: part.totalMinor,
      lines: part.lines,
      invoiceId: null,
    }),
  );
}

// ---------- The billing plan ----------

/** Where a phase stands in example mode, where a project keeps its place and its decisions. */
function phaseFacts(p: Project, name: string): BillingFacts['phase'] {
  const { phases } = p.template === 'seven_phases' ? SEVEN_PHASES : BLANK_TEMPLATE;
  const index = phases.findIndex((x) => x.name === name);
  if (index === -1) return null;
  const done = index < p.phase;
  const approved = done || p.gateHistory.find((g) => g.phase === name)?.decision === 'approved';
  return {
    status: done ? 'done' : index === p.phase ? 'in_progress' : 'not_started',
    gateStatus: phases[index]!.gate ? (approved ? 'approved' : 'not_started') : null,
  };
}

/** The invoice that bills a part now; a cancelled one doesn't count. */
function liveInvoice(item: BillingItem) {
  const s = store();
  const invoice = s.invoices.find((i) => i.id === item.invoiceId && !i.cancelled);
  const client = invoice && s.clients.find((c) => c.id === invoice.clientId);
  if (!invoice || !client) return null;
  const { total } = invoiceTotals(invoice, client, s.settings);
  return { invoice, total: total.amountMinor, state: invoiceState(invoice, total.amountMinor) };
}

function exampleRow(item: BillingItem, project: Project): BillingRow {
  const live = liveInvoice(item);
  return {
    ...item,
    invoiceId: live?.invoice.id ?? null,
    invoiceNumber: live?.invoice.number ?? null,
    state: billingState({
      due: item.due,
      phase: item.due.kind === 'phase' ? phaseFacts(project, item.due.phase) : null,
      invoiceStatus: live
        ? live.state.status === 'draft' || live.state.status === 'paid'
          ? live.state.status
          : 'issued'
        : null,
      today: istDate(new Date()),
    }),
  };
}

/** A project's billing plan; null without one, or when the person may not read invoices. */
export async function projectBilling(
  projectId: string,
  slug?: string,
): Promise<ProjectBilling | null> {
  const ctx = await ctxFor(slug);
  if (ctx) {
    if (!scopeOf(ctx.role, 'invoices.read')) return null;
    const found = await dbBilling.billingFor(ctx, projectId);
    return found && summary(found.rows, found.invoices, can(ctx.role, 'invoices.write'));
  }
  const project = store().projects.find((p) => p.id === projectId);
  const items = store()
    .billingItems.filter((b) => b.projectId === projectId)
    .sort((a, b) => a.position - b.position);
  if (!project || !items.length) return null;
  const invoices = items.flatMap((item) => {
    const live = liveInvoice(item);
    return live?.invoice.number
      ? [{ totalMinor: live.total, paidMinor: live.state.paidMinor + live.state.tdsMinor }]
      : [];
  });
  return summary(
    items.map((item) => exampleRow(item, project)),
    invoices,
    true,
  );
}

function summary(
  rows: BillingRow[],
  issued: { totalMinor: bigint; paidMinor: bigint }[],
  canBill: boolean,
): ProjectBilling {
  const sum = (list: bigint[]) => list.reduce((a, b) => a + b, 0n);
  return {
    rows,
    next: nextToBill(rows),
    totalMinor: sum(rows.map((r) => r.totalMinor)),
    invoicedMinor: sum(issued.map((i) => i.totalMinor)),
    paidMinor: sum(issued.map((i) => i.paidMinor)),
    currency: rows[0]!.currency,
    canBill,
  };
}

/** One part, for the invoice made from it. */
export async function billingPart(id: string, slug?: string): Promise<BillingPartView | null> {
  const ctx = await ctxFor(slug);
  if (ctx) return dbBilling.billingPartFor(ctx, id);
  const s = store();
  const item = s.billingItems.find((b) => b.id === id);
  const project = s.projects.find((p) => p.id === item?.projectId);
  const client = s.clients.find((c) => c.id === project?.clientId);
  if (!item || !project || !client) return null;
  return {
    part: exampleRow(item, project),
    projectName: project.name,
    clientName: client.name,
    clientId: client.id,
  };
}

/** Every part the person can see, for the data export. */
export function exampleBillingRows(): BillingRow[] {
  const s = store();
  return s.billingItems.flatMap((item) => {
    const project = s.projects.find((p) => p.id === item.projectId);
    return project ? [exampleRow(item, project)] : [];
  });
}

// ---------- Invoices ----------

/**
 * An invoice for one part of a project's billing plan. The client, project, quote, currency and
 * lines come from the part; the form only gives the due date, exchange rate and reminders.
 */
export async function createInvoiceFromPart(
  id: string,
  input: PartInvoiceInput,
  slug?: string,
): Promise<string> {
  const ctx = await ctxFor(slug);
  if (ctx) return dbBilling.createInvoiceFromPartFor(ctx, id, input);
  const s = store();
  const item = s.billingItems.find((b) => b.id === id);
  const project = s.projects.find((p) => p.id === item?.projectId);
  if (!item || !project) throw new AccountError('billing_item_not_found');
  if (liveInvoice(item)) throw new AccountError('billing_item_billed');
  if (item.currency !== 'INR' && !input.exchangeRate)
    throw new AccountError('exchange_rate_required');
  item.invoiceId = addExampleInvoice(
    {
      ...input,
      clientId: project.clientId,
      currency: item.currency,
      exchangeRate: item.currency === 'INR' ? null : input.exchangeRate,
      lines: billingInvoiceLines(item.lines, item),
      quoteId: item.quoteId,
    },
    { projectId: project.id, billingItemId: item.id },
  );
  return item.invoiceId;
}

/** Example mode: the next number in the series, taken. */
export function takeInvoiceNumber(): string {
  const s = store();
  s.invoiceSequence += 1;
  return formatInvoiceNumber(s.settings.invoicePrefix, new Date(), s.invoiceSequence);
}

/** Example mode: adds an invoice, with a number when it is issued straight away. */
export function addExampleInvoice(
  input: InvoiceInput,
  links: Pick<Invoice, 'projectId' | 'billingItemId'> = { projectId: null, billingItemId: null },
): string {
  const id = newId('inv');
  store().invoices.unshift({
    id,
    number: input.issue ? takeInvoiceNumber() : null,
    clientId: input.clientId,
    ...links,
    quoteId: input.quoteId ?? null,
    currency: input.currency,
    issuedOn: input.issue ? istDate(new Date()) : null,
    dueOn: input.dueOn,
    lines: input.lines,
    exchangeRate: input.exchangeRate,
    payments: [],
    reminders: input.reminders,
    remindersSent: [],
    payToken: randomBytes(16).toString('base64url'),
    createdAt: new Date().toISOString(),
  });
  return id;
}

/** Refuses an invoice from a quote that isn't this client's, or that a project already bills. */
export async function checkInvoiceQuote(quoteId: string, clientId: string, slug?: string) {
  const start = await projectStart({ quoteId }, slug);
  if (!start) throw new AccountError('quote_not_found');
  if (start.existing) throw new AccountError('quote_has_project');
  if (start.blocked) throw new AccountError(START_ERRORS[start.blocked]);
  if (start.clientId !== clientId)
    throw new AccountError(
      'quote_other_client',
      `Quote ${start.quoteNumber} is for ${start.clientName}. Pick them as the client.`,
    );
}

/** What the person may do with invoices, for the buttons a screen shows. */
export async function invoiceRights(slug?: string) {
  const ctx = await ctxFor(slug);
  return {
    write: !ctx || can(ctx.role, 'invoices.write'),
    delete: !ctx || can(ctx.role, 'invoices.delete'),
  };
}

/** Today's date where the workspace is (its time zone), YYYY-MM-DD. */
export async function workspaceToday(slug?: string, now = new Date()): Promise<string> {
  const ctx = await ctxFor(slug);
  return ctx ? dbBilling.todayFor(ctx, now) : istDate(now);
}
