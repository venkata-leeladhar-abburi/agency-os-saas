'use server';

import { formatDate, parseRetainerPeriodId } from '@agency-os/core';
import { AccountError } from '@agency-os/db';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { clientOptions, exampleMode, planLimit, projects, projectStart } from '@/lib/data';
import { audit } from '@/lib/data/audit';
import { priceDates, retainerPriceText } from '@/lib/data/retainer-views';
import {
  billRetainerPeriod,
  changeRetainerPrice,
  createRetainer,
  deleteRetainer,
  endRetainer,
  getRetainer,
  pauseRetainer,
  removeRetainerPrice,
  resumeRetainer,
} from '@/lib/data/retainers';
import type { FormState } from '@/lib/form-state';
import { fields, type Errors } from '@/lib/forms';
import { callerIp } from '@/lib/origin';
import { checkPriceChange, checkRate, checkRetainer, checkRetainerEnd } from '@/lib/retainer-forms';

export type LinesFormState = FormState & { lineErrors?: Record<number, Errors> };

/** The words for an error the database raised; anything else is a real failure. */
function shown(error: unknown): string {
  if (error instanceof AccountError) return error.message;
  throw error;
}

const missing = () => ({ message: new AccountError('retainer_not_found').message });

/** Example mode only: the database writes its own audit entries. */
async function note(action: string, subject: string, detail = '') {
  if (exampleMode()) audit(action, subject, detail, await callerIp());
}

/** Runs a change and shows the page again, or says why it was refused. */
async function changed(slug: string, run: () => Promise<unknown>): Promise<FormState> {
  try {
    await run();
  } catch (error) {
    return { message: shown(error) };
  }
  revalidatePath(`/w/${slug}`, 'layout');
  return { done: Date.now() };
}

export async function createRetainerAction(
  slug: string,
  quoteId: string | null,
  _prev: LinesFormState,
  form: FormData,
): Promise<LinesFormState> {
  const f = fields(form);
  const start = quoteId ? await projectStart({ quoteId }, slug) : null;
  if (quoteId && !start) return { message: new AccountError('quote_not_found').message, values: f };
  const [clients, mine] = await Promise.all([clientOptions(slug), projects(slug)]);
  const checked = checkRetainer(f, {
    // From a quote: that client, in the quote's currency.
    clients: start
      ? clients
          .filter((c) => c.id === start.clientId)
          .map((c) => ({ ...c, currency: start.currency }))
      : clients,
    projects: mine,
  });
  if (!checked.ok) return { errors: checked.errors, lineErrors: checked.lineErrors, values: f };
  let id: string;
  try {
    id = await createRetainer(checked.value, slug);
  } catch (error) {
    return { message: shown(error), values: f };
  }
  await note(
    'retainer.created',
    checked.value.name,
    `From ${formatDate(checked.value.terms.startsOn)}`,
  );
  revalidatePath(`/w/${slug}`, 'layout');
  redirect(`/w/${slug}/retainers/${id}`);
}

export async function changePriceAction(
  slug: string,
  id: string,
  _prev: LinesFormState,
  form: FormData,
): Promise<LinesFormState> {
  const found = await getRetainer(id, slug);
  if (!found) return missing();
  const { retainer, today } = found;
  const f = fields(form);
  const checked = checkPriceChange(f, {
    currency: retainer.currency,
    dates: priceDates(retainer, today).map((d) => d.value),
  });
  if (!checked.ok) return { errors: checked.errors, lineErrors: checked.lineErrors, values: f };
  try {
    await changeRetainerPrice(id, checked.value, slug);
  } catch (error) {
    return { message: shown(error), values: f };
  }
  await note('retainer.price_changed', retainer.name, `From ${formatDate(checked.value.fromOn)}`);
  revalidatePath(`/w/${slug}`, 'layout');
  redirect(`/w/${slug}/retainers/${id}`);
}

export async function removePriceAction(
  slug: string,
  id: string,
  fromOn: string,
): Promise<FormState> {
  const found = await getRetainer(id, slug);
  if (!found) return missing();
  const gone = found.retainer.prices.find((p) => p.fromOn === fromOn);
  return changed(slug, async () => {
    await removeRetainerPrice(id, fromOn, slug);
    await note(
      'retainer.price_change_removed',
      found.retainer.name,
      gone
        ? `${retainerPriceText(found.retainer, gone.amountMinor)} from ${formatDate(fromOn)}`
        : '',
    );
  });
}

export async function pauseAction(slug: string, id: string): Promise<FormState> {
  const found = await getRetainer(id, slug);
  if (!found) return missing();
  return changed(slug, async () => {
    await pauseRetainer(id, slug);
    await note('retainer.paused', found.retainer.name, `From ${formatDate(found.today)}`);
  });
}

export async function resumeAction(slug: string, id: string): Promise<FormState> {
  const found = await getRetainer(id, slug);
  if (!found) return missing();
  return changed(slug, async () => {
    await resumeRetainer(id, slug);
    await note('retainer.resumed', found.retainer.name, `From ${formatDate(found.today)}`);
  });
}

export async function endAction(
  slug: string,
  id: string,
  _prev: FormState,
  form: FormData,
): Promise<FormState> {
  const found = await getRetainer(id, slug);
  if (!found) return missing();
  const f = fields(form);
  const checked = checkRetainerEnd(f, found.retainer.terms.startsOn);
  if (!checked.ok) return { errors: checked.errors, values: f };
  const { endsOn } = checked.value;
  const state = await changed(slug, async () => {
    await endRetainer(id, endsOn, slug);
    await note('retainer.ended', found.retainer.name, `On ${formatDate(endsOn)}`);
  });
  return { ...state, values: f };
}

export async function keepRunningAction(slug: string, id: string): Promise<FormState> {
  const found = await getRetainer(id, slug);
  if (!found) return missing();
  return changed(slug, async () => {
    await endRetainer(id, null, slug);
    await note('retainer.end_removed', found.retainer.name);
  });
}

export async function deleteAction(slug: string, id: string): Promise<FormState> {
  const found = await getRetainer(id, slug);
  if (!found) return missing();
  try {
    await deleteRetainer(id, slug);
  } catch (error) {
    return { message: shown(error) };
  }
  await note('retainer.deleted', found.retainer.name);
  revalidatePath(`/w/${slug}`, 'layout');
  redirect(`/w/${slug}/retainers`);
}

/** A draft invoice for one period, then opens it to check and issue. */
export async function billPeriodAction(
  slug: string,
  periodId: string,
  _prev: FormState,
  form: FormData,
): Promise<FormState> {
  const key = parseRetainerPeriodId(periodId);
  const found = key && (await getRetainer(key.retainerId, slug));
  if (!found) return missing();
  const f = fields(form);
  const checked = checkRate(f, found.retainer.currency);
  if (!checked.ok) return { errors: checked.errors, values: f };
  const limit = await planLimit(slug, 'invoices_per_month');
  if (limit) return { limit, values: f };
  let invoiceId: string;
  try {
    invoiceId = await billRetainerPeriod(periodId, checked.value.exchangeRate, slug);
  } catch (error) {
    return { message: shown(error), values: f };
  }
  await note('invoice.drafted', found.retainer.name, `The period from ${formatDate(key.startsOn)}`);
  revalidatePath(`/w/${slug}`, 'layout');
  redirect(`/w/${slug}/invoices/${invoiceId}`);
}
