// Server only. Billing plans on the database, in the shapes the screens use (see ../billing.ts
// for the example-mode versions). Every query runs as the member, so RLS decides what they see:
// a part is readable by whoever may read its project's invoices.
import {
  billingState,
  readBillingLines,
  type ScheduleDue,
  type StoredBillingLine,
} from '@agency-os/core';
import {
  createInvoiceFromBillingItem,
  getBillingItem,
  getClient,
  getInvoices,
  getProject,
  getQuote,
  issueInvoice,
  listBillingItems,
  localDate,
  projectForQuote,
  projectStart,
  workspaceSettings,
  type Tx,
} from '@agency-os/db';
import { asMember, linkSecret, type WorkspaceCtx } from '../../server/workspace';
import type { BillingPartView, PartInvoiceInput, ProjectStart, StartFrom } from '../billing';
import type { BillingRow } from '../types';
import { invoiceSent } from './invoices';

type DbBillingItem = Awaited<ReturnType<typeof listBillingItems>>[number];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The workspace's own calendar date. */
async function dateIn(tx: Tx, workspaceId: string, now: Date) {
  return localDate(now, (await workspaceSettings(tx, workspaceId)).timeZone);
}

export async function todayFor(ctx: WorkspaceCtx, now = new Date()): Promise<string> {
  return asMember(ctx, (tx) => dateIn(tx, ctx.workspaceId, now));
}

function dueOf(r: DbBillingItem): ScheduleDue {
  if (r.dueKind === 'phase') return { kind: 'phase', phase: r.phaseName ?? '' };
  if (r.dueKind === 'date' && r.dueOn) return { kind: 'date', on: r.dueOn };
  return { kind: 'signing' };
}

function rowFromDb(r: DbBillingItem, today: string): BillingRow {
  const due = dueOf(r);
  // A cancelled invoice no longer bills the part, so the part doesn't show it.
  const live = r.invoiceStatus !== null && r.invoiceStatus !== 'cancelled';
  return {
    id: r.id,
    projectId: r.projectId,
    quoteId: r.quoteId,
    position: r.position,
    label: r.label,
    percentBp: r.percentBp,
    due,
    currency: r.currency,
    totalMinor: r.amountMinor,
    lines: readBillingLines(r.lines as StoredBillingLine[]),
    invoiceId: live ? r.invoiceId : null,
    invoiceNumber: live ? r.invoiceNumber : null,
    state: billingState({
      due,
      phase: r.phaseStatus ? { status: r.phaseStatus, gateStatus: r.gateStatus } : null,
      invoiceStatus: r.invoiceStatus,
      today,
    }),
    example: r.isExample || undefined,
  };
}

export async function projectForQuoteFor(ctx: WorkspaceCtx, quoteId: string) {
  if (!UUID.test(quoteId)) return null;
  return asMember(ctx, (tx) => projectForQuote(tx, quoteId));
}

export async function projectStartFor(
  ctx: WorkspaceCtx,
  from: StartFrom,
): Promise<ProjectStart | null> {
  const id = from.proposalId ?? from.quoteId;
  if (!id || !UUID.test(id)) return null;
  return asMember(ctx, async (tx) => {
    const start = await projectStart(
      tx,
      from.proposalId ? { proposalId: from.proposalId } : { quoteId: from.quoteId },
    );
    // Someone in two workspaces can read both; this link is for the one in the address.
    const quote = start && (await getQuote(tx, start.quoteId));
    return quote?.workspaceId === ctx.workspaceId ? start : null;
  });
}

/** The parts of these projects, with their states today. */
export async function billingRowsFor(
  ctx: WorkspaceCtx,
  projectIds: string[],
  now = new Date(),
): Promise<BillingRow[]> {
  if (!projectIds.length) return [];
  return asMember(ctx, async (tx) => {
    const today = await dateIn(tx, ctx.workspaceId, now);
    return (await listBillingItems(tx, projectIds)).map((r) => rowFromDb(r, today));
  });
}

/** A project's parts, and what its issued invoices come to and have been paid. */
export async function billingFor(ctx: WorkspaceCtx, projectId: string, now = new Date()) {
  if (!UUID.test(projectId)) return null;
  return asMember(ctx, async (tx) => {
    const items = (await listBillingItems(tx, [projectId])).filter(
      (r) => r.workspaceId === ctx.workspaceId,
    );
    if (!items.length) return null;
    const today = await dateIn(tx, ctx.workspaceId, now);
    const rows = items.map((r) => rowFromDb(r, today));
    const issued = rows.flatMap((r) => (r.invoiceId && r.state !== 'draft' ? [r.invoiceId] : []));
    const invoices = (await getInvoices(tx, issued, { now })).map(({ row }) => ({
      totalMinor: row.totalMinor,
      // Tax the client deducted is their payment too, made to the government.
      paidMinor: row.amountPaidMinor + row.tdsMinor,
    }));
    return { rows, invoices };
  });
}

export async function billingPartFor(
  ctx: WorkspaceCtx,
  id: string,
  now = new Date(),
): Promise<BillingPartView | null> {
  if (!UUID.test(id)) return null;
  return asMember(ctx, async (tx) => {
    const item = await getBillingItem(tx, id);
    if (!item || item.workspaceId !== ctx.workspaceId) return null;
    const project = await getProject(tx, item.projectId);
    const client = project && (await getClient(tx, project.clientId));
    if (!project || project.deletedAt || !client) return null;
    return {
      part: rowFromDb(item, await dateIn(tx, ctx.workspaceId, now)),
      projectName: project.name,
      clientName: client.name,
      clientId: client.id,
    };
  });
}

/** Saves a part's invoice as a draft and, when asked, issues it in the same transaction. */
export async function createInvoiceFromPartFor(
  ctx: WorkspaceCtx,
  id: string,
  input: PartInvoiceInput,
  now = new Date(),
): Promise<string> {
  const invoiceId = await asMember(ctx, async (tx) => {
    const created = await createInvoiceFromBillingItem(
      tx,
      ctx.workspaceId,
      id,
      { dueOn: input.dueOn, exchangeRate: input.exchangeRate, reminders: input.reminders },
      ctx.session.userId,
      now,
    );
    if (input.issue)
      await issueInvoice(tx, created, ctx.session.userId, { secret: linkSecret(), now });
    return created;
  });
  if (input.issue) await invoiceSent(ctx, invoiceId);
  return invoiceId;
}
