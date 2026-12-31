import { describe, expect, it } from 'vitest';
import {
  billingDate,
  firstBillingDate,
  formatPeriod,
  monthlyRecurring,
  nextRetainerPeriod,
  parseRetainerPeriodId,
  periodIsBilled,
  priceOn,
  readPauses,
  readRetainerLines,
  retainerAmount,
  retainerInvoiceLines,
  retainerPeriodId,
  retainerPeriods,
  retainerPeriodState,
  retainerStatus,
  startsPaused,
  storeRetainerLines,
  type RetainerLine,
  type RetainerTerms,
} from './retainers';

const terms = (t: Partial<RetainerTerms> = {}): RetainerTerms => ({
  startsOn: '2026-11-01',
  endsOn: null,
  billingDay: 1,
  every: 'month',
  timing: 'advance',
  first: 'days',
  pausedOn: null,
  pauses: [],
  ...t,
});
const line = (rateMinor: bigint, quantity = '1'): RetainerLine => ({
  description: 'Social media management',
  sac: '998361',
  quantity,
  rateMinor,
  taxRateBp: 1800,
});
const starts = (t: RetainerTerms, through: string) =>
  retainerPeriods(t, through).map((p) => p.startsOn);

describe('billing days', () => {
  it('bills the 31st on each month’s last day and comes back to the 31st', () => {
    expect(starts(terms({ startsOn: '2026-10-31', billingDay: 31 }), '2027-10-31')).toEqual([
      '2026-10-31',
      '2026-11-30',
      '2026-12-31',
      '2027-01-31',
      '2027-02-28',
      '2027-03-31',
      '2027-04-30',
      '2027-05-31',
      '2027-06-30',
      '2027-07-31',
      '2027-08-31',
      '2027-09-30',
      '2027-10-31',
    ]);
  });

  it('uses 29 February in a leap year, and 28 February otherwise', () => {
    for (const day of [29, 30, 31]) {
      expect(billingDate('2028-02-10', day)).toBe('2028-02-29');
      expect(billingDate('2027-02-10', day)).toBe('2027-02-28');
      expect(billingDate('2028-02-29', day, 1)).toBe(`2028-03-${day}`);
    }
    expect(billingDate('2100-02-01', 29)).toBe('2100-02-28');
    expect(billingDate('2028-02-01', 28)).toBe('2028-02-28');
  });

  it('steps across the year end, both ways', () => {
    expect(billingDate('2026-12-31', 31, 2)).toBe('2027-02-28');
    expect(billingDate('2027-01-15', 5, -1)).toBe('2026-12-05');
  });

  it('starts the quarter or year on the first billing day', () => {
    expect(
      starts(terms({ every: 'quarter', startsOn: '2026-11-30', billingDay: 31 }), '2027-09-01'),
    ).toEqual(['2026-11-30', '2027-02-28', '2027-05-31', '2027-08-31']);
    expect(
      starts(terms({ every: 'year', startsOn: '2028-02-29', billingDay: 29 }), '2032-03-01'),
    ).toEqual(['2028-02-29', '2029-02-28', '2030-02-28', '2031-02-28', '2032-02-29']);
  });

  it('leaves no day out and covers none twice', () => {
    for (const billingDay of [1, 15, 29, 30, 31]) {
      const list = retainerPeriods(terms({ startsOn: '2027-01-10', billingDay }), '2029-01-01');
      for (const [i, p] of list.slice(1).entries())
        expect(Date.parse(p.startsOn) - Date.parse(list[i]!.endsOn)).toBe(86_400_000);
    }
  });
});

describe('periods', () => {
  it('has a first part before the billing day', () => {
    const [part, full] = retainerPeriods(terms({ startsOn: '2026-11-10' }), '2026-12-31');
    expect(part).toEqual({
      startsOn: '2026-11-10',
      endsOn: '2026-11-30',
      billOn: '2026-11-10',
      partial: { days: 21, ofDays: 30 },
    });
    expect(full).toMatchObject({ startsOn: '2026-12-01', endsOn: '2026-12-31', partial: null });
  });

  it('has none when it starts on the billing day, a month’s last day included', () => {
    expect(firstBillingDate({ startsOn: '2027-02-28', billingDay: 31 })).toBe('2027-02-28');
    expect(retainerPeriods(terms(), '2026-11-30')).toHaveLength(1);
  });

  it('bills after the period on the day after it ends', () => {
    const t = terms({ timing: 'after' });
    expect(retainerPeriods(t, '2026-11-15')[0]!.billOn).toBe('2026-12-01');
  });

  it('stops at the end date, which can cut the last period short', () => {
    const t = terms({ endsOn: '2027-01-15', timing: 'after' });
    const list = retainerPeriods(t, '2028-01-01');
    expect(list.map((p) => p.startsOn)).toEqual(['2026-11-01', '2026-12-01', '2027-01-01']);
    expect(list.at(-1)).toMatchObject({ endsOn: '2027-01-15', billOn: '2027-01-16' });
    expect(
      retainerPeriods(terms({ startsOn: '2026-11-10', endsOn: '2026-11-20' }), '2027-01-01'),
    ).toMatchObject([{ endsOn: '2026-11-20' }]);
  });

  it('makes no invoice for what starts in a pause, and starts again after it', () => {
    const t = terms({ pauses: [{ from: '2026-12-10', to: '2027-02-01' }] });
    const billed = retainerPeriods(t, '2027-03-01').filter((p) => periodIsBilled(t, p));
    // December was running when it paused; January started in the pause; February starts the day it ended.
    expect(billed.map((p) => p.startsOn)).toEqual([
      '2026-11-01',
      '2026-12-01',
      '2027-02-01',
      '2027-03-01',
    ]);
    expect(startsPaused(terms({ pausedOn: '2026-12-01' }), '2026-12-01')).toBe(true);
    expect(startsPaused(terms({ pausedOn: '2026-12-02' }), '2026-12-01')).toBe(false);
  });

  it('says where each period stands', () => {
    const t = terms({ startsOn: '2026-10-20', first: 'free', pausedOn: '2027-01-01' });
    const today = '2026-12-01';
    const states = retainerPeriods(t, '2027-01-01').map((p) =>
      retainerPeriodState(t, p, { billed: p.startsOn === '2026-11-01', today }),
    );
    expect(states).toEqual(['free', 'billed', 'ready', 'paused']);
    const next = retainerPeriods(terms(), '2027-01-01').at(-1)!;
    expect(retainerPeriodState(terms(), next, { billed: false, today })).toBe('upcoming');
  });

  it('finds the next period to bill, past a free start, and none when paused or ended', () => {
    expect(nextRetainerPeriod(terms(), '2026-11-01')?.billOn).toBe('2026-12-01');
    expect(
      nextRetainerPeriod(terms({ startsOn: '2027-06-10', every: 'year' }), '2026-11-01')?.billOn,
    ).toBe('2027-06-10');
    expect(
      nextRetainerPeriod(terms({ startsOn: '2027-06-10', first: 'free' }), '2026-11-01')?.billOn,
    ).toBe('2027-07-01');
    expect(
      nextRetainerPeriod(terms({ every: 'year', timing: 'after' }), '2026-11-02')?.billOn,
    ).toBe('2027-11-01');
    expect(nextRetainerPeriod(terms({ pausedOn: '2026-11-02' }), '2026-11-05')).toBeNull();
    expect(nextRetainerPeriod(terms({ endsOn: '2026-11-20' }), '2026-11-05')).toBeNull();
  });

  it('works out the status from the dates', () => {
    expect(retainerStatus(terms(), '2026-10-31')).toBe('scheduled');
    expect(retainerStatus(terms(), '2026-11-01')).toBe('active');
    expect(retainerStatus(terms({ pausedOn: '2026-11-05' }), '2026-11-05')).toBe('paused');
    expect(retainerStatus(terms({ endsOn: '2026-11-30' }), '2026-11-30')).toBe('active');
    expect(
      retainerStatus(terms({ endsOn: '2026-11-30', pausedOn: '2026-11-05' }), '2026-12-01'),
    ).toBe('ended');
  });
});

describe('prices', () => {
  const [part, full] = retainerPeriods(terms({ startsOn: '2026-11-10' }), '2026-12-01');

  it('bills a full period with the retainer’s own lines and its dates', () => {
    expect(retainerInvoiceLines(terms(), full!, [line(4_000_000n, '1.5')])).toEqual([
      {
        ...line(4_000_000n, '1.5'),
        description: 'Social media management, 1 Dec to 31 Dec 2026',
      },
    ]);
  });

  it('bills the first part in full, or by days rounded half up', () => {
    const lines = [line(4_000_000n)];
    expect(retainerInvoiceLines(terms({ first: 'full' }), part!, lines)).toMatchObject([
      { quantity: '1', rateMinor: 4_000_000n },
    ]);
    // ₹40,000 × 21 ÷ 30 = ₹28,000.
    expect(retainerInvoiceLines(terms(), part!, lines)).toEqual([
      {
        ...line(2_800_000n),
        description: 'Social media management, 10 Nov to 30 Nov 2026 (21 of 30 days)',
      },
    ]);
    // ₹10,000.01 × 21 ÷ 30 = ₹7,000.007.
    expect(retainerInvoiceLines(terms(), part!, [line(1_000_001n)])[0]!.rateMinor).toBe(700_001n);
  });

  it('uses one month’s share of a quarter or year for the first part', () => {
    const lines = [line(12_000_000n)];
    const rate = (t: Partial<RetainerTerms>) =>
      retainerInvoiceLines(terms(t), part!, lines)[0]!.rateMinor;
    expect(rate({ every: 'quarter', first: 'full' })).toBe(4_000_000n);
    expect(rate({ every: 'quarter', first: 'days' })).toBe(2_800_000n);
    expect(rate({ every: 'year', first: 'days' })).toBe(700_000n);
  });

  it('uses the price in force when the period starts', () => {
    const prices = [
      { fromOn: '2027-04-01', n: 3 },
      { fromOn: '2026-11-01', n: 1 },
      { fromOn: '2027-01-01', n: 2 },
    ];
    expect(priceOn(prices, '2026-10-31')).toBeNull();
    expect(priceOn(prices, '2026-12-31')?.n).toBe(1);
    expect(priceOn(prices, '2027-01-01')?.n).toBe(2);
    expect(priceOn(prices, '2030-01-01')?.n).toBe(3);
  });

  it('adds up and stores lines without losing a paisa', () => {
    const lines = [line(33_333n, '3'), line(123_457n, '1.5')];
    expect(retainerAmount(lines)).toBe(99_999n + 185_186n);
    expect(readRetainerLines(JSON.parse(JSON.stringify(storeRetainerLines(lines))))).toEqual(lines);
  });

  it('writes a period with both years only when they differ', () => {
    expect(formatPeriod({ startsOn: '2026-12-15', endsOn: '2027-01-14' })).toBe(
      '15 Dec 2026 to 14 Jan 2027',
    );
  });
});

describe('money coming in each month', () => {
  it('divides quarters by 3 and years by 12, and rounds once', () => {
    const r = monthlyRecurring([
      { currency: 'INR', every: 'month', amountMinor: 4_000_000n },
      { currency: 'INR', every: 'quarter', amountMinor: 9_000_000n },
      { currency: 'INR', every: 'year', amountMinor: 12_000_000n },
    ]);
    expect(r).toEqual({
      total: { amountMinor: 8_000_000n, currency: 'INR' },
      converted: [],
      separate: [],
    });
    const thirds = Array.from({ length: 3 }, () => ({
      currency: 'INR',
      every: 'quarter' as const,
      amountMinor: 100n,
    }));
    expect(monthlyRecurring(thirds).total.amountMinor).toBe(100n);
  });

  it('converts another currency only with a rate, and lists the rest apart', () => {
    const r = monthlyRecurring(
      [
        { currency: 'USD', every: 'month', amountMinor: 100_000n },
        { currency: 'GBP', every: 'month', amountMinor: 50_000n },
      ],
      { rates: { USD: '84.20' } },
    );
    expect(r.total.amountMinor).toBe(8_420_000n);
    expect(r.converted).toEqual([
      { money: { amountMinor: 100_000n, currency: 'USD' }, rate: '84.20' },
    ]);
    expect(r.separate).toEqual([{ amountMinor: 50_000n, currency: 'GBP' }]);
  });
});

it('names a period by its retainer and first day', () => {
  const id = retainerPeriodId('ret-1', '2026-11-01');
  expect(parseRetainerPeriodId(id)).toEqual({ retainerId: 'ret-1', startsOn: '2026-11-01' });
  expect(parseRetainerPeriodId('ret-1')).toBeNull();
});

it('reads stored pauses and leaves out anything malformed', () => {
  expect(readPauses([{ from: '2026-12-01', to: '2027-01-01' }, null, { from: 1 }])).toEqual([
    { from: '2026-12-01', to: '2027-01-01' },
  ]);
  expect(readPauses(null)).toEqual([]);
});
