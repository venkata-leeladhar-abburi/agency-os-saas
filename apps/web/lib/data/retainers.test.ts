// Retainers in example mode: one live invoice for each period, prices from a date, pausing,
// ending, and what the dashboard, the portal, search, the export and example removal make of them.
import { addDays, retainerPeriodId } from '@agency-os/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { exampleStore, resetExampleStore } from './example-store';
import { exportCounts, exportCsv, exportJson } from './export';
import { cancelInvoice, getInvoice, issueInvoice } from './index';
import { removeExampleData } from './onboarding';
import { periodRows, priceDates, retainerRow } from './retainer-views';
import {
  billRetainerPeriod,
  changeRetainerPrice,
  createRetainer,
  deleteRetainer,
  endRetainer,
  examplePlans,
  getRetainer,
  monthlyMoney,
  pauseRetainer,
  removeRetainerPrice,
  resumeRetainer,
  retainerOfInvoice,
  retainerRows,
} from './retainers';
import { search } from './search';
import { istDate, istDateIn } from './views';

beforeAll(() => {
  vi.stubEnv('EXAMPLE_MODE', 'true');
});
afterAll(() => {
  vi.unstubAllEnvs();
});
beforeEach(() => {
  resetExampleStore();
});

const line = (rateMinor: bigint) => ({
  description: 'Example work',
  sac: '998314',
  quantity: '1',
  rateMinor,
  taxRateBp: 1800,
});
/** Monthly from twenty days ago, on that day of the month. */
const input = (startsOn = istDateIn(-20)) => ({
  clientId: 'acme',
  projectId: null,
  name: 'Example hosting',
  currency: 'INR',
  terms: {
    startsOn,
    endsOn: null,
    billingDay: Number(startsOn.slice(8)),
    every: 'month' as const,
    timing: 'advance' as const,
    first: 'days' as const,
  },
  lines: [line(10_000_00n)],
});
const rowsOf = async (id: string) => {
  const { retainer, today } = (await getRetainer(id))!;
  return periodRows(retainer, today);
};

describe('billing a period', () => {
  it('drafts one invoice for it, with GST, and frees it when the invoice goes', async () => {
    const id = await createRetainer(input());
    const ready = (await rowsOf(id)).filter((p) => p.label === 'ready');
    expect(ready).toHaveLength(1);
    const period = ready[0]!.id;
    const label = async () => (await rowsOf(id)).find((p) => p.id === period)!.label;
    const invoiceId = await billRetainerPeriod(period, null);
    const { invoice, totals } = (await getInvoice(invoiceId))!;
    expect(invoice.number).toBeNull();
    expect(totals.subtotal.amountMinor).toBe(10_000_00n);
    expect(totals.total.amountMinor).toBe(11_800_00n);
    expect(invoice.lines[0]!.description).toMatch(/^Example work, /);
    expect((await retainerOfInvoice(invoiceId))!.name).toBe('Example hosting');
    expect(await label()).toBe('draft');
    await expect(billRetainerPeriod(period, null)).rejects.toMatchObject({
      code: 'retainer_period_billed',
    });
    await expect(deleteRetainer(id)).rejects.toMatchObject({ code: 'retainer_billed' });

    await cancelInvoice(invoiceId);
    expect(await label()).toBe('ready');
    const again = await billRetainerPeriod(period, null);
    await issueInvoice(again);
    expect(await label()).toBe('sent');
    await cancelInvoice(again);
    expect(await label()).toBe('ready');
  });

  it('refuses a period whose day hasn’t come, a paused one, and a missing exchange rate', async () => {
    const id = await createRetainer(input());
    const next = (await rowsOf(id))[0]!;
    expect(next.label).toBe('upcoming');
    await expect(billRetainerPeriod(next.id, null)).rejects.toMatchObject({
      code: 'retainer_period_not_ready',
    });
    for (const bad of [`${id}:2020-01-01`, 'nope'])
      await expect(billRetainerPeriod(bad, null)).rejects.toMatchObject({
        code: 'retainer_period_not_found',
      });

    const usd = await createRetainer({ ...input(), clientId: 'northwind', currency: 'USD' });
    const period = (await rowsOf(usd)).find((p) => p.label === 'ready')!;
    await expect(billRetainerPeriod(period.id, null)).rejects.toMatchObject({
      code: 'exchange_rate_required',
    });
    const { invoice } = (await getInvoice(await billRetainerPeriod(period.id, '84.20')))!;
    expect(invoice).toMatchObject({ currency: 'USD', exchangeRate: '84.20' });

    const today = istDate(new Date());
    const paused = await createRetainer(input(today));
    await pauseRetainer(paused);
    expect((await rowsOf(paused))[0]!.label).toBe('paused');
    await expect(billRetainerPeriod(retainerPeriodId(paused, today), null)).rejects.toMatchObject({
      code: 'retainer_period_paused',
    });
  });
});

describe('changing a retainer', () => {
  it('takes a new price from a period that isn’t billed, and takes it back', async () => {
    const id = await createRetainer(input());
    const ready = (await rowsOf(id)).find((p) => p.label === 'ready')!;
    await billRetainerPeriod(ready.id, null);
    const { retainer, today } = (await getRetainer(id))!;
    const [first] = priceDates(retainer, today);
    expect(first!.value > ready.startsOn).toBe(true);
    const change = { fromOn: first!.value, lines: [line(12_500_00n)], tellClient: false };
    await expect(
      changeRetainerPrice(id, { ...change, fromOn: ready.startsOn }),
    ).rejects.toMatchObject({ code: 'retainer_price_billed' });
    await changeRetainerPrice(id, change);
    expect((await rowsOf(id))[0]!.amountMinor).toBe(12_500_00n);
    // The client only sees it when told.
    const plan = () => examplePlans('acme').find((p) => p.id === id)!;
    expect(plan().change).toBeNull();
    await changeRetainerPrice(id, { ...change, tellClient: true });
    expect(plan().change).toMatchObject({ fromOn: first!.value });
    expect(plan().change!.price).toContain('12,500');
    await removeRetainerPrice(id, change.fromOn);
    expect((await rowsOf(id))[0]!.amountMinor).toBe(10_000_00n);
    await expect(removeRetainerPrice(id, retainer.terms.startsOn)).rejects.toMatchObject({
      code: 'retainer_price_date',
    });
  });

  it('pauses, resumes and ends', async () => {
    const id = await createRetainer(input());
    const today = istDate(new Date());
    const row = async () => (await retainerRows()).find((r) => r.id === id)!;
    await pauseRetainer(id);
    await expect(pauseRetainer(id)).rejects.toMatchObject({ code: 'retainer_paused' });
    expect(await row()).toMatchObject({ status: 'paused', nextOn: null, ready: 1 });
    await resumeRetainer(id);
    await expect(resumeRetainer(id)).rejects.toMatchObject({ code: 'retainer_not_paused' });
    await endRetainer(id, addDays(today, 40));
    await endRetainer(id, null);
    await expect(endRetainer(id, istDateIn(-60))).rejects.toMatchObject({
      code: 'retainer_end_early',
    });
    await endRetainer(id, addDays(today, -1));
    expect((await row()).status).toBe('ended');
    await expect(pauseRetainer(id)).rejects.toMatchObject({ code: 'retainer_ended' });
    expect(examplePlans('acme').some((p) => p.id === id)).toBe(false);
  });

  it('only takes a project of the same client', async () => {
    await expect(createRetainer({ ...input(), projectId: 'clinic-web' })).rejects.toMatchObject({
      code: 'project_mismatch',
    });
  });
});

describe('where retainers show', () => {
  it('adds up the active ones a month, in rupees at the last invoiced rate', async () => {
    // ₹15,000 a month, and $600 a quarter at 84.20; the paused one isn't counted.
    const money = (await monthlyMoney())!;
    expect(money.count).toBe(2);
    expect(money.total.amountMinor).toBe(15_000_00n + 16_840_00n);
    expect(money.converted).toHaveLength(1);
    for (const i of exampleStore().invoices) i.exchangeRate = null;
    const without = (await monthlyMoney())!;
    expect(without.total.amountMinor).toBe(15_000_00n);
    expect(without.separate).toEqual([{ amountMinor: 200_00n, currency: 'USD' }]);
  });

  it('is found by search and is in the export', async () => {
    const found = (await search('website care', 'one-stop')).find((i) => i.kind === 'retainer')!;
    expect(found.meta).toMatch(/^Retainer · Acme Labs · ₹15,000(\.00)? a month$/);
    expect(found.href).toBe('/w/one-stop/retainers/acme-care');
    expect((await exportCounts())!.retainers).toBe(3);
    const csv = (await exportCsv('retainers'))!;
    expect(csv).toContain('Website care');
    expect(csv).toContain('Every quarter');
    expect(JSON.parse((await exportJson())!).retainers).toHaveLength(3);
  });

  it('goes with the example data, while your own keeps its example client', async () => {
    await createRetainer(input());
    const { kept } = await removeExampleData();
    expect(exampleStore().retainers.map((r) => r.name)).toEqual(['Example hosting']);
    expect(kept).toContain('the client Acme Labs');
  });

  it('shows a quarter as its share of a month', async () => {
    const { retainer, today } = (await getRetainer('northwind-support'))!;
    const row = retainerRow(retainer, today);
    expect(row).toMatchObject({ monthlyMinor: 200_00n, ready: 0 });
    expect(row.price).toMatch(/^\$600(\.00)? a quarter$/);
  });
});
