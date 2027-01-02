// Retainers in words and rows for the screens. Pure, and safe in the browser.
import {
  billingDate,
  formatDate,
  formatMoney,
  nextRetainerPeriod,
  periodIsBilled,
  priceOn,
  RETAINER_MONTHS,
  RETAINER_PER,
  retainerAmount,
  retainerInvoiceLines,
  retainerPeriodId,
  retainerPeriods,
  retainerPeriodState,
  retainerStatus,
  type Money,
  type MonthlyRecurring,
  type RetainerFirst,
  type RetainerPeriod,
  type RetainerPeriodState,
  type RetainerStatus,
  type RetainerTiming,
} from '@agency-os/core';
import type { RetainerInvoice, RetainerPriceRow, RetainerRecord } from './retainer-types';

export const RETAINER_STATUS_LABELS: Record<RetainerStatus, string> = {
  scheduled: 'Not started',
  active: 'Active',
  paused: 'Paused',
  ended: 'Ended',
};

export const RETAINER_TIMING_LABELS: Record<RetainerTiming, string> = {
  advance: 'On the first day of each period',
  after: 'After each period ends',
};

export const RETAINER_FIRST_LABELS: Record<RetainerFirst, string> = {
  days: 'Charge only for those days',
  full: 'Charge a full month',
  free: 'Leave them free',
};

/** Where a period stands, in one word or two: its own state, or its invoice's. */
export type RetainerPeriodLabel =
  Exclude<RetainerPeriodState, 'billed'> | 'draft' | 'sent' | 'overdue' | 'part_paid' | 'paid';

export const RETAINER_PERIOD_LABELS: Record<RetainerPeriodLabel, string> = {
  upcoming: 'Coming up',
  ready: 'Ready to bill',
  free: 'Free',
  paused: 'Paused',
  draft: 'Draft',
  sent: 'Sent',
  overdue: 'Overdue',
  part_paid: 'Part paid',
  paid: 'Paid',
};

/** "₹15,000 a month". */
export function retainerPriceText(
  r: Pick<RetainerRecord, 'currency' | 'terms'>,
  amountMinor: bigint,
): string {
  return `${formatMoney(amountMinor, r.currency)} ${RETAINER_PER[r.terms.every]}`;
}

/** The price now; before the retainer starts, the one it starts with. */
export function currentPrice(
  r: Pick<RetainerRecord, 'prices' | 'terms'>,
  today: string,
): RetainerPriceRow {
  return priceOn(r.prices, today > r.terms.startsOn ? today : r.terms.startsOn) ?? r.prices[0]!;
}

const live = (invoice: RetainerInvoice | null) =>
  invoice !== null && invoice.status !== 'cancelled';

/** The invoice that bills a period now. */
function invoiceOf(r: RetainerRecord, startsOn: string): RetainerInvoice | null {
  const invoice = r.billed.find((b) => b.startsOn === startsOn)?.invoice ?? null;
  return live(invoice) ? invoice : null;
}

/** The first day of the last period a live invoice bills; null when nothing is billed. */
export function billedTo(r: RetainerRecord): string | null {
  return r.billed.reduce<string | null>(
    (last, b) => (live(b.invoice) && (!last || b.startsOn > last) ? b.startsOn : last),
    null,
  );
}

function labelOf(
  state: RetainerPeriodState,
  invoice: RetainerInvoice | null,
  today: string,
): RetainerPeriodLabel {
  if (state !== 'billed' || !invoice) return state === 'billed' ? 'ready' : state;
  if (invoice.status === 'draft') return 'draft';
  if (invoice.status === 'paid') return 'paid';
  if (invoice.dueOn < today) return 'overdue';
  return invoice.status === 'partially_paid' ? 'part_paid' : 'sent';
}

export type RetainerPeriodRow = RetainerPeriod & {
  id: string;
  label: RetainerPeriodLabel;
  /** Before GST; 0 for a period that isn't billed. */
  amountMinor: bigint;
  invoice: RetainerInvoice | null;
};

/** What a period is billed for, before GST. */
export function periodAmount(r: RetainerRecord, p: RetainerPeriod): bigint {
  if (!periodIsBilled(r.terms, p)) return 0n;
  return retainerAmount(
    retainerInvoiceLines(r.terms, p, priceOn(r.prices, p.startsOn)?.lines ?? []),
  );
}

/** Every period so far and the next one to bill, newest first. */
export function periodRows(r: RetainerRecord, today: string): RetainerPeriodRow[] {
  const next = nextRetainerPeriod(r.terms, today);
  const through = next && next.startsOn > today ? next.startsOn : today;
  return retainerPeriods(r.terms, through)
    .map((p) => {
      const invoice = invoiceOf(r, p.startsOn);
      const state = retainerPeriodState(r.terms, p, { billed: invoice !== null, today });
      return {
        ...p,
        id: retainerPeriodId(r.id, p.startsOn),
        label: labelOf(state, invoice, today),
        amountMinor: periodAmount(r, p),
        invoice,
      };
    })
    .reverse();
}

export type RetainerRow = {
  id: string;
  name: string;
  client: string;
  clientId: string;
  status: RetainerStatus;
  price: string;
  /** For sorting: a month's share of the price, in the currency's minor units. */
  monthlyMinor: bigint;
  /** The next billing day, or null when nothing more is billed. */
  nextOn: string | null;
  /** Periods whose billing day has come and that have no invoice. */
  ready: number;
  example: boolean;
};

const MONTHS = { month: 1n, quarter: 3n, year: 12n };

export function retainerRow(r: RetainerRecord, today: string): RetainerRow {
  const { amountMinor } = currentPrice(r, today);
  return {
    id: r.id,
    name: r.name,
    client: r.clientName,
    clientId: r.clientId,
    status: retainerStatus(r.terms, today),
    price: retainerPriceText(r, amountMinor),
    monthlyMinor: amountMinor / MONTHS[r.terms.every],
    nextOn: nextRetainerPeriod(r.terms, today)?.billOn ?? null,
    ready: periodRows(r, today).filter((p) => p.label === 'ready').length,
    example: r.example ?? false,
  };
}

/** The days a new price can start: the first day of each period that isn't billed yet. */
export function priceDates(r: RetainerRecord, today: string): { value: string; label: string }[] {
  const last = billedTo(r);
  const from = today > r.terms.startsOn ? today : r.terms.startsOn;
  const through = billingDate(from, r.terms.billingDay, RETAINER_MONTHS[r.terms.every] * 12);
  return retainerPeriods(r.terms, through)
    .filter((p) => (!last || p.startsOn > last) && periodIsBilled(r.terms, p))
    .map((p) => ({ value: p.startsOn, label: formatDate(p.startsOn) }));
}

// ---------- Money coming in monthly ----------

export type MonthlyMoney = MonthlyRecurring & {
  /** Retainers counted: active today. */
  count: number;
  /** When each rate used is from. */
  rateOn: Record<string, string>;
};

const amounts = (list: Money[]) =>
  list.map((m) => formatMoney(m.amountMinor, m.currency)).join(' and ');

/** The dashboard's figure: active retainers a month, before GST, in rupees. */
export function monthlyMetric(m: MonthlyMoney) {
  const active = `${m.count} active ${m.count === 1 ? 'retainer' : 'retainers'}`;
  return {
    label: 'Coming in monthly',
    value: formatMoney(m.total.amountMinor, 'INR', { decimals: 0 }),
    note: m.separate.length ? `${active}, and ${amounts(m.separate)} more` : active,
  };
}

/** How other currencies are counted in the total, in words; null when there are none. */
export function monthlyNote(m: MonthlyMoney): string | null {
  const parts = m.converted.map(
    ({ money, rate }) =>
      `It includes ${formatMoney(money.amountMinor, money.currency)} at ₹${rate}, the rate on your invoice of ${formatDate(m.rateOn[money.currency]!)}.`,
  );
  if (m.separate.length)
    parts.push(
      `${amounts(m.separate)} a month isn’t in it: no invoice in that currency has an exchange rate yet.`,
    );
  return parts.length ? parts.join(' ') : null;
}

// ---------- The client's plan in the portal ----------

export type PortalPlan = {
  id: string;
  name: string;
  /** "₹15,000 a month". */
  price: string;
  /** The next billing day; null while paused, or when nothing more is billed. */
  nextOn: string | null;
  paused: boolean;
  /** "1 Mar 2027", when it hasn't started. */
  startsOn: string | null;
  endsOn: string | null;
  /** A later price the agency chose to show. */
  change: { price: string; fromOn: string } | null;
};

/** One plan as the client reads it: what it costs, the next billing day and any price to come. */
export function planOf(
  r: Pick<RetainerRecord, 'id' | 'name' | 'currency' | 'terms'> & {
    prices: { fromOn: string; amountMinor: bigint }[];
  },
  today: string,
): PortalPlan {
  const from = today > r.terms.startsOn ? today : r.terms.startsOn;
  const now = priceOn(r.prices, from) ?? r.prices[0]!;
  const later = r.prices.find((p) => p.fromOn > from);
  return {
    id: r.id,
    name: r.name,
    price: retainerPriceText(r, now.amountMinor),
    nextOn: r.terms.pausedOn ? null : (nextRetainerPeriod(r.terms, today)?.billOn ?? null),
    paused: r.terms.pausedOn !== null,
    startsOn: r.terms.startsOn > today ? formatDate(r.terms.startsOn) : null,
    endsOn: r.terms.endsOn,
    change: later ? { price: retainerPriceText(r, later.amountMinor), fromOn: later.fromOn } : null,
  };
}
