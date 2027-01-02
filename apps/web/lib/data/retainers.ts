// Server only. Retainers (M19): work billed every month, quarter or year, in both modes. The
// billing days, periods and amounts come from packages/core; the database keeps the rules the
// example store repeats here.
import {
  addDays,
  can,
  formatPeriod,
  monthlyRecurring,
  parseRetainerPeriodId,
  periodIsBilled,
  priceOn,
  retainerAmount,
  retainerInvoiceLines,
  retainerPeriods,
  retainerStatus,
  scopeOf,
  startsPaused,
  type MonthlyRecurring,
  type RetainerLine,
} from '@agency-os/core';
import { AccountError } from '@agency-os/db';
import { addExampleInvoice } from './billing';
import { ctxFor } from './ctx';
import * as db from './db/retainers';
import {
  billedTo,
  currentPrice,
  planOf,
  type PortalPlan,
  type RetainerRow,
  retainerRow,
} from './retainer-views';
import type { Retainer, RetainerInput, RetainerInvoice, RetainerRecord } from './retainer-types';
import { newId, store } from './shared';
import { invoiceState, invoiceTotals, istDate } from './views';

export type PriceChange = { fromOn: string; lines: RetainerLine[]; tellClient: boolean };

const TODAY = () => istDate(new Date());

// ---------- Example store ----------

function invoiceView(id: string): RetainerInvoice | null {
  const s = store();
  const invoice = s.invoices.find((i) => i.id === id);
  const client = invoice && s.clients.find((c) => c.id === invoice.clientId);
  if (!invoice || !client) return null;
  const { total } = invoiceTotals(invoice, client, s.settings);
  const { status } = invoiceState(invoice, total.amountMinor);
  return {
    id,
    number: invoice.number,
    status: invoice.cancelled
      ? 'cancelled'
      : status === 'draft' || status === 'paid'
        ? status
        : invoice.payments.length
          ? 'partially_paid'
          : 'issued',
    dueOn: invoice.dueOn,
  };
}

function exampleRecord(r: Retainer): RetainerRecord {
  const s = store();
  return {
    ...r,
    clientName: s.clients.find((c) => c.id === r.clientId)?.name ?? 'Client',
    projectName: s.projects.find((p) => p.id === r.projectId)?.name ?? null,
    billed: r.billed.map((b) => ({
      startsOn: b.startsOn,
      endsOn: b.endsOn,
      invoice: invoiceView(b.invoiceId),
    })),
  };
}

/** Example mode: every retainer, for the lists that read the whole store. */
export const exampleRetainerRecords = (): RetainerRecord[] => store().retainers.map(exampleRecord);

function found(id: string): Retainer {
  const r = store().retainers.find((x) => x.id === id);
  if (!r) throw new AccountError('retainer_not_found');
  return r;
}

/** One that can still change; an ended retainer is history. */
function changing(id: string): Retainer {
  const r = found(id);
  if (retainerStatus(r.terms, TODAY()) === 'ended') throw new AccountError('retainer_ended');
  return r;
}

function priceOf(lines: RetainerLine[]) {
  const amountMinor = retainerAmount(lines);
  if (amountMinor <= 0n) throw new AccountError('retainer_lines_required');
  return { lines, amountMinor };
}

// ---------- Reading ----------

/** What the person may do with retainers: the same as with invoices. */
export async function retainerRights(slug?: string): Promise<{ read: boolean; write: boolean }> {
  const ctx = await ctxFor(slug);
  return {
    read: !ctx || Boolean(scopeOf(ctx.role, 'invoices.read')),
    write: !ctx || can(ctx.role, 'invoices.write'),
  };
}

/** Every retainer the person can see, newest first; or one client's. */
export async function retainerRecords(
  slug?: string,
  filter: { clientId?: string } = {},
): Promise<RetainerRecord[]> {
  const ctx = await ctxFor(slug);
  if (ctx) return db.retainersFor(ctx, filter);
  return exampleRetainerRecords().filter((r) => !filter.clientId || r.clientId === filter.clientId);
}

async function todayOn(slug?: string): Promise<string> {
  const ctx = await ctxFor(slug);
  return ctx ? db.todayFor(ctx) : TODAY();
}

export async function retainerRows(
  slug?: string,
  filter: { clientId?: string } = {},
): Promise<RetainerRow[]> {
  const [list, today] = await Promise.all([retainerRecords(slug, filter), todayOn(slug)]);
  return list.map((r) => retainerRow(r, today));
}

/** A retainer and the workspace's date, which its periods are worked out from. */
export async function getRetainer(
  id: string,
  slug?: string,
): Promise<{ retainer: RetainerRecord; today: string } | null> {
  const ctx = await ctxFor(slug);
  const retainer = ctx
    ? await db.retainerFor(ctx, id)
    : (exampleRetainerRecords().find((r) => r.id === id) ?? null);
  return retainer && { retainer, today: await todayOn(slug) };
}

/** The retainer and period an invoice bills; null for other invoices. */
export async function retainerOfInvoice(
  invoiceId: string,
  slug?: string,
): Promise<{ id: string; name: string; period: string } | null> {
  const ctx = await ctxFor(slug);
  if (ctx) return db.retainerOfInvoiceFor(ctx, invoiceId);
  for (const r of store().retainers) {
    const b = r.billed.find((x) => x.invoiceId === invoiceId);
    if (b) return { id: r.id, name: r.name, period: formatPeriod(b) };
  }
  return null;
}

/** The rate each foreign currency was last invoiced at. */
function exampleRates(): Record<string, { rate: string; on: string }> {
  const rates: Record<string, { rate: string; on: string }> = {};
  for (const i of store().invoices) {
    if (!i.exchangeRate || !i.issuedOn || i.cancelled) continue;
    const best = rates[i.currency];
    if (!best || i.issuedOn > best.on) rates[i.currency] = { rate: i.exchangeRate, on: i.issuedOn };
  }
  return rates;
}

export type MonthlyMoney = MonthlyRecurring & {
  /** Retainers counted: active today. */
  count: number;
  /** When each rate used is from. */
  rateOn: Record<string, string>;
};

/** What active retainers bring in each month before GST; null when the person may not see it. */
export async function monthlyMoney(slug?: string): Promise<MonthlyMoney | null> {
  const ctx = await ctxFor(slug);
  if (ctx && (!can(ctx.role, 'dashboard.money') || scopeOf(ctx.role, 'invoices.read') !== 'all'))
    return null;
  const [list, rates, today] = await Promise.all([
    retainerRecords(slug),
    ctx ? db.ratesFor(ctx) : exampleRates(),
    todayOn(slug),
  ]);
  const active = list.filter((r) => retainerStatus(r.terms, today) === 'active');
  return {
    ...monthlyRecurring(
      active.map((r) => ({
        currency: r.currency,
        every: r.terms.every,
        amountMinor: currentPrice(r, today).amountMinor,
      })),
      { rates: Object.fromEntries(Object.entries(rates).map(([code, x]) => [code, x.rate])) },
    ),
    count: active.length,
    rateOn: Object.fromEntries(Object.entries(rates).map(([code, x]) => [code, x.on])),
  };
}

// ---------- Changing ----------

export async function createRetainer(input: RetainerInput, slug?: string): Promise<string> {
  const ctx = await ctxFor(slug);
  if (ctx) return db.createRetainerFor(ctx, input);
  const s = store();
  if (!s.clients.some((c) => c.id === input.clientId)) throw new AccountError('client_not_found');
  if (
    input.projectId &&
    !s.projects.some((p) => p.id === input.projectId && p.clientId === input.clientId)
  )
    throw new AccountError('project_mismatch');
  const id = newId('ret');
  s.retainers.unshift({
    id,
    clientId: input.clientId,
    projectId: input.projectId,
    name: input.name,
    currency: input.currency,
    terms: { ...input.terms, pausedOn: null, pauses: [] },
    prices: [{ fromOn: input.terms.startsOn, ...priceOf(input.lines), tellClient: false }],
    billed: [],
    createdAt: new Date().toISOString(),
  });
  return id;
}

/** A price from a date on, for periods that start then or later. */
export async function changeRetainerPrice(id: string, change: PriceChange, slug?: string) {
  const ctx = await ctxFor(slug);
  if (ctx) return db.changePriceFor(ctx, id, change);
  const r = changing(id);
  const last = billedTo(exampleRecord(r));
  if (change.fromOn < r.terms.startsOn || (r.terms.endsOn && change.fromOn > r.terms.endsOn))
    throw new AccountError('retainer_price_date');
  if (last && change.fromOn <= last) throw new AccountError('retainer_price_billed');
  const price = { fromOn: change.fromOn, ...priceOf(change.lines), tellClient: change.tellClient };
  r.prices = [...r.prices.filter((p) => p.fromOn !== change.fromOn), price].sort((a, b) =>
    a.fromOn < b.fromOn ? -1 : 1,
  );
}

/** Takes back a price change that nothing was billed with. */
export async function removeRetainerPrice(id: string, fromOn: string, slug?: string) {
  const ctx = await ctxFor(slug);
  if (ctx) return db.removePriceFor(ctx, id, fromOn);
  const r = changing(id);
  const last = billedTo(exampleRecord(r));
  if (fromOn === r.terms.startsOn || !r.prices.some((p) => p.fromOn === fromOn))
    throw new AccountError('retainer_price_date');
  if (last && fromOn <= last) throw new AccountError('retainer_price_billed');
  r.prices = r.prices.filter((p) => p.fromOn !== fromOn);
}

export async function pauseRetainer(id: string, slug?: string) {
  const ctx = await ctxFor(slug);
  if (ctx) return db.pauseFor(ctx, id);
  const r = changing(id);
  if (r.terms.pausedOn) throw new AccountError('retainer_paused');
  r.terms = { ...r.terms, pausedOn: TODAY() };
}

export async function resumeRetainer(id: string, slug?: string) {
  const ctx = await ctxFor(slug);
  if (ctx) return db.resumeFor(ctx, id);
  const r = changing(id);
  if (!r.terms.pausedOn) throw new AccountError('retainer_not_paused');
  const pauses = [...r.terms.pauses, { from: r.terms.pausedOn, to: TODAY() }];
  r.terms = { ...r.terms, pausedOn: null, pauses };
}

/** Sets the last day it covers, or takes the end date away while it hasn't passed. */
export async function endRetainer(id: string, endsOn: string | null, slug?: string) {
  const ctx = await ctxFor(slug);
  if (ctx) return db.endFor(ctx, id, endsOn);
  const r = changing(id);
  const last = billedTo(exampleRecord(r));
  if (endsOn && endsOn < r.terms.startsOn) throw new AccountError('retainer_end_early');
  if (endsOn && last && endsOn < last) throw new AccountError('retainer_end_billed');
  r.terms = { ...r.terms, endsOn };
}

/** Deletes a retainer nothing was invoiced for. */
export async function deleteRetainer(id: string, slug?: string) {
  const ctx = await ctxFor(slug);
  if (ctx) return db.deleteFor(ctx, id);
  const s = store();
  const r = found(id);
  if (r.billed.some((b) => invoiceView(b.invoiceId))) throw new AccountError('retainer_billed');
  s.retainers = s.retainers.filter((x) => x.id !== id);
}

/**
 * A draft invoice for one period whose billing day has come. The client, price and dates come from
 * the retainer; only the exchange rate is asked for, when it bills another currency.
 */
export async function billRetainerPeriod(
  periodId: string,
  exchangeRate: string | null,
  slug?: string,
): Promise<string> {
  const ctx = await ctxFor(slug);
  if (ctx) return db.billPeriodFor(ctx, periodId, exchangeRate);
  const key = parseRetainerPeriodId(periodId);
  const r = key && found(key.retainerId);
  const p = r && retainerPeriods(r.terms, key.startsOn).find((x) => x.startsOn === key.startsOn);
  const price = r && p && priceOn(r.prices, p.startsOn);
  if (!r || !p || !price) throw new AccountError('retainer_period_not_found');
  const before = r.billed.find((b) => b.startsOn === p.startsOn);
  const invoice = before && invoiceView(before.invoiceId);
  if (invoice && invoice.status !== 'cancelled') throw new AccountError('retainer_period_billed');
  if (startsPaused(r.terms, p.startsOn)) throw new AccountError('retainer_period_paused');
  if (!periodIsBilled(r.terms, p)) throw new AccountError('retainer_period_not_found');
  if (p.billOn > TODAY()) throw new AccountError('retainer_period_not_ready');
  if (r.currency !== 'INR' && !exchangeRate) throw new AccountError('exchange_rate_required');
  const invoiceId = addExampleInvoice(
    {
      clientId: r.clientId,
      currency: r.currency,
      dueOn: addDays(TODAY(), store().settings.paymentTermsDays),
      exchangeRate: r.currency === 'INR' ? null : exchangeRate,
      lines: retainerInvoiceLines(r.terms, p, price.lines),
      reminders: true,
      issue: false,
    },
    { projectId: r.projectId, billingItemId: null },
  );
  r.billed = [
    ...r.billed.filter((b) => b.startsOn !== p.startsOn),
    { startsOn: p.startsOn, endsOn: p.endsOn, invoiceId },
  ];
  return invoiceId;
}

// ---------- The client's plan in the portal ----------

/** Example mode: a client's plans that haven't ended. */
export function examplePlans(clientId: string): PortalPlan[] {
  const today = TODAY();
  return store()
    .retainers.filter((r) => r.clientId === clientId && retainerStatus(r.terms, today) !== 'ended')
    .map((r) => {
      const from = today > r.terms.startsOn ? today : r.terms.startsOn;
      return planOf(
        { ...r, prices: r.prices.filter((p) => p.fromOn <= from || p.tellClient) },
        today,
      );
    });
}
