// What closes an invoice (M20), read beside it: receipts, TDS certificates, credit notes and the
// client's "I've paid". The sum itself is core's settlement(); the database enforces it
// (migrations/0033_india_money_rls.sql).
import { settlement, type ClaimStatus } from '@agency-os/core';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import { call } from './accounts';
import type { Tx } from './client';
import {
  creditNoteItems,
  creditNotes,
  paymentClaims,
  receipts,
  tdsCertificates,
  type invoices,
} from './schema';

export type Receipt = typeof receipts.$inferSelect;
export type TdsCertificate = typeof tdsCertificates.$inferSelect;
export type PaymentClaim = typeof paymentClaims.$inferSelect;
export type CreditNote = typeof creditNotes.$inferSelect;
export type CreditNoteItem = typeof creditNoteItems.$inferSelect;
export type CreditNoteFull = CreditNote & { items: CreditNoteItem[] };

/** A credit note as its page, PDF and the client's portal show it. */
export type CreditNoteView = Pick<
  CreditNote,
  | 'id'
  | 'number'
  | 'issueOn'
  | 'reason'
  | 'subtotalMinor'
  | 'cgstMinor'
  | 'sgstMinor'
  | 'igstMinor'
  | 'roundOffMinor'
  | 'totalMinor'
> & {
  items: Pick<
    CreditNoteItem,
    | 'position'
    | 'description'
    | 'sacCode'
    | 'taxRateBp'
    | 'taxableMinor'
    | 'cgstMinor'
    | 'sgstMinor'
    | 'igstMinor'
    | 'amountMinor'
  >[];
};

type Amounts = Pick<
  typeof invoices.$inferSelect,
  'totalMinor' | 'amountPaidMinor' | 'tdsMinor' | 'creditedMinor'
>;

/** What is still to be settled on an invoice, after payments, TDS and credit notes. */
export const dueOf = (inv: Amounts): bigint =>
  settlement({
    totalMinor: inv.totalMinor,
    receivedMinor: inv.amountPaidMinor,
    tdsMinor: inv.tdsMinor,
    creditedMinor: inv.creditedMinor,
  }).dueMinor;

export type SettlementRecords = {
  receipts: Receipt[];
  certificates: TdsCertificate[];
  creditNotes: CreditNoteFull[];
  /** The one waiting for an answer, if any. */
  claim: PaymentClaim | null;
};

/** Everything that settles these invoices, by invoice. */
export async function settlementRecords(
  tx: Tx,
  invoiceIds: string[],
): Promise<(invoiceId: string) => SettlementRecords> {
  if (!invoiceIds.length)
    return () => ({ receipts: [], certificates: [], creditNotes: [], claim: null });
  const [paid, certificates, notes, claims] = await Promise.all([
    tx.select().from(receipts).where(inArray(receipts.invoiceId, invoiceIds)),
    tx.select().from(tdsCertificates).where(inArray(tdsCertificates.invoiceId, invoiceIds)),
    tx
      .select()
      .from(creditNotes)
      .where(inArray(creditNotes.invoiceId, invoiceIds))
      .orderBy(asc(creditNotes.issueOn), asc(creditNotes.number)),
    openClaims(tx, invoiceIds),
  ]);
  const items = notes.length
    ? await tx
        .select()
        .from(creditNoteItems)
        .where(
          inArray(
            creditNoteItems.creditNoteId,
            notes.map((n) => n.id),
          ),
        )
        .orderBy(asc(creditNoteItems.position))
    : [];
  return (id) => ({
    receipts: paid.filter((r) => r.invoiceId === id),
    certificates: certificates.filter((c) => c.invoiceId === id),
    creditNotes: notes
      .filter((n) => n.invoiceId === id)
      .map((n) => ({ ...n, items: items.filter((i) => i.creditNoteId === n.id) })),
    claim: claims.find((c) => c.invoiceId === id) ?? null,
  });
}

export async function openClaims(tx: Tx, invoiceIds: string[]): Promise<PaymentClaim[]> {
  if (!invoiceIds.length) return [];
  return tx
    .select()
    .from(paymentClaims)
    .where(and(inArray(paymentClaims.invoiceId, invoiceIds), eq(paymentClaims.status, 'open')));
}

/** A claim as core's remindersPausedUntil() reads it: made on a day in the workspace's zone. */
export const claimMade = (
  claim: PaymentClaim | null,
  day: (at: Date) => string,
): { status: ClaimStatus; madeOn: string } | null =>
  claim && { status: claim.status, madeOn: day(claim.createdAt) };

/** The receipt for a payment of money; the database gives it the next number in its series. */
export async function addReceipt(
  tx: Tx,
  payment: { id: string; workspaceId: string; invoiceId: string; receivedOn: string },
  today: string,
  actorId: string | null,
): Promise<Receipt> {
  const [row] = await call(() =>
    tx
      .insert(receipts)
      .values({
        id: uuidv7(),
        workspaceId: payment.workspaceId,
        invoiceId: payment.invoiceId,
        paymentId: payment.id,
        // Replaced by the database.
        number: '',
        financialYear: '',
        issueOn: today > payment.receivedOn ? today : payment.receivedOn,
        createdBy: actorId,
      })
      .returning(),
  );
  return row!;
}
