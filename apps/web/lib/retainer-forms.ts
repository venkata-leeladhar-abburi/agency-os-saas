// Form checks for retainers. Pure, like lib/forms.ts: clean values, or one message per field
// that says how to fix it.
import {
  RETAINER_MONTHS,
  type InvoiceLineInput,
  type RetainerEvery,
  type RetainerFirst,
  type RetainerLine,
  type RetainerTiming,
} from '@agency-os/core';
import type { PriceChange } from './data/retainers';
import type { RetainerInput } from './data/retainer-types';
import { checkLines, type Checked, type Errors, type Fields, type LineFields } from './forms';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const text = (f: Fields, key: string) => (f[key] ?? '').trim();
const NAME_MAX = 80;

/** Invoice lines as a retainer keeps them: the quantity as typed, without a discount. */
export const retainerLines = (lines: InvoiceLineInput[]): RetainerLine[] =>
  lines.map((l) => ({
    description: l.description,
    sac: l.sac,
    quantity: String(l.quantity),
    rateMinor: l.rateMinor,
    taxRateBp: l.taxRateBp,
  }));

/** The lines in the form's hidden field. */
function linesOf(f: Fields, currency: string, errors: Errors) {
  let raw: LineFields[] = [];
  try {
    raw = JSON.parse(f.lines ?? '[]') as LineFields[];
  } catch {
    raw = [];
  }
  if (raw.length === 0) errors.lines = 'Add at least one line.';
  const { lines, errors: lineErrors } = checkLines(raw, currency);
  if (Object.keys(lineErrors).length) errors.lines = 'Fix the lines marked below.';
  return { lines: retainerLines(lines), lineErrors };
}

export const isBillingDay = (value: string) =>
  /^\d{1,2}$/.test(value) && Number(value) >= 1 && Number(value) <= 31;

export function checkRetainer(
  f: Fields,
  options: {
    clients: { id: string; currency: string }[];
    projects: { id: string; clientId: string }[];
  },
): Checked<RetainerInput> & { lineErrors?: Record<number, Errors> } {
  const errors: Errors = {};
  const client = options.clients.find((c) => c.id === text(f, 'clientId'));
  if (!client) errors.clientId = 'Pick a client.';
  const name = text(f, 'name');
  if (!name) errors.name = 'Give the retainer a name, like Website care.';
  else if (name.length > NAME_MAX) errors.name = `Keep the name under ${NAME_MAX} characters.`;
  const projectId = text(f, 'projectId') || null;
  if (projectId && !options.projects.some((p) => p.id === projectId && p.clientId === client?.id))
    errors.projectId = 'Pick one of this client’s projects.';

  const every = text(f, 'every') as RetainerEvery;
  if (!Object.hasOwn(RETAINER_MONTHS, every)) errors.every = 'Pick how often it’s billed.';
  const day = text(f, 'billingDay');
  if (!isBillingDay(day)) errors.billingDay = 'Enter a day from 1 to 31.';
  const timing = text(f, 'timing') as RetainerTiming;
  if (timing !== 'advance' && timing !== 'after') errors.timing = 'Pick when it’s billed.';
  const first = (text(f, 'first') || 'days') as RetainerFirst;
  if (!['full', 'days', 'free'].includes(first))
    errors.first = 'Pick how the first days are charged.';

  const startsOn = text(f, 'startsOn');
  if (!ISO_DATE.test(startsOn)) errors.startsOn = 'Pick a start date.';
  const endsOn = text(f, 'endsOn') || null;
  if (endsOn && !ISO_DATE.test(endsOn)) errors.endsOn = 'Pick a date, or leave it empty.';
  else if (endsOn && endsOn < startsOn) errors.endsOn = 'Pick a date on or after the start.';

  const currency = client?.currency ?? 'INR';
  const { lines, lineErrors } = linesOf(f, currency, errors);
  if (Object.keys(errors).length) return { ok: false, errors, lineErrors };
  return {
    ok: true,
    value: {
      clientId: client!.id,
      projectId,
      name,
      currency,
      terms: { startsOn, endsOn, billingDay: Number(day), every, timing, first },
      lines,
    },
  };
}

export function checkPriceChange(
  f: Fields,
  options: { currency: string; dates: string[] },
): Checked<PriceChange> & { lineErrors?: Record<number, Errors> } {
  const errors: Errors = {};
  const fromOn = text(f, 'fromOn');
  if (!options.dates.includes(fromOn)) errors.fromOn = 'Pick the first day the new price applies.';
  const { lines, lineErrors } = linesOf(f, options.currency, errors);
  if (Object.keys(errors).length) return { ok: false, errors, lineErrors };
  return { ok: true, value: { fromOn, lines, tellClient: f.tellClient === 'on' } };
}

export function checkRetainerEnd(f: Fields, startsOn: string): Checked<{ endsOn: string }> {
  const endsOn = text(f, 'endsOn');
  if (!ISO_DATE.test(endsOn)) return { ok: false, errors: { endsOn: 'Pick the last day.' } };
  if (endsOn < startsOn)
    return { ok: false, errors: { endsOn: 'Pick a day on or after the start.' } };
  return { ok: true, value: { endsOn } };
}

/** The rate for a retainer billed in another currency, on the day its invoice is made. */
export function checkRate(f: Fields, currency: string): Checked<{ exchangeRate: string | null }> {
  if (currency === 'INR') return { ok: true, value: { exchangeRate: null } };
  const exchangeRate = text(f, 'exchangeRate');
  if (!/^\d+(\.\d{1,8})?$/.test(exchangeRate) || Number(exchangeRate) <= 0)
    return {
      ok: false,
      errors: { exchangeRate: `Enter how many rupees one ${currency} is today, like 84.20.` },
    };
  return { ok: true, value: { exchangeRate } };
}
