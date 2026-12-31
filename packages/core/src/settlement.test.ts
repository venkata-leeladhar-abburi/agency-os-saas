import { describe, expect, it } from 'vitest';
import { formatMoney } from './money';
import { applySettlement, settledLabel, settlement } from './settlement';

const inr = (m: bigint) => formatMoney(m, 'INR');

describe('settlement (tax-test-cases N)', () => {
  it('adds money received, TDS and credit notes', () => {
    expect(
      settlement({
        totalMinor: 47_200_00n,
        receivedMinor: 30_000_00n,
        tdsMinor: 4_000_00n,
        creditedMinor: 3_200_00n,
      }),
    ).toEqual({ settledMinor: 37_200_00n, dueMinor: 10_000_00n, settled: false, partly: true });
  });
  it('is settled when a client pays less their TDS', () => {
    const s = settlement({
      totalMinor: 47_200_00n,
      receivedMinor: 43_200_00n,
      tdsMinor: 4_000_00n,
    });
    expect(s).toMatchObject({ dueMinor: 0n, settled: true, partly: false });
  });
  it('is untouched with nothing recorded', () => {
    expect(settlement({ totalMinor: 100n, receivedMinor: 0n })).toMatchObject({
      settled: false,
      partly: false,
    });
  });
  it('is never more than the total, and never negative', () => {
    expect(() => settlement({ totalMinor: 100n, receivedMinor: 90n, tdsMinor: 11n })).toThrow(
      RangeError,
    );
    expect(() => settlement({ totalMinor: 100n, receivedMinor: -1n })).toThrow(RangeError);
    expect(() => settlement({ totalMinor: 100n, receivedMinor: 0n, tdsMinor: -1n })).toThrow(
      RangeError,
    );
    expect(() => settlement({ totalMinor: 100n, receivedMinor: 0n, creditedMinor: -1n })).toThrow(
      RangeError,
    );
  });
  it('calls an invoice closed only by credit notes "Credited"', () => {
    expect(settledLabel({ receivedMinor: 0n, creditedMinor: 5n })).toBe('Credited');
    expect(settledLabel({ receivedMinor: 0n, tdsMinor: 1n, creditedMinor: 5n })).toBe('Paid');
    expect(settledLabel({ receivedMinor: 5n })).toBe('Paid');
    expect(settledLabel({ receivedMinor: 0n })).toBe('Paid');
  });
});

describe('applySettlement', () => {
  const none = { totalMinor: 47_200_00n, receivedMinor: 0n };
  it('closes with TDS, and part-settles', () => {
    expect(applySettlement(none, { receivedMinor: 43_200_00n, tdsMinor: 4_000_00n }, inr)).toEqual({
      ok: true,
      status: 'paid',
      dueMinor: 0n,
    });
    expect(applySettlement(none, { receivedMinor: 20_000_00n, tdsMinor: 0n }, inr)).toEqual({
      ok: true,
      status: 'partially_paid',
      dueMinor: 27_200_00n,
    });
  });
  it('takes a deduction noticed later on its own', () => {
    expect(
      applySettlement(
        { ...none, receivedMinor: 43_200_00n },
        { receivedMinor: 0n, tdsMinor: 4_000_00n },
        inr,
      ),
    ).toMatchObject({ ok: true, status: 'paid' });
  });
  it('refuses nothing, negatives and too much, and says how much is due', () => {
    for (const entry of [
      { receivedMinor: 0n, tdsMinor: 0n },
      { receivedMinor: -1n, tdsMinor: 5n },
      { receivedMinor: 5n, tdsMinor: -1n },
    ])
      expect(applySettlement(none, entry, inr)).toEqual({
        ok: false,
        error: 'Enter an amount more than zero.',
      });
    expect(applySettlement(none, { receivedMinor: 47_200_01n, tdsMinor: 0n }, inr)).toEqual({
      ok: false,
      error: 'This is more than the amount due (₹47,200.00).',
    });
    expect(applySettlement(none, { receivedMinor: 47_200_00n, tdsMinor: 1n }, inr)).toEqual({
      ok: false,
      error: 'The amount and the TDS together are more than the amount due (₹47,200.00).',
    });
  });
});
