import { describe, expect, it } from 'vitest';
import { calculateCreditNote } from './credit-note';
import { parseDecimal } from './decimal';
import {
  GST_COLUMNS,
  gstExport,
  type GstCreditNote,
  type GstInvoice,
  type GstRow,
} from './gst-export';
import { convertMoney } from './money';
import { calculateInvoice, type InvoiceInput } from './tax';

function make(
  number: string,
  input: Partial<InvoiceInput>,
  extra: Partial<GstInvoice> = {},
): GstInvoice {
  const t = calculateInvoice({
    currency: 'INR',
    supplierStateCode: '37',
    placeOfSupply: { kind: 'india', stateCode: '37' },
    lines: [
      { description: 'a', sac: '998314', quantity: '3', rateMinor: 333_33n, taxRateBp: 1800 },
    ],
    ...input,
  });
  return {
    number,
    issuedOn: '2026-12-05',
    type: t.documentType,
    hasLut: Boolean(input.hasValidLut),
    client: 'Example client',
    clientGstin: null,
    placeOfSupply: '37',
    currency: t.currency,
    rateToInr: input.exchangeRateToInr ?? null,
    roundOffMinor: t.roundOff.amountMinor,
    totalMinor: t.total.amountMinor,
    lines: t.lines.map((l) => ({ ...l, sac: l.sac ?? null })),
    cancelled: false,
    ...extra,
  };
}
const sum = (rows: GstRow[], col: string) =>
  rows.reduce((t, r) => t + parseDecimal(r[col] || '0', 2), 0n);

const two = [
  { description: 'a', sac: '998314', quantity: '3', rateMinor: 333_33n, taxRateBp: 1800 },
  { description: 'b', sac: '998361', quantity: '1.5', rateMinor: 1_234_57n, taxRateBp: 500 },
  { description: 'c', quantity: '1', rateMinor: 77_77n, taxRateBp: 1800 },
];
const usa = { kind: 'export', country: 'US' } as const;
const all = [
  make('OSS/26-27/001', { lines: two, roundOff: true }, { clientGstin: '37ABCDE1234F1ZZ' }),
  make('OSS/26-27/002', { lines: two, placeOfSupply: { kind: 'india', stateCode: '29' } }),
  make('OSS/26-27/003', {
    currency: 'USD',
    placeOfSupply: usa,
    hasValidLut: true,
    exchangeRateToInr: '84.21737',
    lines: two,
  }),
  make('OSS/26-27/004', {
    currency: 'USD',
    placeOfSupply: usa,
    exchangeRateToInr: '84.21737',
    lines: two,
  }),
  make('OSS/26-27/005', { supplierStateCode: undefined, lines: two }),
  make('OSS/26-27/006', { lines: two }, { cancelled: true }),
];

describe('GST export (tax-test-cases Q)', () => {
  const live = all.filter((i) => !i.cancelled);
  const invoiced = live.reduce(
    (t, i) =>
      t +
      (i.rateToInr
        ? convertMoney({ amountMinor: i.totalMinor, currency: i.currency }, i.rateToInr, 'INR')
            .amountMinor
        : i.totalMinor),
    0n,
  );
  it('adds up to the invoices to the paisa, whatever their kind', () => {
    const out = gstExport(all, []);
    expect(sum(out.invoices, 'Total')).toBe(invoiced);
    expect(out.totals.invoicedMinor).toBe(invoiced);
    expect(
      ['Taxable value', 'CGST', 'SGST', 'IGST', 'Round-off'].reduce(
        (t, c) => t + sum(out.invoices, c),
        0n,
      ),
    ).toBe(invoiced);
    expect(out.totals.byKind.reduce((t, k) => t + k.totalMinor, 0n)).toBe(invoiced);
    expect(out.totals).toMatchObject({ invoiceCount: 5, cancelledCount: 1 });
    // The SAC summary is the same money without round-offs.
    expect(sum(out.sacSummary, 'Total')).toBe(invoiced - sum(out.invoices, 'Round-off'));
  });
  it('names each kind and gives a row for each rate', () => {
    const out = gstExport(all, []);
    const types = new Map(out.invoices.map((r) => [r['Invoice number'], r.Type]));
    expect([...types.values()]).toEqual([
      'Business with GSTIN',
      'Without GSTIN',
      'Without GSTIN',
      'Export under LUT',
      'Export with IGST',
      'Bill of supply',
    ]);
    expect(
      out.invoices
        .filter((r) => r['Invoice number'] === 'OSS/26-27/001')
        .map((r) => r['GST rate %']),
    ).toEqual(['5', '18']);
    expect(out.sacSummary.map((r) => r.SAC)).toEqual(['No SAC', '998314', '998361']);
  });
  it('charges nothing under a LUT or on a bill of supply', () => {
    const rows = gstExport([all[2]!, all[4]!], []).invoices;
    for (const c of ['CGST', 'SGST', 'IGST']) expect(sum(rows, c)).toBe(0n);
  });
  it('keeps a cancelled invoice at zero', () => {
    const [row] = gstExport([all[5]!], []).invoices;
    expect(row).toMatchObject({
      Status: 'Cancelled',
      Total: '0.00',
      'Taxable value': '0.00',
      'Total in currency': '0.00',
    });
  });
  it('takes credit notes off the summary', () => {
    const inv = all[1]!;
    const r = calculateCreditNote(inv.lines, [333_33n, 0n, 77_77n], inv.totalMinor);
    if (!r.ok) throw new Error(r.error);
    const note: GstCreditNote = {
      ...inv,
      number: 'CN/26-27/001',
      invoiceNumber: inv.number,
      reason: 'Example',
      totalMinor: r.note.totalMinor,
      roundOffMinor: r.note.roundOffMinor,
      lines: r.note.lines.map((l, i) => ({
        ...l,
        sac: inv.lines[i]!.sac,
        taxRateBp: inv.lines[i]!.taxRateBp,
      })),
    };
    const out = gstExport(all, [note]);
    expect(sum(out.creditNotes, 'Total')).toBe(r.note.totalMinor);
    expect(out.totals.creditedMinor).toBe(r.note.totalMinor);
    expect(sum(out.sacSummary, 'Credited value')).toBe(411_10n);
    expect(sum(out.sacSummary, 'Taxable value')).toBe(
      sum(out.sacSummary, 'Invoiced value') - 411_10n,
    );
  });
  it('lists an invoice with no rate to rupees without amounts, and says so', () => {
    const out = gstExport([{ ...all[2]!, rateToInr: null }], []);
    expect(out.unconverted).toEqual(['OSS/26-27/003']);
    expect(out.invoices[0]).toMatchObject({ Total: '', Currency: 'USD' });
    expect(out.totals.invoicedMinor).toBe(0n);
  });
  it('fills only the columns it declares', () => {
    const out = gstExport(all, []);
    for (const r of out.invoices)
      expect(Object.keys(r).sort()).toEqual([...GST_COLUMNS.invoices].sort());
    for (const r of out.sacSummary)
      expect(Object.keys(r).sort()).toEqual([...GST_COLUMNS.sacSummary].sort());
    expect(gstExport([], [])).toMatchObject({ invoices: [], sacSummary: [] });
  });
});
