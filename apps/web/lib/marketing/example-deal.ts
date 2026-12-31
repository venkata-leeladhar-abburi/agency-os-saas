// The one example deal the public pages follow from signature to payment. Every amount comes
// from the same rules as the app (packages/core), so the pages can't promise other arithmetic.
import {
  billingInvoiceLines,
  calculateInvoice,
  calculateQuote,
  splitQuote,
  type InvoiceTotals,
  type PaymentSchedule,
  type PlaceOfSupply,
} from '@agency-os/core';
import type { ProjectBilling } from '../data/billing';

const AGENCY_STATE = '37';

export const DEAL = {
  agency: 'Example Studio',
  client: 'Kite & Co',
  signer: 'Kiran Kumar',
  project: 'Kite & Co website',
};

const SCHEDULE: PaymentSchedule = [
  { label: 'Advance', percentBp: 4000, due: { kind: 'signing' } },
  { label: 'Designs approved', percentBp: 3000, due: { kind: 'phase', phase: 'Design' } },
  { label: 'Before launch', percentBp: 3000, due: { kind: 'phase', phase: 'Build' } },
];

const LINES = [
  { description: 'Website, eight pages', sac: '998314', rateMinor: 60_000_00n },
  { description: 'Copywriting', sac: '998314', rateMinor: 10_000_00n },
].map((l) => ({ ...l, quantity: 1, taxRateBp: 1800 }));

const sameState: PlaceOfSupply = { kind: 'india', stateCode: AGENCY_STATE };

export const quote = calculateQuote({
  currency: 'INR',
  supplierStateCode: AGENCY_STATE,
  placeOfSupply: sameState,
  lines: LINES,
});

export const schedule = SCHEDULE;

const parts = splitQuote(quote, SCHEDULE);

/** The second part, billed when the client approves the designs. */
export const partInvoice: InvoiceTotals = calculateInvoice({
  currency: 'INR',
  supplierStateCode: AGENCY_STATE,
  placeOfSupply: sameState,
  lines: billingInvoiceLines(parts[1]!.lines, parts[1]!),
});

/** The project's billing plan once the second invoice is paid. */
export const billing: ProjectBilling = {
  rows: parts.map((p, i) => ({
    ...p,
    id: `part-${i + 1}`,
    projectId: 'example',
    quoteId: 'example',
    currency: 'INR',
    position: i,
    state: i < 2 ? ('paid' as const) : ('later' as const),
    invoiceId: null,
    invoiceNumber: null,
  })),
  next: null,
  totalMinor: quote.total.amountMinor,
  invoicedMinor: parts[0]!.totalMinor + parts[1]!.totalMinor,
  paidMinor: parts[0]!.totalMinor + parts[1]!.totalMinor,
  currency: 'INR',
  canBill: false,
};

/** The same work billed to three clients: what changes is where they are. */
export const byPlace: Record<'same' | 'other' | 'abroad', InvoiceTotals> = {
  same: quote,
  other: calculateInvoice({
    currency: 'INR',
    supplierStateCode: AGENCY_STATE,
    placeOfSupply: { kind: 'india', stateCode: '29' },
    lines: LINES,
  }),
  abroad: calculateInvoice({
    currency: 'USD',
    supplierStateCode: AGENCY_STATE,
    placeOfSupply: { kind: 'export', country: 'US' },
    hasValidLut: true,
    exchangeRateToInr: '84.20',
    lines: LINES.map((l) => ({ ...l, rateMinor: l.rateMinor / 50n })),
  }),
};
