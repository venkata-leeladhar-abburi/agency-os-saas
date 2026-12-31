import { describe, expect, it } from 'vitest';
import {
  billingInvoiceLines,
  billingState,
  checkSchedule,
  DEFAULT_SCHEDULE,
  describeDue,
  emptyParts,
  formatPercentBp,
  nextToBill,
  readBillingLines,
  readSchedule,
  scheduleTerms,
  splitAmount,
  splitQuote,
  storeBillingLines,
  taxStep,
  type BillingFacts,
  type PaymentSchedule,
} from './payment-schedule';
import { SEVEN_PHASES } from './phases';
import { calculateQuote, type QuoteInput } from './sales-docs';
import { calculateInvoice } from './tax';

const signing = { kind: 'signing' } as const;
const parts = (...percents: number[]): PaymentSchedule =>
  percents.map((percentBp, i) => ({ label: `Part ${i + 1}`, percentBp, due: signing }));

const intra = {
  currency: 'INR',
  supplierStateCode: '36',
  placeOfSupply: { kind: 'india', stateCode: '36' },
} as const;

describe('the default schedule', () => {
  it('is valid and waits for a phase the default template has', () => {
    expect(checkSchedule(DEFAULT_SCHEDULE)).toBeNull();
    const build = SEVEN_PHASES.phases.find((p) => p.name === 'Build');
    expect(build?.gate?.title).toBe('Acceptance testing sign-off');
    expect(scheduleTerms(DEFAULT_SCHEDULE)).toBe(
      '50% on signing, 50% when Build is approved. Invoices are due within 7 days.',
    );
  });
});

describe('checkSchedule', () => {
  it('needs one to six parts that make 100%', () => {
    expect(checkSchedule([])?.schedule).toBe('Add at least one part.');
    expect(checkSchedule(parts(5000, 4000))?.schedule).toBe(
      'The parts add up to 90%. They need to make 100%.',
    );
    expect(checkSchedule(parts(3333, 3333, 3334))).toBeNull();
    expect(checkSchedule(parts(1000, 1000, 1000, 1000, 1000, 1000, 4000))?.schedule).toBe(
      'Use up to 6 parts.',
    );
  });

  it('says what to fix on each part', () => {
    const errors = checkSchedule([
      { label: ' ', percentBp: 0, due: { kind: 'phase', phase: '' } },
      { label: 'x'.repeat(61), percentBp: 10_000, due: { kind: 'date', on: '2026-02-30' } },
      { label: 'Third', percentBp: 1.5, due: { kind: 'date', on: 'soon' } },
    ]);
    expect(errors?.schedule).toBeUndefined();
    expect(errors?.parts[0]).toEqual({
      label: 'Name this part, like Advance.',
      percent: 'Use a percent above 0, up to 100.',
      phase: 'Pick a phase.',
    });
    expect(errors?.parts[1]).toEqual({
      label: 'Keep the name under 60 characters.',
      date: 'Pick a date.',
    });
    expect(errors?.parts[2]?.date).toBe('Pick a date.');
  });
});

describe('readSchedule', () => {
  it('reads back what was stored', () => {
    const schedule: PaymentSchedule = [
      ...DEFAULT_SCHEDULE.slice(0, 1),
      { label: 'Middle', percentBp: 2500, due: { kind: 'phase', phase: 'Design' } },
      { label: 'Last', percentBp: 2500, due: { kind: 'date', on: '2026-10-25' } },
    ];
    expect(readSchedule(JSON.parse(JSON.stringify(schedule)))).toEqual(schedule);
  });

  it('gives null for old quotes and anything malformed', () => {
    const due = { kind: 'signing' };
    for (const bad of [
      null,
      undefined,
      'text',
      [],
      [null],
      [{ label: 1, percentBp: 10_000, due }],
      [{ label: 'A', percentBp: '100', due }],
      [{ label: 'A', percentBp: 10_000, due: null }],
      [{ label: 'A', percentBp: 10_000, due: { kind: 'later' } }],
      [{ label: 'A', percentBp: 10_000, due: { kind: 'phase' } }],
      [{ label: 'A', percentBp: 9_000, due }],
    ])
      expect(readSchedule(bad)).toBeNull();
  });
});

describe('wording', () => {
  it('describes when each part is due', () => {
    expect(describeDue(signing)).toBe('On signing');
    expect(describeDue({ kind: 'phase', phase: 'Design' })).toBe('When Design is approved');
    expect(describeDue({ kind: 'date', on: '2026-10-25' })).toBe('On 25 Oct 2026');
    expect(formatPercentBp(5000)).toBe('50%');
    expect(formatPercentBp(3333)).toBe('33.33%');
    expect(formatPercentBp(1250)).toBe('12.5%');
  });
});

describe('splitAmount', () => {
  it('keeps every part but the last to whole steps', () => {
    expect(taxStep(1800)).toBe(100n);
    expect(taxStep(500)).toBe(40n);
    expect(taxStep(0)).toBe(1n);
    expect(splitAmount(10_001n, [5000, 5000], 100n)).toEqual([5_000n, 5_001n]);
    expect(splitAmount(100_000n, [3333, 3333, 3334], 100n)).toEqual([33_300n, 33_400n, 33_300n]);
  });

  it('never goes below zero on tiny amounts', () => {
    expect(splitAmount(50n, [5000, 5000], 100n)).toEqual([0n, 50n]);
    expect(splitAmount(150n, [9999, 1], 100n)).toEqual([100n, 50n]);
    expect(splitAmount(0n, [5000, 5000], 100n)).toEqual([0n, 0n]);
  });
});

describe('splitQuote', () => {
  it('splits a GST quote into invoices that add up', () => {
    const quote = calculateQuote({
      ...intra,
      discountMinor: 3_000_000n,
      lines: [
        {
          description: 'Website',
          sac: '998314',
          quantity: 1,
          rateMinor: 20_000_000n,
          taxRateBp: 1800,
        },
        { description: 'Copy', quantity: 2, rateMinor: 5_000_000n, taxRateBp: 1800 },
      ],
    });
    const split = splitQuote(quote, DEFAULT_SCHEDULE);
    expect(split.map((p) => p.totalMinor)).toEqual([15_930_000n, 15_930_000n]);
    expect(split[0]).toMatchObject({
      label: 'Advance',
      subtotalMinor: 13_500_000n,
      taxMinor: 2_430_000n,
      lines: [
        { description: 'Website', sac: '998314', amountMinor: 9_000_000n, taxRateBp: 1800 },
        { description: 'Copy', sac: null, amountMinor: 4_500_000n, taxRateBp: 1800 },
      ],
    });
    expect(emptyParts(split)).toEqual([]);
  });

  it('leaves out lines that come to nothing, and finds empty parts', () => {
    const quote = calculateQuote({
      ...intra,
      lines: [{ description: 'Tiny', quantity: 1, rateMinor: 50n, taxRateBp: 1800 }],
    });
    const split = splitQuote(quote, DEFAULT_SCHEDULE);
    expect(split[0]?.lines).toEqual([]);
    expect(split[1]?.totalMinor).toBe(quote.total.amountMinor);
    expect(emptyParts(split)).toEqual([0]);
  });

  it('refuses a broken schedule and a rounded total', () => {
    const lines = [{ description: 'Work', quantity: 1, rateMinor: 10_049n, taxRateBp: 1800 }];
    const rounded = calculateQuote({ ...intra, lines, roundOff: true });
    expect(() => splitQuote(rounded, DEFAULT_SCHEDULE)).toThrow('rounded total');
    expect(() => splitQuote(calculateQuote({ ...intra, lines }), parts(4000))).toThrow('not valid');
  });

  it('always equals the quote to the paisa, whatever the lines, rates and percents', () => {
    // A fixed seed, so a failure can be repeated.
    let seed = 20261231;
    const next = (max: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return Math.floor((seed / 2_147_483_648) * max);
    };
    const supplies = [
      intra,
      { ...intra, placeOfSupply: { kind: 'india', stateCode: '29' } },
      {
        currency: 'USD',
        supplierStateCode: '36',
        placeOfSupply: { kind: 'export', country: 'US' },
      },
      {
        currency: 'USD',
        supplierStateCode: '36',
        placeOfSupply: { kind: 'export', country: 'US' },
        hasValidLut: true,
      },
      { currency: 'INR', placeOfSupply: { kind: 'india', stateCode: '36' } },
    ] satisfies Omit<QuoteInput, 'lines'>[];

    for (let run = 0; run < 3000; run++) {
      const lines = Array.from({ length: 1 + next(5) }, (_, i) => ({
        description: `Line ${i}`,
        quantity: `${1 + next(20)}.${next(1000)}`,
        rateMinor: BigInt(1 + next(run % 3 === 0 ? 500 : 90_000_000)),
        taxRateBp: [0, 25, 300, 500, 1200, 1800, 2800][next(7)]!,
      }));
      const supply = supplies[run % supplies.length]!;
      const gross = calculateQuote({ ...supply, lines }).subtotal.amountMinor;
      const quote = calculateQuote({
        ...supply,
        lines,
        discountMinor: next(2) ? (gross * BigInt(next(100))) / 100n : 0n,
      });
      const cuts = [...new Set(Array.from({ length: next(6) }, () => 1 + next(9_999)))].sort(
        (a, b) => a - b,
      );
      const percents = [...cuts, 10_000].map((c, i) => c - (cuts[i - 1] ?? 0));
      const split = splitQuote(quote, parts(...percents));

      const sum = (pick: (p: (typeof split)[number]) => bigint) =>
        split.reduce((s, p) => s + pick(p), 0n);
      expect(sum((p) => p.totalMinor)).toBe(quote.total.amountMinor);
      expect(sum((p) => p.subtotalMinor)).toBe(quote.subtotal.amountMinor);

      // The invoices made from the parts say the same, head by head.
      const invoices = split.map((p) =>
        calculateInvoice({ ...supply, lines: billingInvoiceLines(p.lines, p) }),
      );
      for (const head of ['cgst', 'sgst', 'igst', 'total'] as const)
        expect(invoices.reduce((s, i) => s + i[head].amountMinor, 0n)).toBe(
          quote[head].amountMinor,
        );
      expect(split.every((p) => p.lines.every((l) => l.amountMinor > 0n))).toBe(true);
    }
  });
});

describe('billing lines', () => {
  it('say which part they are, and survive storage', () => {
    const lines = [{ description: 'Website', sac: null, amountMinor: 9_000_000n, taxRateBp: 1800 }];
    expect(billingInvoiceLines(lines, { label: 'Advance', percentBp: 5000 })).toEqual([
      {
        description: 'Website (Advance, 50%)',
        sac: undefined,
        quantity: '1',
        rateMinor: 9_000_000n,
        taxRateBp: 1800,
      },
    ]);
    expect(readBillingLines(JSON.parse(JSON.stringify(storeBillingLines(lines))))).toEqual(lines);
  });
});

describe('billingState', () => {
  const at = (facts: Partial<BillingFacts>) =>
    billingState({ due: signing, phase: null, invoiceStatus: null, today: '2026-10-25', ...facts });
  const build = { kind: 'phase', phase: 'Build' } as const;

  it('follows the invoice when there is one', () => {
    expect(at({ invoiceStatus: 'draft' })).toBe('draft');
    expect(at({ invoiceStatus: 'issued' })).toBe('sent');
    expect(at({ invoiceStatus: 'partially_paid' })).toBe('sent');
    expect(at({ invoiceStatus: 'paid' })).toBe('paid');
    expect(at({ invoiceStatus: 'cancelled' })).toBe('ready');
  });

  it('is ready on signing, on the date, or when the phase is approved', () => {
    expect(at({})).toBe('ready');
    expect(at({ due: { kind: 'date', on: '2026-10-25' } })).toBe('ready');
    expect(at({ due: { kind: 'date', on: '2026-10-26' } })).toBe('later');
    expect(at({ due: build, phase: { status: 'in_progress', gateStatus: 'waiting' } })).toBe(
      'later',
    );
    expect(at({ due: build, phase: { status: 'done', gateStatus: 'approved' } })).toBe('ready');
    expect(at({ due: build, phase: { status: 'in_progress', gateStatus: null } })).toBe('later');
    expect(at({ due: build, phase: { status: 'done', gateStatus: null } })).toBe('ready');
    expect(at({ due: build, phase: { status: 'skipped', gateStatus: 'skipped' } })).toBe('ready');
    expect(at({ due: build, phase: null })).toBe('ready');
  });

  it('picks what to act on next', () => {
    const list = (...states: ReturnType<typeof at>[]) => states.map((state) => ({ state }));
    expect(nextToBill(list('paid', 'draft', 'ready'))).toEqual({ state: 'ready' });
    expect(nextToBill(list('paid', 'draft', 'later'))).toEqual({ state: 'draft' });
    expect(nextToBill(list('sent', 'later'))).toBeNull();
  });
});
