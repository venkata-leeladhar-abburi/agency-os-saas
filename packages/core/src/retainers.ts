import { formatDate } from './dates';
import { divRoundHalfUp, parseDecimal } from './decimal';
import { convertMoney, money, type CurrencyCode, type Money } from './money';

/**
 * Retainers (M19): work billed every month, quarter or year. Every date here is a calendar date
 * in the workspace's time zone, YYYY-MM-DD, so nothing shifts with the clock.
 */
export type RetainerEvery = 'month' | 'quarter' | 'year';
/** In advance: on the period's first day. After: on the day after its last. */
export type RetainerTiming = 'advance' | 'after';
/** How the days before the first billing day are charged. */
export type RetainerFirst = 'full' | 'days' | 'free';
export type RetainerStatus = 'scheduled' | 'active' | 'paused' | 'ended';

/** A pause that is over: from the day it began up to, not including, the day work resumed. */
export type RetainerPause = { from: string; to: string };

export type RetainerTerms = {
  startsOn: string;
  /** The last day it covers; null while it runs on. */
  endsOn: string | null;
  /** 1 to 31. In a shorter month it is that month's last day. */
  billingDay: number;
  every: RetainerEvery;
  timing: RetainerTiming;
  first: RetainerFirst;
  /** The day the pause that is on now began. */
  pausedOn: string | null;
  pauses: readonly RetainerPause[];
};

export type RetainerLine = {
  description: string;
  sac?: string;
  /** Up to three decimals, as on an invoice. */
  quantity: string;
  rateMinor: bigint;
  taxRateBp: number;
};

/** What each full period costs from a date on. */
export type RetainerPrice = { fromOn: string; lines: RetainerLine[] };

export type RetainerPeriod = {
  startsOn: string;
  endsOn: string;
  /** The day its invoice is made. */
  billOn: string;
  /** Set for the days before the first billing day. */
  partial: {
    days: number;
    /** The days in the month those days are a share of. */
    ofDays: number;
  } | null;
};

export const RETAINER_MONTHS: Record<RetainerEvery, number> = { month: 1, quarter: 3, year: 12 };

export const RETAINER_EVERY_LABELS: Record<RetainerEvery, string> = {
  month: 'Every month',
  quarter: 'Every quarter',
  year: 'Every year',
};

/** "₹40,000 a month". */
export const RETAINER_PER: Record<RetainerEvery, string> = {
  month: 'a month',
  quarter: 'a quarter',
  year: 'a year',
};

// ---- Calendar days ----

const DAY_MS = 86_400_000;
const at = (date: string) => Date.parse(`${date}T00:00:00Z`);
const isoOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The calendar date some days later (or earlier, with a minus). */
export function addDays(date: string, days: number): string {
  return isoOf(at(date) + days * DAY_MS);
}

/** Days from one calendar date to another, not counting the last. */
export function daysBetween(from: string, to: string): number {
  return Math.round((at(to) - at(from)) / DAY_MS);
}

/**
 * The billing day some months after the month of a date: the chosen day, or the month's last day
 * when it is shorter. Always worked out from the chosen day, so the 31st comes back after February.
 */
export function billingDate(date: string, billingDay: number, monthsLater = 0): string {
  const [y, m] = date.split('-').map(Number) as [number, number];
  const month = y * 12 + (m - 1) + monthsLater;
  const year = Math.floor(month / 12);
  const last = new Date(Date.UTC(year, (month % 12) + 1, 0)).getUTCDate();
  return isoOf(Date.UTC(year, month % 12, Math.min(billingDay, last)));
}

// ---- Periods ----

/** The first billing day on or after the day the retainer starts. */
export function firstBillingDate(terms: Pick<RetainerTerms, 'startsOn' | 'billingDay'>): string {
  const same = billingDate(terms.startsOn, terms.billingDay);
  return same >= terms.startsOn ? same : billingDate(terms.startsOn, terms.billingDay, 1);
}

function period(
  terms: RetainerTerms,
  startsOn: string,
  lastDay: string,
  partial: RetainerPeriod['partial'],
): RetainerPeriod {
  const endsOn = terms.endsOn && terms.endsOn < lastDay ? terms.endsOn : lastDay;
  return {
    startsOn,
    endsOn,
    billOn: terms.timing === 'advance' ? startsOn : addDays(endsOn, 1),
    partial,
  };
}

/**
 * Every period that starts on or before a date, oldest first. None starts after the retainer ends;
 * the last one stops on the end date.
 */
export function retainerPeriods(terms: RetainerTerms, through: string): RetainerPeriod[] {
  const until = terms.endsOn && terms.endsOn < through ? terms.endsOn : through;
  const first = firstBillingDate(terms);
  const out: RetainerPeriod[] = [];
  if (terms.startsOn < first && terms.startsOn <= until)
    out.push(
      period(terms, terms.startsOn, addDays(first, -1), {
        days: daysBetween(terms.startsOn, first),
        ofDays: daysBetween(billingDate(first, terms.billingDay, -1), first),
      }),
    );
  const step = RETAINER_MONTHS[terms.every];
  for (let n = 0; ; n += step) {
    const start = billingDate(first, terms.billingDay, n);
    if (start > until) return out;
    const next = billingDate(first, terms.billingDay, n + step);
    out.push(period(terms, start, addDays(next, -1), null));
  }
}

/** Whether a period that starts on this day falls in a pause. It is then never billed. */
export function startsPaused(
  terms: Pick<RetainerTerms, 'pausedOn' | 'pauses'>,
  startsOn: string,
): boolean {
  return (
    (terms.pausedOn !== null && startsOn >= terms.pausedOn) ||
    terms.pauses.some((p) => startsOn >= p.from && startsOn < p.to)
  );
}

/** Whether a period has an invoice at all: not paused, and not the free first days. */
export function periodIsBilled(terms: RetainerTerms, p: RetainerPeriod): boolean {
  return !startsPaused(terms, p.startsOn) && !(p.partial && terms.first === 'free');
}

/** The first period still to come that will be billed, after today; null when there is none. */
export function nextRetainerPeriod(terms: RetainerTerms, today: string): RetainerPeriod | null {
  // Far enough for the next period of a yearly retainer that is yet to start.
  const from = terms.startsOn > today ? terms.startsOn : today;
  return (
    retainerPeriods(terms, billingDate(from, 1, 26)).find(
      (p) => p.billOn > today && periodIsBilled(terms, p),
    ) ?? null
  );
}

export type RetainerPeriodState =
  /** Its billing day hasn't come. */
  | 'upcoming'
  /** Its billing day has come and it has no invoice, however long ago that was. */
  | 'ready'
  /** The first days, free. */
  | 'free'
  /** It started during a pause: no invoice, now or later. */
  | 'paused'
  /** It has an invoice: a draft, sent or paid. */
  | 'billed';

/** Where a period stands. `billed` is whether a live (not cancelled) invoice bills it. */
export function retainerPeriodState(
  terms: RetainerTerms,
  p: RetainerPeriod,
  { billed, today }: { billed: boolean; today: string },
): RetainerPeriodState {
  if (billed) return 'billed';
  if (startsPaused(terms, p.startsOn)) return 'paused';
  if (p.partial && terms.first === 'free') return 'free';
  return p.billOn <= today ? 'ready' : 'upcoming';
}

/** Where the retainer stands on a day. Worked out from its dates, never stored. */
export function retainerStatus(
  terms: Pick<RetainerTerms, 'startsOn' | 'endsOn' | 'pausedOn'>,
  today: string,
): RetainerStatus {
  if (terms.endsOn && terms.endsOn < today) return 'ended';
  if (terms.pausedOn) return 'paused';
  return terms.startsOn > today ? 'scheduled' : 'active';
}

/** Pauses as they are stored; anything malformed is left out. */
export function readPauses(value: unknown): RetainerPause[] {
  if (!Array.isArray(value)) return [];
  return (value as unknown[]).flatMap((p) => {
    const { from, to } = (p ?? {}) as Record<string, unknown>;
    return typeof from === 'string' && typeof to === 'string' ? [{ from, to }] : [];
  });
}

// ---- Prices ----

/** A retainer's lines as stored in the database (jsonb can't hold a bigint). */
export type StoredRetainerLine = Omit<RetainerLine, 'rateMinor'> & { rateMinor: string };

export function storeRetainerLines(lines: readonly RetainerLine[]): StoredRetainerLine[] {
  return lines.map((l) => ({ ...l, rateMinor: l.rateMinor.toString() }));
}

export function readRetainerLines(lines: readonly StoredRetainerLine[]): RetainerLine[] {
  return lines.map((l) => ({ ...l, rateMinor: BigInt(l.rateMinor) }));
}

const lineAmount = (l: RetainerLine) =>
  divRoundHalfUp(parseDecimal(l.quantity, 3) * l.rateMinor, 1000n);

/** What a full period costs, before GST. */
export function retainerAmount(lines: readonly RetainerLine[]): bigint {
  return lines.reduce((sum, l) => sum + lineAmount(l), 0n);
}

/** The price in force on a day: the latest one that applies from that day or before. */
export function priceOn<T extends { fromOn: string }>(prices: readonly T[], day: string): T | null {
  return prices.reduce<T | null>(
    (best, p) => (p.fromOn <= day && (!best || p.fromOn > best.fromOn) ? p : best),
    null,
  );
}

/** "1 Nov to 30 Nov 2026", with both years when they differ. */
export function formatPeriod(p: Pick<RetainerPeriod, 'startsOn' | 'endsOn'>): string {
  const year = p.startsOn.slice(0, 4) !== p.endsOn.slice(0, 4);
  return `${formatDate(p.startsOn, { year })} to ${formatDate(p.endsOn)}`;
}

/**
 * The lines a period is invoiced with, before GST. A full period has the retainer's own lines. The
 * first days have one month's share of each line, in full or by days, rounded half up per line.
 */
export function retainerInvoiceLines(
  terms: Pick<RetainerTerms, 'every' | 'first'>,
  p: RetainerPeriod,
  lines: readonly RetainerLine[],
): RetainerLine[] {
  const dates = formatPeriod(p);
  if (!p.partial)
    return lines.map((l) => ({ ...l, description: `${l.description.trim()}, ${dates}` }));
  const { days, ofDays } = p.partial;
  const months = BigInt(RETAINER_MONTHS[terms.every]);
  const byDays = terms.first === 'days';
  return lines.map((l) => ({
    ...l,
    description: `${l.description.trim()}, ${dates}${byDays ? ` (${days} of ${ofDays} days)` : ''}`,
    quantity: '1',
    rateMinor: byDays
      ? divRoundHalfUp(lineAmount(l) * BigInt(days), months * BigInt(ofDays))
      : divRoundHalfUp(lineAmount(l), months),
  }));
}

// ---- Money coming in each month ----

export type RecurringItem = {
  currency: CurrencyCode;
  every: RetainerEvery;
  /** A full period's price before GST. */
  amountMinor: bigint;
};

export type MonthlyRecurring = {
  /** In the base currency, with what could be converted. */
  total: Money;
  /** Totals in other currencies that are in it, and the rate used. */
  converted: { money: Money; rate: string }[];
  /** Totals in other currencies with no rate to convert them: not in the total. */
  separate: Money[];
};

/**
 * What active retainers bring in each month before GST: quarters ÷ 3, years ÷ 12. Added up exactly
 * per currency, then rounded once. Another currency is converted only with a rate it is given.
 */
export function monthlyRecurring(
  items: readonly RecurringItem[],
  { base = 'INR', rates = {} }: { base?: CurrencyCode; rates?: Record<string, string> } = {},
): MonthlyRecurring {
  const twelfths = new Map<string, bigint>();
  for (const i of items) {
    const code = i.currency.toUpperCase();
    const share = i.amountMinor * BigInt(12 / RETAINER_MONTHS[i.every]);
    twelfths.set(code, (twelfths.get(code) ?? 0n) + share);
  }
  const home = base.toUpperCase();
  const out: MonthlyRecurring = {
    total: money(divRoundHalfUp(twelfths.get(home) ?? 0n, 12n), home),
    converted: [],
    separate: [],
  };
  for (const [code, sum] of [...twelfths].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (code === home) continue;
    const each = money(divRoundHalfUp(sum, 12n), code);
    const rate = rates[code];
    if (!rate) {
      out.separate.push(each);
      continue;
    }
    out.converted.push({ money: each, rate });
    out.total.amountMinor += convertMoney(each, rate, home).amountMinor;
  }
  return out;
}

// ---- Which period ----

/** A period's own name: the retainer and the day it starts. The same however often it is worked out. */
export function retainerPeriodId(retainerId: string, startsOn: string): string {
  return `${retainerId}:${startsOn}`;
}

export function parseRetainerPeriodId(id: string): { retainerId: string; startsOn: string } | null {
  const match = /^(.+):(\d{4}-\d{2}-\d{2})$/.exec(id);
  return match ? { retainerId: match[1]!, startsOn: match[2]! } : null;
}
