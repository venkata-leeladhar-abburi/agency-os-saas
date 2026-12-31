import { formatDate } from './dates';
import { calculateInvoice, type InvoiceTotals, type TaxTreatment } from './tax';

/**
 * Payment schedules (M17, D-079): a quote is paid in parts, each a percent of the whole. Each
 * part becomes its own invoice, and together they equal the quote to the paisa.
 */
export type ScheduleDue =
  | { kind: 'signing' }
  /** When the phase with this name is approved. */
  | { kind: 'phase'; phase: string }
  /** On a calendar date, YYYY-MM-DD. */
  | { kind: 'date'; on: string };

export type SchedulePart = {
  label: string;
  /** Basis points of the quote: 5000 = 50%. */
  percentBp: number;
  due: ScheduleDue;
};

/** Plain JSON, stored as it is on the quote. */
export type PaymentSchedule = SchedulePart[];

export const MAX_SCHEDULE_PARTS = 6;
const WHOLE_BP = 10_000;

/** Half to start, half when Build is approved (open question 27). */
export const DEFAULT_SCHEDULE: PaymentSchedule = [
  { label: 'Advance', percentBp: 5000, due: { kind: 'signing' } },
  { label: 'Before launch', percentBp: 5000, due: { kind: 'phase', phase: 'Build' } },
];

/** 5000 as "50%", 3333 as "33.33%". */
export function formatPercentBp(bp: number): string {
  return `${String(bp / 100)}%`;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function isRealDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const day = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().startsWith(value);
}

export type ScheduleErrors = {
  /** About the schedule as a whole. */
  schedule?: string;
  /** By part, then field: label, percent, phase or date. */
  parts: Record<number, Partial<Record<'label' | 'percent' | 'phase' | 'date', string>>>;
};

/** Checks a schedule; null when it can be used. */
export function checkSchedule(schedule: readonly SchedulePart[]): ScheduleErrors | null {
  const parts: ScheduleErrors['parts'] = {};
  let whole: string | undefined;
  schedule.forEach((part, i) => {
    const e: ScheduleErrors['parts'][number] = {};
    if (!part.label.trim()) e.label = 'Name this part, like Advance.';
    else if (part.label.trim().length > 60) e.label = 'Keep the name under 60 characters.';
    if (!Number.isInteger(part.percentBp) || part.percentBp <= 0 || part.percentBp > WHOLE_BP)
      e.percent = 'Use a percent above 0, up to 100.';
    if (part.due.kind === 'phase' && !part.due.phase.trim()) e.phase = 'Pick a phase.';
    if (part.due.kind === 'date' && !isRealDate(part.due.on)) e.date = 'Pick a date.';
    if (Object.keys(e).length) parts[i] = e;
  });
  if (schedule.length === 0) whole = 'Add at least one part.';
  else if (schedule.length > MAX_SCHEDULE_PARTS) whole = `Use up to ${MAX_SCHEDULE_PARTS} parts.`;
  else if (!Object.values(parts).some((e) => e.percent)) {
    const sum = schedule.reduce((s, p) => s + p.percentBp, 0);
    if (sum !== WHOLE_BP)
      whole = `The parts add up to ${formatPercentBp(sum)}. They need to make 100%.`;
  }
  return whole || Object.keys(parts).length ? { schedule: whole, parts } : null;
}

/** Reads a stored schedule; null for quotes made before schedules, or anything malformed. */
export function readSchedule(value: unknown): PaymentSchedule | null {
  if (!Array.isArray(value)) return null;
  const parts: PaymentSchedule = [];
  for (const raw of value as unknown[]) {
    if (typeof raw !== 'object' || raw === null) return null;
    const { label, percentBp, due } = raw as Record<string, unknown>;
    if (typeof label !== 'string' || typeof percentBp !== 'number') return null;
    if (typeof due !== 'object' || due === null) return null;
    const { kind, phase, on } = due as Record<string, unknown>;
    if (kind === 'signing') parts.push({ label, percentBp, due: { kind } });
    else if (kind === 'phase' && typeof phase === 'string')
      parts.push({ label, percentBp, due: { kind, phase } });
    else if (kind === 'date' && typeof on === 'string')
      parts.push({ label, percentBp, due: { kind, on } });
    else return null;
  }
  return checkSchedule(parts) ? null : parts;
}

/** "On signing", "When Build is approved", "On 25 Oct 2026". */
export function describeDue(due: ScheduleDue): string {
  if (due.kind === 'signing') return 'On signing';
  if (due.kind === 'phase') return `When ${due.phase} is approved`;
  return `On ${formatDate(due.on)}`;
}

/** The payment terms in words: "50% on signing, 50% when Build is approved. Invoices are due…" */
export function scheduleTerms(schedule: readonly SchedulePart[], dueInDays = 7): string {
  const parts = schedule.map((p) => {
    const due = describeDue(p.due);
    return `${formatPercentBp(p.percentBp)} ${due.charAt(0).toLowerCase()}${due.slice(1)}`;
  });
  return `${parts.join(', ')}. Invoices are due within ${dueInDays} days.`;
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

/**
 * The smallest amount whose GST is a whole number of minor units however it is charged: in one
 * piece (IGST) or two halves (CGST and SGST). ₹1 at 18%.
 */
export function taxStep(taxRateBp: number): bigint {
  const half = Math.floor(taxRateBp / 2);
  const a = WHOLE_BP / gcd(WHOLE_BP, half);
  const b = WHOLE_BP / gcd(WHOLE_BP, taxRateBp - half);
  return BigInt((a * b) / gcd(a, b));
}

/**
 * Splits an amount by percent into whole steps; the last part takes what is left. Every part but
 * the last then has exact GST, so the only rounding is the one the whole amount had.
 */
export function splitAmount(amount: bigint, percentsBp: readonly number[], step = 1n): bigint[] {
  const parts: bigint[] = [];
  let before = 0n;
  let percent = 0n;
  percentsBp.forEach((bp, i) => {
    percent += BigInt(bp);
    const size = BigInt(WHOLE_BP) * step;
    const nearest = ((amount * percent * 2n + size) / (size * 2n)) * step;
    const most = (amount / step) * step;
    const upTo = i === percentsBp.length - 1 ? amount : nearest < most ? nearest : most;
    parts.push(upTo - before);
    before = upTo;
  });
  return parts;
}

/** One line of a part's invoice: quantity 1 at this value before GST. */
export type BillingLine = {
  description: string;
  sac: string | null;
  amountMinor: bigint;
  taxRateBp: number;
};

export type BillingPart = SchedulePart & {
  lines: BillingLine[];
  subtotalMinor: bigint;
  taxMinor: bigint;
  totalMinor: bigint;
};

/** What each part of a quote comes to. The parts always add up to the quote, to the paisa. */
export function splitQuote(
  quote: Pick<InvoiceTotals, 'lines' | 'treatment' | 'currency' | 'roundOff'>,
  schedule: readonly SchedulePart[],
): BillingPart[] {
  if (checkSchedule(schedule)) throw new RangeError('The payment schedule is not valid');
  // A rounded total can't be shared between invoices; no screen rounds quotes.
  if (quote.roundOff.amountMinor !== 0n)
    throw new RangeError('A quote with a rounded total can’t be split');
  const percents = schedule.map((p) => p.percentBp);
  const shares = quote.lines.map((l) =>
    splitAmount(l.taxableMinor, percents, taxStep(l.taxRateBp)),
  );
  return schedule.map((part, n) => {
    const lines: BillingLine[] = quote.lines.flatMap((l, i) =>
      shares[i]![n]! > 0n
        ? [
            {
              description: l.description,
              sac: l.sac ?? null,
              amountMinor: shares[i]![n]!,
              taxRateBp: l.taxRateBp,
            },
          ]
        : [],
    );
    const { subtotal, total } = calculateInvoice({
      currency: quote.currency,
      ...supplyFor(quote.treatment),
      lines: billingInvoiceLines(lines),
    });
    return {
      ...part,
      lines,
      subtotalMinor: subtotal.amountMinor,
      taxMinor: total.amountMinor - subtotal.amountMinor,
      totalMinor: total.amountMinor,
    };
  });
}

/** Any supplier and place that give this treatment, so a part is taxed as its quote was. */
function supplyFor(treatment: TaxTreatment) {
  const india = (stateCode: string) => ({ kind: 'india' as const, stateCode });
  if (treatment === 'none') return { placeOfSupply: india('36') };
  if (treatment === 'export_lut')
    return {
      supplierStateCode: '36',
      placeOfSupply: { kind: 'export' as const, country: 'US' },
      hasValidLut: true,
    };
  return { supplierStateCode: '36', placeOfSupply: india(treatment === 'intra' ? '36' : '29') };
}

/** A part's lines as invoice lines. With a part, each says which: "Website (Advance, 50%)". */
export function billingInvoiceLines(
  lines: readonly BillingLine[],
  part?: Pick<SchedulePart, 'label' | 'percentBp'>,
) {
  return lines.map((l) => ({
    description: part
      ? `${l.description} (${part.label}, ${formatPercentBp(part.percentBp)})`
      : l.description,
    sac: l.sac ?? undefined,
    quantity: '1',
    rateMinor: l.amountMinor,
    taxRateBp: l.taxRateBp,
  }));
}

/** Parts too small to bill (every line rounds to nothing), by position. */
export function emptyParts(parts: readonly BillingPart[]): number[] {
  return parts.flatMap((p, i) => (p.totalMinor === 0n ? [i] : []));
}

/** Billing lines as stored in the database (jsonb can't hold a bigint). */
export type StoredBillingLine = Omit<BillingLine, 'amountMinor'> & { amountMinor: string };

export function storeBillingLines(lines: readonly BillingLine[]): StoredBillingLine[] {
  return lines.map((l) => ({ ...l, amountMinor: l.amountMinor.toString() }));
}

export function readBillingLines(lines: readonly StoredBillingLine[]): BillingLine[] {
  return lines.map((l) => ({ ...l, amountMinor: BigInt(l.amountMinor) }));
}

export type BillingState = 'later' | 'ready' | 'draft' | 'sent' | 'paid';

export type BillingFacts = {
  due: ScheduleDue;
  /** The phase it waits for; null when the project has no phase of that name. */
  phase: { status: string; gateStatus: string | null } | null;
  /** The live invoice's status; null when there is none (a cancelled one doesn't count). */
  invoiceStatus: string | null;
  /** The workspace's date, YYYY-MM-DD. */
  today: string;
};

/**
 * Where a part of the billing plan stands. A project only exists once the work is agreed, so
 * "on signing" is ready at once. So is a part whose phase the project doesn't have or skipped.
 */
export function billingState({ due, phase, invoiceStatus, today }: BillingFacts): BillingState {
  if (invoiceStatus === 'paid') return 'paid';
  if (invoiceStatus === 'draft') return 'draft';
  if (invoiceStatus && invoiceStatus !== 'cancelled') return 'sent';
  if (due.kind === 'signing') return 'ready';
  if (due.kind === 'date') return due.on <= today ? 'ready' : 'later';
  if (!phase || phase.status === 'skipped') return 'ready';
  return phase.gateStatus
    ? phase.gateStatus === 'approved'
      ? 'ready'
      : 'later'
    : phase.status === 'done'
      ? 'ready'
      : 'later';
}

/** The part to act on next: the first that is ready, else the first draft to send. */
export function nextToBill<T extends { state: BillingState }>(parts: readonly T[]): T | null {
  return parts.find((p) => p.state === 'ready') ?? parts.find((p) => p.state === 'draft') ?? null;
}
