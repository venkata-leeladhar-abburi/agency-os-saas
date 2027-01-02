// Server only. Example mode: what the database does by itself when money is recorded (M20).
// A payment of money gets a receipt, TDS gets a certificate to collect, and an invoice with
// nothing left to pay has no open claim.
import { AccountError } from '@agency-os/db';
import {
  calculateCreditNote,
  creditAllUnpaid,
  formatCreditNoteNumber,
  formatReceiptNumber,
} from '@agency-os/core';
import type { CreditDraft, CreditNote } from './money-types';
import { newId, store } from './shared';
import type { Client, Invoice, Payment } from './types';
import { invoiceState, invoiceTotals, istDate } from './views';

/** The next number of a series, one more than the highest already used this financial year. */
function nextIn(series: (on: string, n: number) => string, on: string, used: string[]): string {
  const start = series(on, 1).slice(0, -3);
  const highest = used
    .filter((n) => n.startsWith(start))
    .reduce((max, n) => Math.max(max, Number(n.slice(start.length))), 0);
  return series(on, highest + 1);
}

export const exampleClientOf = (inv: Invoice): Client =>
  store().clients.find((c) => c.id === inv.clientId)!;

export function exampleTotals(inv: Invoice) {
  const totals = invoiceTotals(inv, exampleClientOf(inv), store().settings);
  return { totals, state: invoiceState(inv, totals.total.amountMinor) };
}

function makeReceipt(payment: Payment, today = istDate(new Date())) {
  const issuedOn = today > payment.receivedOn ? today : payment.receivedOn;
  const used = store().invoices.flatMap((i) =>
    i.payments.flatMap((p) => (p.receipt ? [p.receipt.number] : [])),
  );
  payment.receipt = { number: nextIn(formatReceiptNumber, issuedOn, used), issuedOn };
  return payment.receipt;
}

function closeSettledClaim(inv: Invoice) {
  if (inv.claim && exampleTotals(inv).state.dueMinor <= 0n) inv.claim = null;
}

/** Adds a payment with its receipt and, when tax was deducted, the certificate to collect. */
export function addExamplePayment(inv: Invoice, input: Omit<Payment, 'id'>): Payment {
  const payment: Payment = { ...input, id: newId('pay') };
  inv.payments.push(payment);
  if (payment.amountMinor > 0n) makeReceipt(payment);
  if (payment.tdsMinor) payment.certificate = { id: newId('tds'), receivedOn: null };
  closeSettledClaim(inv);
  return payment;
}

export function exampleReceipt(inv: Invoice, paymentId: string): Payment {
  const payment = inv.payments.find((p) => p.id === paymentId);
  if (!payment) throw new AccountError('payment_not_found');
  if (payment.amountMinor <= 0n) throw new AccountError('receipt_no_money');
  if (!payment.receipt) makeReceipt(payment);
  return payment;
}

const AMOUNTS = ['taxableMinor', 'cgstMinor', 'sgstMinor', 'igstMinor'] as const;

/** What can still be credited on an issued invoice, line by line. */
export function exampleCreditDraft(inv: Invoice): CreditDraft {
  if (!inv.number || inv.cancelled) throw new AccountError('credit_note_not_issued');
  const { totals, state } = exampleTotals(inv);
  const earlier = (inv.creditNotes ?? []).flatMap((n) => n.lines);
  const lines = totals.lines.map((l, i) => {
    const credited = { taxableMinor: 0n, cgstMinor: 0n, sgstMinor: 0n, igstMinor: 0n };
    for (const e of earlier) if (e.position === i) for (const k of AMOUNTS) credited[k] += e[k];
    return {
      description: l.description,
      taxRateBp: l.taxRateBp,
      taxableMinor: l.taxableMinor,
      cgstMinor: l.cgstMinor,
      sgstMinor: l.sgstMinor,
      igstMinor: l.igstMinor,
      credited,
    };
  });
  return {
    lines,
    unpaidMinor: state.dueMinor,
    allTaxable: creditAllUnpaid(lines, state.dueMinor),
  };
}

export function addExampleCreditNote(
  inv: Invoice,
  input: { taxable: bigint[]; reason: string },
): CreditNote {
  const draft = exampleCreditDraft(inv);
  const made = calculateCreditNote(draft.lines, input.taxable, draft.unpaidMinor);
  if (!made.ok)
    throw new AccountError(
      { empty: 'credit_note_empty', line: 'credit_note_line', unpaid: 'credit_note_over' }[
        made.error
      ],
    );
  const { lines, ...sums } = made.note;
  const issuedOn = istDate(new Date());
  const note: CreditNote = {
    id: newId('cn'),
    number: nextIn(
      formatCreditNoteNumber,
      issuedOn,
      store().invoices.flatMap((i) => (i.creditNotes ?? []).map((n) => n.number)),
    ),
    issuedOn,
    reason: input.reason,
    lines: lines.flatMap((l, position) =>
      l.taxableMinor > 0n
        ? [
            {
              ...l,
              position,
              description: inv.lines[position]!.description,
              sac: inv.lines[position]!.sac ?? null,
              taxRateBp: inv.lines[position]!.taxRateBp,
            },
          ]
        : [],
    ),
    ...sums,
  };
  (inv.creditNotes ??= []).push(note);
  closeSettledClaim(inv);
  return note;
}
