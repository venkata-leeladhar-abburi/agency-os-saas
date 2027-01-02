// What closes an invoice besides money (M20), in the shapes the screens use: receipts, tax the
// client deducted, credit notes and "I've paid". The same from the example store and the database.
import type { PaymentMethod } from './types';

/** R/26-27/001, made when money is received. */
export type Receipt = { number: string; issuedOn: string };

/** The certificate a client owes for tax they deducted from a payment. */
export type Certificate = { id: string; receivedOn: string | null };

/** What a payment says about tax and its receipt; older payments have neither. */
export type PaymentExtras = {
  tdsMinor?: bigint;
  tdsSection?: string | null;
  receipt?: Receipt | null;
  certificate?: Certificate | null;
};

export type CreditNoteLine = {
  /** The invoice line it takes from, counted from 0. */
  position: number;
  description: string;
  sac: string | null;
  taxRateBp: number;
  taxableMinor: bigint;
  cgstMinor: bigint;
  sgstMinor: bigint;
  igstMinor: bigint;
  amountMinor: bigint;
};

export type CreditNote = {
  id: string;
  number: string;
  issuedOn: string;
  reason: string;
  lines: CreditNoteLine[];
  subtotalMinor: bigint;
  cgstMinor: bigint;
  sgstMinor: bigint;
  igstMinor: bigint;
  roundOffMinor: bigint;
  totalMinor: bigint;
};

/** "I've paid", waiting for someone to check the money is there. */
export type Claim = {
  id: string;
  amountMinor: bigint;
  paidOn: string;
  method: PaymentMethod;
  reference: string | null;
  madeAt: string;
};

export type ClaimInput = Pick<Claim, 'amountMinor' | 'paidOn' | 'method' | 'reference'>;

/** One deduction on the "TDS to collect" page. */
export type TdsRow = {
  id: string;
  clientId: string;
  client: string;
  invoiceId: string;
  invoiceNumber: string;
  deductedOn: string;
  section: string;
  financialYear: string;
  quarter: 1 | 2 | 3 | 4;
  amountMinor: bigint;
  receivedOn: string | null;
};

/** A line of an issued invoice and how much of it can still be credited, before GST. */
export type CreditDraftLine = {
  description: string;
  taxRateBp: number;
  taxableMinor: bigint;
  cgstMinor: bigint;
  sgstMinor: bigint;
  igstMinor: bigint;
  credited: { taxableMinor: bigint; cgstMinor: bigint; sgstMinor: bigint; igstMinor: bigint };
};

export type CreditDraft = {
  lines: CreditDraftLine[];
  unpaidMinor: bigint;
  /** What credits all of it, line by line, before GST. */
  allTaxable: bigint[];
};
