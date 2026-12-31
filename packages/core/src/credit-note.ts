// Credit notes (M20): what is taken off an issued invoice, line by line, with the same GST. A
// credit note only covers what is still unpaid, so it never means money goes back to the client.
import { financialYear, type DateInput } from './dates';
import { divRoundHalfUp } from './decimal';
import { allocateDiscount } from './sales-docs';

/** "CN/26-27/001" and "R/26-27/001": series of their own, from 001 each financial year. */
function seriesNumber(prefix: string, on: DateInput, sequence: number): string {
  if (!Number.isInteger(sequence) || sequence < 1) throw new RangeError('Sequence starts at 1');
  return `${prefix}/${financialYear(on)}/${String(sequence).padStart(3, '0')}`;
}
export const formatCreditNoteNumber = (issuedOn: DateInput, sequence: number) =>
  seriesNumber('CN', issuedOn, sequence);
export const formatReceiptNumber = (issuedOn: DateInput, sequence: number) =>
  seriesNumber('R', issuedOn, sequence);

export const MAX_CREDIT_REASON = 200;

type Amounts = { taxableMinor: bigint; cgstMinor: bigint; sgstMinor: bigint; igstMinor: bigint };

export type CreditableLine = Amounts & {
  taxRateBp: number;
  /** Already credited on this line by earlier credit notes. */
  credited?: Amounts;
};

export type CreditNoteTotals = {
  lines: (Amounts & { amountMinor: bigint })[];
  subtotalMinor: bigint;
  cgstMinor: bigint;
  sgstMinor: bigint;
  igstMinor: bigint;
  roundOffMinor: bigint;
  totalMinor: bigint;
};

const NONE: Amounts = { taxableMinor: 0n, cgstMinor: 0n, sgstMinor: 0n, igstMinor: 0n };
const HEADS = ['cgstMinor', 'sgstMinor', 'igstMinor'] as const;
const gross = (a: Amounts) => a.taxableMinor + a.cgstMinor + a.sgstMinor + a.igstMinor;

/** What is left to credit on a line. */
export function creditLeft(line: CreditableLine): Amounts {
  const c = line.credited ?? NONE;
  return {
    taxableMinor: line.taxableMinor - c.taxableMinor,
    cgstMinor: line.cgstMinor - c.cgstMinor,
    sgstMinor: line.sgstMinor - c.sgstMinor,
    igstMinor: line.igstMinor - c.igstMinor,
  };
}

/**
 * A credit note from the amount to credit on each line, before GST. The tax keeps the invoice's
 * own split and rates; finishing a line takes exactly the tax that's left on it, so several
 * credit notes add up to the invoice to the paisa. A total within a rupee of what's unpaid is
 * rounded to it, so no paise are left behind.
 */
export function calculateCreditNote(
  lines: readonly CreditableLine[],
  taxable: readonly bigint[],
  unpaidMinor: bigint,
):
  | { ok: true; note: CreditNoteTotals }
  | { ok: false; error: 'empty' | 'line' | 'unpaid'; line?: number } {
  const out: CreditNoteTotals['lines'] = [];
  for (const [i, line] of lines.entries()) {
    const want = taxable[i] ?? 0n;
    const left = creditLeft(line);
    if (want < 0n || want > left.taxableMinor) return { ok: false, error: 'line', line: i };
    const share = { ...NONE, taxableMinor: want };
    if (want > 0n)
      for (const head of HEADS) {
        const tax =
          want === left.taxableMinor
            ? left[head]
            : divRoundHalfUp(want * line[head], line.taxableMinor);
        share[head] = tax > left[head] ? left[head] : tax;
      }
    out.push({ ...share, amountMinor: gross(share) });
  }
  const sum = (key: keyof CreditNoteTotals['lines'][number]) =>
    out.reduce((t, l) => t + l[key], 0n);
  const before = sum('amountMinor');
  if (before === 0n) return { ok: false, error: 'empty' };
  const off = unpaidMinor - before;
  const roundOffMinor = off > -100n && off < 100n ? off : 0n;
  const totalMinor = before + roundOffMinor;
  if (totalMinor > unpaidMinor || totalMinor <= 0n) return { ok: false, error: 'unpaid' };
  return {
    ok: true,
    note: {
      lines: out,
      subtotalMinor: sum('taxableMinor'),
      cgstMinor: sum('cgstMinor'),
      sgstMinor: sum('sgstMinor'),
      igstMinor: sum('igstMinor'),
      roundOffMinor,
      totalMinor,
    },
  };
}

/** The amounts before GST that credit everything still unpaid, spread over the lines. */
export function creditAllUnpaid(lines: readonly CreditableLine[], unpaidMinor: bigint): bigint[] {
  const left = lines.map(creditLeft);
  const total = left.reduce((t, l) => t + gross(l), 0n);
  // Less than a rupee apart is the invoice's own round-off: every line is credited in full.
  if (total - unpaidMinor < 100n) return left.map((l) => l.taxableMinor);
  const shares = allocateDiscount(left.map(gross), unpaidMinor < 0n ? 0n : unpaidMinor);
  return left.map((l, i) =>
    gross(l) === 0n ? 0n : divRoundHalfUp(shares[i]! * l.taxableMinor, gross(l)),
  );
}
