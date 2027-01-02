// Retainers (M19) in the shapes the screens use, whichever store they come from. Billing days,
// periods and amounts are worked out in packages/core (retainers.ts).
import type { RetainerPrice, RetainerTerms } from '@agency-os/core';

/** What a full period costs from a date on, and whether the client sees it before then. */
export type RetainerPriceRow = RetainerPrice & { amountMinor: bigint; tellClient: boolean };

/** A retainer as the example store keeps it. */
export type Retainer = {
  id: string;
  clientId: string;
  projectId: string | null;
  name: string;
  currency: string;
  terms: RetainerTerms;
  /** Earliest first. */
  prices: RetainerPriceRow[];
  /** The periods invoiced so far; one whose invoice was deleted or cancelled counts as not. */
  billed: { startsOn: string; endsOn: string; invoiceId: string }[];
  createdAt: string;
  example?: boolean;
};

export type RetainerInvoice = {
  id: string;
  number: string | null;
  status: 'draft' | 'issued' | 'partially_paid' | 'paid' | 'cancelled';
  dueOn: string;
};

/** A retainer with the names and invoices its page shows. */
export type RetainerRecord = Omit<Retainer, 'billed'> & {
  clientName: string;
  projectName: string | null;
  billed: { startsOn: string; endsOn: string; invoice: RetainerInvoice | null }[];
};

/** What the new retainer form gives. */
export type RetainerInput = {
  clientId: string;
  projectId: string | null;
  name: string;
  currency: string;
  terms: Omit<RetainerTerms, 'pausedOn' | 'pauses'>;
  lines: RetainerPrice['lines'];
};
