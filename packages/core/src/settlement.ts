// What closes an invoice (M20): money received, tax the client deducted, and credit notes.
// Every place that asks "is it paid?" or "how much is left?" uses this, never a sum of its own.
import type { PaymentResult } from './tax';

export type SettlementParts = {
  totalMinor: bigint;
  /** Money that reached the agency. */
  receivedMinor: bigint;
  /** Tax the client deducted and pays to the government in the agency's name. */
  tdsMinor?: bigint;
  /** Credit notes issued for the invoice. */
  creditedMinor?: bigint;
};

export type Settlement = {
  settledMinor: bigint;
  dueMinor: bigint;
  /** Nothing is left to pay. */
  settled: boolean;
  /** Something has been received, deducted or credited, but not all of it. */
  partly: boolean;
};

/** Settled = received + TDS + credit notes. It can't be more than the invoice's total. */
export function settlement(parts: SettlementParts): Settlement {
  const { totalMinor, receivedMinor, tdsMinor = 0n, creditedMinor = 0n } = parts;
  if (receivedMinor < 0n || tdsMinor < 0n || creditedMinor < 0n)
    throw new RangeError('Settled amounts must not be negative');
  const settledMinor = receivedMinor + tdsMinor + creditedMinor;
  if (settledMinor > totalMinor)
    throw new RangeError('An invoice can’t be settled for more than its total');
  const dueMinor = totalMinor - settledMinor;
  return {
    settledMinor,
    dueMinor,
    settled: dueMinor === 0n,
    partly: settledMinor > 0n && dueMinor > 0n,
  };
}

/** What a settled invoice is called: one closed only by credit notes was never paid. */
export function settledLabel(
  parts: Pick<SettlementParts, 'receivedMinor' | 'tdsMinor' | 'creditedMinor'>,
) {
  return parts.receivedMinor === 0n && !parts.tdsMinor && (parts.creditedMinor ?? 0n) > 0n
    ? 'Credited'
    : 'Paid';
}

/**
 * Adds a payment and the tax deducted from it. Together they can't be more than is due. A client's
 * deduction can also be recorded alone, when the money was recorded before anyone noticed it.
 */
export function applySettlement(
  sofar: SettlementParts,
  entry: { receivedMinor: bigint; tdsMinor: bigint },
  format: (minor: bigint) => string,
): PaymentResult {
  const { dueMinor } = settlement(sofar);
  if (entry.receivedMinor < 0n || entry.tdsMinor < 0n || entry.receivedMinor + entry.tdsMinor <= 0n)
    return { ok: false, error: 'Enter an amount more than zero.' };
  const left = dueMinor - entry.receivedMinor - entry.tdsMinor;
  if (left < 0n)
    return {
      ok: false,
      error: entry.tdsMinor
        ? `The amount and the TDS together are more than the amount due (${format(dueMinor)}).`
        : `This is more than the amount due (${format(dueMinor)}).`,
    };
  return { ok: true, status: left === 0n ? 'paid' : 'partially_paid', dueMinor: left };
}
