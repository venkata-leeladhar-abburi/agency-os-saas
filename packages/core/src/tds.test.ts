import { describe, expect, it } from 'vitest';
import {
  isTdsRate,
  matchTdsRate,
  suggestTds,
  TDS_RATES,
  tdsApplies,
  tdsOnDue,
  tdsQuarter,
  tdsQuarterLabel,
  tdsRate,
} from './tds';

// Invoice A: ₹40,000 before GST, ₹47,200 with it.
const base = { subtotalMinor: 40_000_00n, totalMinor: 47_200_00n, dueMinor: 47_200_00n };

describe('TDS (tax-test-cases O)', () => {
  it('is on the value before GST, not the total', () => {
    expect(tdsOnDue(base, 1000)).toBe(4_000_00n);
    expect(tdsOnDue(base, 200)).toBe(800_00n);
  });
  it('is on its share of what is still due', () => {
    expect(tdsOnDue({ ...base, dueMinor: 23_600_00n }, 1000)).toBe(2_000_00n);
    expect(tdsOnDue({ ...base, dueMinor: 0n }, 1000)).toBe(0n);
    expect(tdsOnDue({ subtotalMinor: 0n, totalMinor: 0n, dueMinor: 5n }, 1000)).toBe(0n);
  });
  it('suggests exactly what is missing when it is within a rupee of the rate', () => {
    expect(suggestTds(base, 43_200_00n, 1000)).toBe(4_000_00n);
    expect(suggestTds(base, 43_200_50n, 1000)).toBe(3_999_50n);
  });
  it('works back from a part payment', () => {
    // ₹21,600 received is a ₹23,600 share less 10% of its ₹20,000 before GST.
    expect(suggestTds(base, 21_600_00n, 1000)).toBe(2_000_00n);
  });
  it('is never more than is due', () => {
    expect(suggestTds(base, 47_200_00n, 1000)).toBe(0n);
    expect(suggestTds(base, 47_000_00n, 1000)).toBe(200_00n);
    expect(suggestTds({ subtotalMinor: 0n, totalMinor: 0n, dueMinor: 5n }, 0n, 1000)).toBe(0n);
    expect(suggestTds({ subtotalMinor: 100n, totalMinor: 100n, dueMinor: 100n }, 10n, 20_000)).toBe(
      90n,
    );
  });
  it('finds the rate that explains the missing money', () => {
    expect(matchTdsRate(base, 43_200_00n)).toBe('professional');
    expect(matchTdsRate(base, 46_400_00n)).toBe('technical');
    expect(matchTdsRate(base, 46_800_00n)).toBe('contract_individual');
    expect(matchTdsRate(base, 30_000_00n)).toBeNull();
    expect(matchTdsRate(base, 47_200_00n)).toBeNull();
  });
  it('applies only in rupees to clients in India', () => {
    expect(tdsApplies({ currency: 'inr', clientInIndia: true })).toBe(true);
    expect(tdsApplies({ currency: 'INR', clientInIndia: false })).toBe(false);
    expect(tdsApplies({ currency: 'USD', clientInIndia: true })).toBe(false);
  });
  it('puts a date in its quarter', () => {
    const q = (d: string) => tdsQuarter(d);
    expect(q('2026-04-01')).toEqual({ financialYear: '26-27', quarter: 1 });
    expect(q('2026-06-30').quarter).toBe(1);
    expect(q('2026-07-01').quarter).toBe(2);
    expect(q('2026-12-31').quarter).toBe(3);
    expect(q('2027-03-31')).toEqual({ financialYear: '26-27', quarter: 4 });
    expect(q('2027-04-01')).toEqual({ financialYear: '27-28', quarter: 1 });
    expect(tdsQuarterLabel(q('2026-12-31'))).toBe('Oct to Dec, 26-27');
  });
  it('knows its rates by id', () => {
    for (const r of TDS_RATES) expect(tdsRate(r.id)).toBe(r);
    expect(isTdsRate('technical')).toBe(true);
    expect(isTdsRate('x')).toBe(false);
  });
});
