// Server only. TDS, receipts, "I've paid", credit notes and the GST month on the database, as the
// signed-in person (see ../india-money.ts for the example-mode versions).
import {
  AccountError,
  claimAsContact,
  claimByPayLink,
  claimNotified,
  confirmClaim,
  creditNoteInvoice,
  dismissClaim,
  draftCreditNote,
  gstMonth,
  issueCreditNote,
  listTdsCertificates,
  receiptFor,
  setTdsCertificates,
} from '@agency-os/db';
import { gstExport, type GstExport } from '@agency-os/core';
import type { PaymentInput } from '../../forms';
import { database } from '../../server/db';
import { emailsQueued } from '../../server/jobs';
import { asContact, type PortalCtx } from '../../server/portal';
import { asMember, type WorkspaceCtx } from '../../server/workspace';
import type { ClaimInput, CreditDraft, TdsRow } from '../money-types';
import { invoiceDetail } from './invoices';

export async function tdsRowsFor(ctx: WorkspaceCtx): Promise<TdsRow[]> {
  const rows = await asMember(ctx, (tx) => listTdsCertificates(tx, ctx.workspaceId));
  return rows.map((r) => ({
    id: r.id,
    clientId: r.clientId,
    client: r.clientName,
    invoiceId: r.invoiceId,
    invoiceNumber: r.invoiceNumber,
    deductedOn: r.deductedOn,
    section: r.section,
    financialYear: r.financialYear,
    quarter: r.quarter as TdsRow['quarter'],
    amountMinor: r.amountMinor,
    receivedOn: r.receivedOn,
  }));
}

export async function setCertificatesFor(
  ctx: WorkspaceCtx,
  ids: string[],
  receivedOn: string | null,
) {
  await asMember(ctx, (tx) =>
    setTdsCertificates(tx, ctx.workspaceId, ids, receivedOn, ctx.session.userId),
  );
}

export async function makeReceiptFor(ctx: WorkspaceCtx, paymentId: string) {
  await asMember(ctx, (tx) => receiptFor(tx, paymentId, ctx.session.userId));
}

export async function confirmClaimFor(ctx: WorkspaceCtx, claimId: string, input: PaymentInput) {
  await asMember(ctx, (tx) =>
    confirmClaim(
      tx,
      claimId,
      {
        amountMinor: input.amountMinor,
        receivedOn: input.receivedOn,
        method: input.method,
        reference: input.reference,
        tdsMinor: input.tdsMinor,
        tdsSection: input.tdsSection,
      },
      ctx.session.userId,
    ),
  );
}

export async function dismissClaimFor(ctx: WorkspaceCtx, claimId: string) {
  await asMember(ctx, (tx) => dismissClaim(tx, claimId, ctx.session.userId));
}

/** "I've paid" from the pay link; the people who do the invoices hear about it. */
export async function claimByTokenFor(token: string, input: ClaimInput, db = database()) {
  if (!db) throw new AccountError('invoice_link_invalid');
  const { workspaceId } = await claimByPayLink(db, token, input);
  await emailsQueued(workspaceId);
}

export async function claimInPortalFor(pc: PortalCtx, invoiceId: string, input: ClaimInput) {
  const id = await asContact(pc, (tx) => claimAsContact(tx, invoiceId, input));
  await claimNotified(pc.db, pc.workspaceId, id);
  await emailsQueued(pc.workspaceId);
}

export async function creditDraftFor(ctx: WorkspaceCtx, invoiceId: string): Promise<CreditDraft> {
  return asMember(ctx, async (tx) => {
    const { lines, ...rest } = await draftCreditNote(tx, invoiceId);
    return {
      ...rest,
      lines: lines.map((l) => ({
        description: l.description,
        taxRateBp: l.taxRateBp,
        taxableMinor: l.taxableMinor,
        cgstMinor: l.cgstMinor,
        sgstMinor: l.sgstMinor,
        igstMinor: l.igstMinor,
        credited: l.credited!,
      })),
    };
  });
}

export async function issueCreditNoteFor(
  ctx: WorkspaceCtx,
  invoiceId: string,
  input: { taxable: bigint[]; reason: string },
): Promise<string> {
  return (await asMember(ctx, (tx) => issueCreditNote(tx, invoiceId, input, ctx.session.userId)))
    .id;
}

/** The credit note with the invoice it's for, as that invoice's page reads it. */
export async function creditNoteFor(ctx: WorkspaceCtx, id: string) {
  const invoiceId = await asMember(ctx, (tx) => creditNoteInvoice(tx, id));
  const found = invoiceId ? await invoiceDetail(ctx, invoiceId) : null;
  const note = found?.invoice.creditNotes?.find((n) => n.id === id);
  return found && note ? { ...found, note } : null;
}

/** Null when the person doesn't see every invoice: a list with some missing would look complete. */
export async function gstMonthFor(ctx: WorkspaceCtx, month: string): Promise<GstExport | null> {
  try {
    const { invoices, creditNotes } = await asMember(ctx, (tx) =>
      gstMonth(tx, ctx.workspaceId, month),
    );
    return gstExport(invoices, creditNotes);
  } catch (error) {
    if (error instanceof AccountError && error.code === 'no_access') return null;
    throw error;
  }
}
