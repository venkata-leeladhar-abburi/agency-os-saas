'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { AccountError } from '@agency-os/db';
import {
  billingPart,
  cancelInvoice,
  clientOptions,
  createInvoice,
  createInvoiceFromPart,
  getInvoice,
  planLimit,
  projectStart,
  issueInvoice,
  recordPayment,
  newPayLink,
  setInvoiceReminders,
  exampleMode,
} from '@/lib/data';
import { formatMoney } from '@agency-os/core';
import { audit } from '@/lib/data/audit';
import { callerIp } from '@/lib/origin';
import { istDate } from '@/lib/data/views';
import {
  checkInvoice,
  checkInvoiceDates,
  checkPayment,
  fields,
  type Errors,
  type Fields,
} from '@/lib/forms';
import { track } from '@/lib/telemetry/analytics';
import type { FormState } from '@/lib/form-state';

/** Example mode only: the database writes its own audit entries. */
async function auditIssued(slug: string, id: string) {
  if (!exampleMode()) return;
  const found = await getInvoice(id, slug);
  if (found?.invoice.number)
    audit(
      'invoice.issued',
      found.invoice.number,
      `${found.client.name} · ${formatMoney(found.totals.total.amountMinor, found.invoice.currency)}`,
      await callerIp(),
    );
}

/** The words for an error the database raised; anything else is a real failure. */
function shown(error: unknown): string {
  if (error instanceof AccountError) return error.message;
  throw error;
}

export type InvoiceFormState = FormState & { lineErrors?: Record<number, Errors> };

/** What a new invoice bills: a part of a project's billing plan, or a quote without a project. */
export type InvoiceFrom = { part: string } | { quote: string };

type Ready = { save: () => Promise<string>; issue: boolean } | { state: InvoiceFormState };

/** A part's invoice: only its due date, exchange rate and reminders come from the form. */
async function partInvoice(slug: string, part: string, f: Fields): Promise<Ready> {
  const found = await billingPart(part, slug);
  if (!found) return { state: { message: new AccountError('billing_item_not_found').message } };
  const checked = checkInvoiceDates(f, found.part.currency);
  if (!checked.ok) return { state: { errors: checked.errors } };
  return {
    save: () => createInvoiceFromPart(part, checked.value, slug),
    issue: checked.value.issue,
  };
}

async function formInvoice(slug: string, quoteId: string | undefined, f: Fields): Promise<Ready> {
  const start = quoteId ? await projectStart({ quoteId }, slug) : null;
  if (quoteId && !start) return { state: { message: new AccountError('quote_not_found').message } };
  // A quote is billed in its own currency, whatever the client is usually billed in.
  const clients = (await clientOptions(slug)).map((c) =>
    start && c.id === start.clientId ? { ...c, currency: start.currency } : c,
  );
  const checked = checkInvoice(f, clients);
  if (!checked.ok) return { state: { errors: checked.errors, lineErrors: checked.lineErrors } };
  return {
    save: () => createInvoice({ ...checked.value, quoteId }, slug),
    issue: checked.value.issue,
  };
}

export async function createInvoiceAction(
  slug: string,
  from: InvoiceFrom | null,
  _prev: InvoiceFormState,
  form: FormData,
): Promise<InvoiceFormState> {
  const f = fields(form);
  const ready =
    from && 'part' in from
      ? await partInvoice(slug, from.part, f)
      : await formInvoice(slug, from?.quote, f);
  if ('state' in ready) return { ...ready.state, values: f };
  const limit = await planLimit(slug, 'invoices_per_month');
  if (limit) return { limit, values: f };
  let id: string;
  try {
    id = await ready.save();
  } catch (error) {
    return { message: shown(error), values: f };
  }
  if (ready.issue) {
    await auditIssued(slug, id);
    await track('invoice_sent', {});
  }
  revalidatePath(`/w/${slug}`, 'layout');
  redirect(`/w/${slug}/invoices/${id}`);
}

export async function issueInvoiceAction(slug: string, id: string) {
  await issueInvoice(id, slug);
  await auditIssued(slug, id);
  await track('invoice_sent', {});
  revalidatePath(`/w/${slug}`, 'layout');
}

/** Deletes a draft or cancels an issued invoice, after the dialog has confirmed it. */
export async function cancelInvoiceAction(slug: string, id: string): Promise<FormState> {
  const found = await getInvoice(id, slug);
  if (!found) return { message: new AccountError('invoice_not_found').message };
  let done: 'deleted' | 'cancelled';
  try {
    done = await cancelInvoice(id, slug);
  } catch (error) {
    return { message: shown(error) };
  }
  if (done === 'cancelled' && exampleMode())
    audit('invoice.cancelled', found.invoice.number!, found.client.name, await callerIp());
  revalidatePath(`/w/${slug}`, 'layout');
  if (done === 'cancelled') return { done: Date.now() };
  redirect(found.project ? `/w/${slug}/projects/${found.project.id}` : `/w/${slug}/invoices`);
}

export async function recordPaymentAction(
  slug: string,
  id: string,
  _prev: FormState,
  form: FormData,
): Promise<FormState> {
  const found = await getInvoice(id, slug);
  if (!found || !found.invoice.number)
    return { message: 'Issue the invoice before recording a payment.' };
  const f = fields(form);
  const checked = checkPayment(
    f,
    {
      currency: found.invoice.currency,
      totalMinor: found.totals.total.amountMinor,
      paidMinor: found.state.paidMinor,
    },
    istDate(new Date()),
  );
  if (!checked.ok) return { errors: checked.errors, values: f };
  try {
    await recordPayment(id, checked.value, slug);
  } catch (error) {
    return { message: shown(error), values: f };
  }
  await track('payment_received', {
    currency: found.invoice.currency,
    partial: checked.value.amountMinor < found.totals.total.amountMinor - found.state.paidMinor,
  });
  if (exampleMode())
    audit(
      'payment.recorded',
      found.invoice.number,
      `${formatMoney(checked.value.amountMinor, found.invoice.currency)} · ${checked.value.method.replace('_', ' ')}`,
      await callerIp(),
    );
  revalidatePath(`/w/${slug}`, 'layout');
  redirect(`/w/${slug}/invoices/${id}`);
}

export async function setRemindersAction(slug: string, id: string, on: boolean) {
  await setInvoiceReminders(id, on, slug);
  revalidatePath(`/w/${slug}/invoices/${id}`);
}

export async function newPayLinkAction(slug: string, id: string) {
  const number = await newPayLink(id, slug);
  if (number)
    audit('invoice.link_replaced', number, 'The old link stopped working', await callerIp());
  revalidatePath(`/w/${slug}/invoices/${id}`);
}
