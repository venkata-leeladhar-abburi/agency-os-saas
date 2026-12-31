// The month's GST figures for the accountant (M20): invoices by type, credit notes, and a summary
// by SAC. Everything is in rupees and built from the stored lines, so the three lists add up to
// the invoices to the paisa. It prepares figures; it doesn't file anything.
import { toDecimalString } from './decimal';
import { convertMoney } from './money';
import type { DocumentType } from './tax';

export type GstLine = {
  sac: string | null;
  taxRateBp: number;
  taxableMinor: bigint;
  cgstMinor: bigint;
  sgstMinor: bigint;
  igstMinor: bigint;
};

export type GstDocument = {
  number: string;
  issuedOn: string;
  type: DocumentType;
  hasLut: boolean;
  client: string;
  clientGstin: string | null;
  /** State code, or the country for an export. */
  placeOfSupply: string;
  currency: string;
  /** Rupees per unit of the invoice's currency; null for rupees, or when it isn't known. */
  rateToInr: string | null;
  roundOffMinor: bigint;
  totalMinor: bigint;
  lines: GstLine[];
};
export type GstInvoice = GstDocument & { cancelled: boolean };
export type GstCreditNote = GstDocument & { invoiceNumber: string; reason: string };

export const GST_INVOICE_KINDS = [
  'Business with GSTIN',
  'Without GSTIN',
  'Export under LUT',
  'Export with IGST',
  'Bill of supply',
] as const;
export type GstInvoiceKind = (typeof GST_INVOICE_KINDS)[number];

export function gstInvoiceKind(
  d: Pick<GstDocument, 'type' | 'hasLut' | 'clientGstin'>,
): GstInvoiceKind {
  if (d.type === 'bill_of_supply') return 'Bill of supply';
  if (d.type === 'export_invoice') return d.hasLut ? 'Export under LUT' : 'Export with IGST';
  return d.clientGstin ? 'Business with GSTIN' : 'Without GSTIN';
}

type Sums = {
  taxableMinor: bigint;
  cgstMinor: bigint;
  sgstMinor: bigint;
  igstMinor: bigint;
};
const PARTS = ['taxableMinor', 'cgstMinor', 'sgstMinor', 'igstMinor'] as const;
const zero = (): Sums => ({ taxableMinor: 0n, cgstMinor: 0n, sgstMinor: 0n, igstMinor: 0n });
const add = (to: Sums, from: Sums) => {
  for (const k of PARTS) to[k] += from[k];
};
const whole = (s: Sums) => PARTS.reduce((t, k) => t + s[k], 0n);

/** The document in rupees; its round-off takes what converting line by line leaves over. */
function inRupees(d: GstDocument) {
  const rupees = d.currency.toUpperCase() === 'INR';
  if (!rupees && !d.rateToInr) return null;
  const to = (minor: bigint) =>
    rupees
      ? minor
      : convertMoney({ amountMinor: minor, currency: d.currency }, d.rateToInr!, 'INR').amountMinor;
  const lines = d.lines.map((l) => {
    const out = { ...l };
    for (const k of PARTS) out[k] = to(l[k]);
    return out;
  });
  const totalMinor = to(d.totalMinor);
  return {
    lines,
    totalMinor,
    roundOffMinor: totalMinor - lines.reduce((t, l) => t + whole(l), 0n),
  };
}

const byRate = <T extends GstLine>(lines: T[]) => {
  const out = new Map<number, Sums>();
  for (const l of lines) {
    if (!out.has(l.taxRateBp)) out.set(l.taxRateBp, zero());
    add(out.get(l.taxRateBp)!, l);
  }
  return [...out].sort((a, b) => a[0] - b[0]);
};

const rupee = (minor: bigint) => toDecimalString(minor, 2);
const percent = (bp: number) => toDecimalString(BigInt(bp), 2).replace(/\.?0+$/, '');

export type GstRow = Record<string, string>;
export type GstExport = {
  invoices: GstRow[];
  creditNotes: GstRow[];
  sacSummary: GstRow[];
  /** What the lists come to, in rupees, for the page and for checking. */
  totals: {
    invoiceCount: number;
    cancelledCount: number;
    creditNoteCount: number;
    invoicedMinor: bigint;
    creditedMinor: bigint;
    taxMinor: bigint;
    byKind: { kind: GstInvoiceKind; count: number; totalMinor: bigint }[];
  };
  /** Documents in another currency with no rate to rupees: listed without amounts. */
  unconverted: string[];
};

const AMOUNTS = ['Taxable value', 'CGST', 'SGST', 'IGST', 'Round-off', 'Total'] as const;
const amounts = (s: Sums, roundOff: bigint): GstRow => ({
  'Taxable value': rupee(s.taxableMinor),
  CGST: rupee(s.cgstMinor),
  SGST: rupee(s.sgstMinor),
  IGST: rupee(s.igstMinor),
  'Round-off': rupee(roundOff),
  Total: rupee(whole(s) + roundOff),
});
const blanks = () => Object.fromEntries(AMOUNTS.map((a) => [a, ''])) as GstRow;

export const GST_COLUMNS = {
  invoices: [
    'Type',
    'Invoice number',
    'Invoice date',
    'Status',
    'Client',
    'GSTIN',
    'Place of supply',
    'GST rate %',
    ...AMOUNTS,
    'Currency',
    'Total in currency',
    'Rate to INR',
  ],
  creditNotes: [
    'Type',
    'Credit note number',
    'Credit note date',
    'Invoice number',
    'Reason',
    'Client',
    'GSTIN',
    'Place of supply',
    'GST rate %',
    ...AMOUNTS,
    'Currency',
    'Total in currency',
    'Rate to INR',
  ],
  sacSummary: [
    'SAC',
    'GST rate %',
    'Invoiced value',
    'Credited value',
    'Taxable value',
    'CGST',
    'SGST',
    'IGST',
    'Total',
  ],
} as const;

/**
 * One month's lists. An invoice has a row for each GST rate on it, with its round-off on the first,
 * so every column can be added up. Cancelled invoices keep their row, at zero, because their
 * numbers are still part of the series.
 */
export function gstExport(invoices: GstInvoice[], creditNotes: GstCreditNote[]): GstExport {
  const sac = new Map<
    string,
    { sac: string; rate: number; invoiced: bigint; credited: bigint; net: Sums }
  >();
  const count = (l: GstLine, sign: 1n | -1n) => {
    const key = `${l.sac ?? ''}|${l.taxRateBp}`;
    const row = sac.get(key) ?? {
      sac: l.sac ?? '',
      rate: l.taxRateBp,
      invoiced: 0n,
      credited: 0n,
      net: zero(),
    };
    for (const k of PARTS) row.net[k] += sign * l[k];
    if (sign === 1n) row.invoiced += l.taxableMinor;
    else row.credited += l.taxableMinor;
    sac.set(key, row);
  };
  const kinds = new Map(
    GST_INVOICE_KINDS.map((kind) => [kind, { kind, count: 0, totalMinor: 0n }]),
  );
  const totals = {
    invoiceCount: 0,
    cancelledCount: 0,
    creditNoteCount: creditNotes.length,
    invoicedMinor: 0n,
    creditedMinor: 0n,
    taxMinor: 0n,
  };
  const unconverted: string[] = [];

  const rowsOf = (d: GstDocument, head: GstRow, sign: 1n | -1n, cancelled = false): GstRow[] => {
    const parties = {
      Client: d.client,
      GSTIN: d.clientGstin ?? '',
      'Place of supply': d.placeOfSupply,
    };
    const money = {
      Currency: d.currency,
      'Total in currency': rupee(cancelled ? 0n : d.totalMinor),
      'Rate to INR': d.rateToInr ?? '',
    };
    if (cancelled)
      return [{ ...head, ...parties, 'GST rate %': '', ...amounts(zero(), 0n), ...money }];
    const inr = inRupees(d);
    if (!inr) {
      unconverted.push(d.number);
      return [{ ...head, ...parties, 'GST rate %': '', ...blanks(), ...money }];
    }
    for (const l of inr.lines) {
      count(l, sign);
      totals.taxMinor += sign * (l.cgstMinor + l.sgstMinor + l.igstMinor);
    }
    if (sign === 1n) {
      totals.invoicedMinor += inr.totalMinor;
      kinds.get(gstInvoiceKind(d))!.totalMinor += inr.totalMinor;
    } else totals.creditedMinor += inr.totalMinor;
    return byRate(inr.lines).map(([rate, sums], i) => ({
      ...head,
      ...parties,
      'GST rate %': percent(rate),
      ...amounts(sums, i === 0 ? inr.roundOffMinor : 0n),
      ...money,
      'Total in currency': i === 0 ? money['Total in currency'] : '',
    }));
  };

  const order = new Map(GST_INVOICE_KINDS.map((k, i) => [k, i]));
  const invoiceRows = [...invoices]
    .sort(
      (a, b) =>
        order.get(gstInvoiceKind(a))! - order.get(gstInvoiceKind(b))! ||
        a.number.localeCompare(b.number),
    )
    .flatMap((d) => {
      const kind = gstInvoiceKind(d);
      if (d.cancelled) totals.cancelledCount++;
      else {
        totals.invoiceCount++;
        kinds.get(kind)!.count++;
      }
      return rowsOf(
        d,
        {
          Type: kind,
          'Invoice number': d.number,
          'Invoice date': d.issuedOn,
          Status: d.cancelled ? 'Cancelled' : 'Issued',
        },
        1n,
        d.cancelled,
      );
    });
  const noteRows = [...creditNotes]
    .sort((a, b) => a.number.localeCompare(b.number))
    .flatMap((d) =>
      rowsOf(
        d,
        {
          Type: gstInvoiceKind(d),
          'Credit note number': d.number,
          'Credit note date': d.issuedOn,
          'Invoice number': d.invoiceNumber,
          Reason: d.reason,
        },
        -1n,
      ),
    );
  return {
    invoices: invoiceRows,
    creditNotes: noteRows,
    sacSummary: [...sac.values()]
      .sort((a, b) => a.sac.localeCompare(b.sac) || a.rate - b.rate)
      .map((r) => ({
        SAC: r.sac || 'No SAC',
        'GST rate %': percent(r.rate),
        'Invoiced value': rupee(r.invoiced),
        'Credited value': rupee(r.credited),
        'Taxable value': rupee(r.net.taxableMinor),
        CGST: rupee(r.net.cgstMinor),
        SGST: rupee(r.net.sgstMinor),
        IGST: rupee(r.net.igstMinor),
        Total: rupee(whole(r.net)),
      })),
    totals: { ...totals, byKind: [...kinds.values()].filter((k) => k.count > 0) },
    unconverted,
  };
}
