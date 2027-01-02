import { describe, expect, it } from 'vitest';
import {
  calculateCreditNote,
  creditAllUnpaid,
  creditLeft,
  formatCreditNoteNumber,
  formatReceiptNumber,
  type CreditableLine,
} from './credit-note';
import { calculateInvoice } from './tax';

const invoice = (opts: { state?: string; roundOff?: boolean; lines: [string, bigint][] }) =>
  calculateInvoice({
    currency: 'INR',
    supplierStateCode: '37',
    placeOfSupply: { kind: 'india', stateCode: opts.state ?? '37' },
    roundOff: opts.roundOff,
    lines: opts.lines.map(([quantity, rateMinor]) => ({
      description: 'x',
      quantity,
      rateMinor,
      taxRateBp: 1800,
    })),
  });
const G = [
  ['3', 333_33n],
  ['1.5', 1_234_57n],
] as [string, bigint][];

describe('credit notes (tax-test-cases P)', () => {
  it('credits part of a line with the same tax', () => {
    const t = invoice({ lines: [['1', 40_000_00n]] });
    const r = calculateCreditNote(t.lines, [10_000_00n], t.total.amountMinor);
    expect(r).toMatchObject({
      ok: true,
      note: {
        subtotalMinor: 10_000_00n,
        cgstMinor: 900_00n,
        sgstMinor: 900_00n,
        igstMinor: 0n,
        roundOffMinor: 0n,
        totalMinor: 11_800_00n,
      },
    });
  });
  it('credits a whole rounded invoice to exactly its total', () => {
    for (const state of ['37', '29'])
      for (const roundOff of [false, true]) {
        const t = invoice({ state, roundOff, lines: G });
        const all = creditAllUnpaid(t.lines, t.total.amountMinor);
        const r = calculateCreditNote(t.lines, all, t.total.amountMinor);
        expect(r.ok && r.note.totalMinor).toBe(t.total.amountMinor);
        expect(r.ok && r.note.roundOffMinor).toBe(t.roundOff.amountMinor);
        expect(r.ok && r.note.igstMinor).toBe(t.igst.amountMinor);
      }
  });
  it('adds up to the invoice to the paisa over several credit notes', () => {
    const t = invoice({ lines: G });
    let unpaid = t.total.amountMinor;
    let lines: CreditableLine[] = t.lines.map((l) => ({ ...l }));
    const zero = { taxableMinor: 0n, cgstMinor: 0n, sgstMinor: 0n, igstMinor: 0n };
    for (const step of [[333_33n, 617_29n], [333_33n, 617_29n], null]) {
      const r = calculateCreditNote(
        lines,
        step ?? lines.map((l) => creditLeft(l).taxableMinor),
        unpaid,
      );
      if (!r.ok) throw new Error(r.error);
      unpaid -= r.note.totalMinor;
      lines = lines.map((l, i) => {
        const c = l.credited ?? zero;
        const n = r.note.lines[i]!;
        return {
          ...l,
          credited: {
            taxableMinor: c.taxableMinor + n.taxableMinor,
            cgstMinor: c.cgstMinor + n.cgstMinor,
            sgstMinor: c.sgstMinor + n.sgstMinor,
            igstMinor: c.igstMinor + n.igstMinor,
          },
        };
      });
    }
    expect(unpaid).toBe(0n);
    for (const l of lines) expect(creditLeft(l)).toEqual(zero);
  });
  it('covers only what is unpaid, closing it with no paise left', () => {
    const t = invoice({ lines: G });
    for (const unpaid of [1_000_00n, 777_77n, 1n, 3_365_18n]) {
      const r = calculateCreditNote(t.lines, creditAllUnpaid(t.lines, unpaid), unpaid);
      // One paisa has no value before GST to credit, so there's nothing to issue.
      if (unpaid === 1n) continue;
      expect(r.ok && r.note.totalMinor).toBe(unpaid);
    }
    expect(calculateCreditNote(t.lines, [999_99n, 0n], 500_00n)).toEqual({
      ok: false,
      error: 'unpaid',
    });
  });
  it('refuses nothing, too much on a line, and negatives', () => {
    const t = invoice({ lines: [['1', 100_00n]] });
    expect(calculateCreditNote(t.lines, [], 118_00n)).toEqual({ ok: false, error: 'empty' });
    expect(calculateCreditNote(t.lines, [100_01n], 118_00n)).toEqual({
      ok: false,
      error: 'line',
      line: 0,
    });
    expect(calculateCreditNote(t.lines, [-1n], 118_00n)).toEqual({
      ok: false,
      error: 'line',
      line: 0,
    });
    expect(calculateCreditNote(t.lines, [1n], 0n)).toEqual({ ok: false, error: 'unpaid' });
  });
  it('never takes more tax than is left on a line', () => {
    const line = {
      taxRateBp: 1800,
      taxableMinor: 100n,
      cgstMinor: 9n,
      sgstMinor: 9n,
      igstMinor: 0n,
    };
    const r = calculateCreditNote(
      [{ ...line, credited: { taxableMinor: 50n, cgstMinor: 9n, sgstMinor: 4n, igstMinor: 0n } }],
      [40n],
      10_000n,
    );
    expect(r.ok && r.note.cgstMinor).toBe(0n);
  });
  it('leaves fully credited and free lines alone', () => {
    const free = { taxRateBp: 1800, taxableMinor: 0n, cgstMinor: 0n, sgstMinor: 0n, igstMinor: 0n };
    const line = {
      taxRateBp: 0,
      taxableMinor: 100_00n,
      cgstMinor: 0n,
      sgstMinor: 0n,
      igstMinor: 0n,
    };
    expect(creditAllUnpaid([free, line], 50_00n)).toEqual([0n, 50_00n]);
    expect(creditAllUnpaid([free, line], -5n)).toEqual([0n, 0n]);
  });
  it('numbers its own yearly series within 16 characters', () => {
    expect(formatCreditNoteNumber('2027-03-31', 12)).toBe('CN/26-27/012');
    expect(formatCreditNoteNumber('2027-04-01', 1)).toBe('CN/27-28/001');
    expect(formatReceiptNumber('2026-12-31', 1234)).toBe('R/26-27/1234');
    expect(() => formatReceiptNumber('2026-12-31', 0)).toThrow(RangeError);
  });
});
