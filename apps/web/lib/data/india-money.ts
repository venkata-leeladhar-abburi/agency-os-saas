// Server only. India money (M20): TDS certificates, receipts, "I've paid", credit notes and the
// month's GST figures. Example mode works on the store; otherwise the database does it all.
import {
  can,
  formatMoney,
  gstExport,
  scopeOf,
  tdsQuarter,
  type GstDocument,
  type GstExport,
} from '@agency-os/core';
import { AccountError } from '@agency-os/db';
import type { PaymentInput } from '../forms';
import { ctxFor, exampleMode } from './ctx';
import * as db from './db/india-money';
import {
  addExampleCreditNote,
  addExamplePayment,
  exampleClientOf,
  exampleCreditDraft,
  exampleReceipt,
  exampleTotals,
} from './example-money';
import { getInvoice } from './index';
import type { ClaimInput, CreditDraft, TdsRow } from './money-types';
import { notify } from './notifications';
import { portalInvoice, type PortalSession } from './portal';
import { newId, store } from './shared';
import type { Invoice } from './types';

/** What the person may open here: the TDS list with any invoices, the GST file with all of them. */
export async function moneyRights(slug?: string) {
  const ctx = await ctxFor(slug);
  return {
    read: !ctx || Boolean(scopeOf(ctx.role, 'invoices.read')),
    readAll: !ctx || scopeOf(ctx.role, 'invoices.read') === 'all',
    write: !ctx || can(ctx.role, 'invoices.write'),
  };
}

const exampleInvoice = (id: string): Invoice => {
  const inv = store().invoices.find((i) => i.id === id);
  if (!inv) throw new AccountError('invoice_not_found');
  return inv;
};

// ---------- TDS ----------

const newestQuarterFirst = (a: TdsRow, b: TdsRow) =>
  b.financialYear.localeCompare(a.financialYear) ||
  b.quarter - a.quarter ||
  a.client.localeCompare(b.client) ||
  a.deductedOn.localeCompare(b.deductedOn);

/** Every deduction clients made, newest quarter first, then by client. */
export async function tdsRows(slug?: string): Promise<TdsRow[]> {
  const ctx = await ctxFor(slug);
  if (ctx) return (await db.tdsRowsFor(ctx)).sort(newestQuarterFirst);
  return store()
    .invoices.flatMap((inv) =>
      inv.payments.flatMap((p): TdsRow[] =>
        p.certificate
          ? [
              {
                id: p.certificate.id,
                clientId: inv.clientId,
                client: exampleClientOf(inv).name,
                invoiceId: inv.id,
                invoiceNumber: inv.number ?? '',
                deductedOn: p.receivedOn,
                section: p.tdsSection ?? '',
                ...tdsQuarter(p.receivedOn),
                amountMinor: p.tdsMinor ?? 0n,
                receivedOn: p.certificate.receivedOn,
              },
            ]
          : [],
      ),
    )
    .sort(newestQuarterFirst);
}

/** Marks certificates as received on a day, or as still to come. */
export async function setCertificates(ids: string[], receivedOn: string | null, slug?: string) {
  const ctx = await ctxFor(slug);
  if (ctx) return db.setCertificatesFor(ctx, ids, receivedOn);
  const found = store().invoices.flatMap((i) =>
    i.payments.filter((p) => p.certificate && ids.includes(p.certificate.id)),
  );
  if (!found.length || found.length !== new Set(ids).size)
    throw new AccountError('tds_certificate_not_found');
  if (receivedOn && found.some((p) => p.receivedOn > receivedOn))
    throw new AccountError('tds_certificate_date');
  for (const p of found) p.certificate!.receivedOn = receivedOn;
}

// ---------- Receipts ----------

/** Gives a payment from before receipts its own; payments recorded now get one by themselves. */
export async function makeReceipt(invoiceId: string, paymentId: string, slug?: string) {
  const ctx = await ctxFor(slug);
  if (ctx) await db.makeReceiptFor(ctx, paymentId);
  else exampleReceipt(exampleInvoice(invoiceId), paymentId);
}

// ---------- "I've paid" ----------

/** The money is there: records it as a payment and answers the client's message together. */
export async function confirmClaim(
  invoiceId: string,
  claimId: string,
  input: PaymentInput,
  slug?: string,
) {
  const ctx = await ctxFor(slug);
  if (ctx) return db.confirmClaimFor(ctx, claimId, input);
  const inv = exampleInvoice(invoiceId);
  if (inv.claim?.id !== claimId) throw new AccountError('claim_decided');
  addExamplePayment(inv, input);
  inv.claim = null;
}

/** The money isn't there: the client's message is closed and reminders go out again. */
export async function dismissClaim(invoiceId: string, claimId: string, slug?: string) {
  const ctx = await ctxFor(slug);
  if (ctx) return db.dismissClaimFor(ctx, claimId);
  const inv = exampleInvoice(invoiceId);
  if (inv.claim?.id !== claimId) throw new AccountError('claim_decided');
  inv.claim = null;
}

function exampleClaim(inv: Invoice, input: ClaimInput) {
  const { state } = exampleTotals(inv);
  if (inv.claim) throw new AccountError('claim_open');
  if (state.dueMinor <= 0n) throw new AccountError('claim_settled');
  if (input.amountMinor > state.dueMinor) throw new AccountError('claim_amount');
  inv.claim = { ...input, id: newId('claim'), madeAt: new Date().toISOString() };
  notify(
    'payment_claimed',
    `${exampleClientOf(inv).name} says they’ve paid ${inv.number}`,
    `${formatMoney(input.amountMinor, inv.currency)} · check your account`,
    `/invoices/${inv.id}`,
  );
}

export async function claimByPayLink(token: string, input: ClaimInput) {
  if (!exampleMode()) return db.claimByTokenFor(token, input);
  const inv = store().invoices.find((i) => i.payToken === token && i.number && !i.cancelled);
  if (!inv) throw new AccountError('invoice_link_invalid');
  exampleClaim(inv, input);
}

export async function claimInPortal(who: PortalSession, invoiceId: string, input: ClaimInput) {
  // Only the signed-in client's own issued invoices.
  const found = await portalInvoice(who, invoiceId);
  if (!found) throw new AccountError('invoice_not_found');
  if (who.db) return db.claimInPortalFor(who.db, invoiceId, input);
  exampleClaim(found.invoice, input);
}

// ---------- Credit notes ----------

export async function creditDraft(invoiceId: string, slug?: string): Promise<CreditDraft> {
  const ctx = await ctxFor(slug);
  return ctx ? db.creditDraftFor(ctx, invoiceId) : exampleCreditDraft(exampleInvoice(invoiceId));
}

/** Issues it and returns its id. */
export async function issueCreditNote(
  invoiceId: string,
  input: { taxable: bigint[]; reason: string },
  slug?: string,
): Promise<string> {
  const ctx = await ctxFor(slug);
  return ctx
    ? db.issueCreditNoteFor(ctx, invoiceId, input)
    : addExampleCreditNote(exampleInvoice(invoiceId), input).id;
}

/** A credit note with the invoice, client and settings its page and PDF need. */
export async function creditNote(id: string, slug?: string) {
  const ctx = await ctxFor(slug);
  if (ctx) return db.creditNoteFor(ctx, id);
  const inv = store().invoices.find((i) => i.creditNotes?.some((n) => n.id === id));
  const found = inv && (await getInvoice(inv.id));
  return found ? { ...found, note: inv.creditNotes!.find((n) => n.id === id)! } : null;
}

// ---------- The month's GST figures ----------

/** The month's lists for the accountant; null when the person doesn't see every invoice. */
export async function gstFor(month: string, slug?: string): Promise<GstExport | null> {
  const ctx = await ctxFor(slug);
  if (ctx) return db.gstMonthFor(ctx, month);
  const s = store();
  const inMonth = (on: string | null) => on?.slice(0, 7) === month;
  const documentOf = (inv: Invoice) => {
    const client = exampleClientOf(inv);
    const { totals } = exampleTotals(inv);
    const inIndia = client.country === 'IN';
    return {
      totals,
      head: {
        type: totals.documentType,
        hasLut: totals.treatment === 'export_lut',
        client: client.name,
        clientGstin: client.gstin,
        placeOfSupply: inIndia ? (client.stateCode ?? s.settings.stateCode ?? '') : client.country,
        currency: inv.currency,
        rateToInr: inv.exchangeRate,
      } satisfies Partial<GstDocument>,
    };
  };
  const issued = s.invoices.filter((i) => i.number && inMonth(i.issuedOn));
  return gstExport(
    issued.map((inv) => {
      const { totals, head } = documentOf(inv);
      return {
        ...head,
        number: inv.number!,
        issuedOn: inv.issuedOn!,
        cancelled: Boolean(inv.cancelled),
        roundOffMinor: totals.roundOff.amountMinor,
        totalMinor: totals.total.amountMinor,
        lines: totals.lines.map((l) => ({
          sac: l.sac ?? null,
          taxRateBp: l.taxRateBp,
          taxableMinor: l.taxableMinor,
          cgstMinor: l.cgstMinor,
          sgstMinor: l.sgstMinor,
          igstMinor: l.igstMinor,
        })),
      };
    }),
    s.invoices.flatMap((inv) =>
      (inv.creditNotes ?? [])
        .filter((n) => inMonth(n.issuedOn))
        .map((n) => ({
          ...documentOf(inv).head,
          number: n.number,
          issuedOn: n.issuedOn,
          invoiceNumber: inv.number!,
          reason: n.reason,
          roundOffMinor: n.roundOffMinor,
          totalMinor: n.totalMinor,
          lines: n.lines,
        })),
    ),
  );
}
