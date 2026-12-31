// Carrying a signed proposal forward in example mode: the project, its billing plan and every
// invoice, which have to come to the quote exactly.
import type { PaymentSchedule } from '@agency-os/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  billingPart,
  createInvoiceFromPart,
  projectBilling,
  projectForQuote,
  projectStart,
} from './billing';
import { exampleStore, resetExampleStore } from './example-store';
import {
  cancelInvoice,
  createInvoice,
  createProject,
  getInvoice,
  getProject,
  invoices,
  recordPayment,
} from './index';
import { checkLines } from '../forms';
import { removeExampleData } from './onboarding';
import {
  acceptProposal,
  createProposal,
  createQuote,
  declineProposal,
  getProposal,
  getQuote,
  proposalHash,
  sendProposal,
  startSigning,
} from './sales';
import { invoiceLinesOfQuote } from './views';

beforeAll(() => {
  vi.stubEnv('EXAMPLE_MODE', 'true');
});
afterAll(() => {
  vi.unstubAllEnvs();
});
beforeEach(() => {
  resetExampleStore();
});

const thirds: PaymentSchedule = [
  { label: 'Advance', percentBp: 3333, due: { kind: 'signing' } },
  { label: 'Designs approved', percentBp: 3333, due: { kind: 'phase', phase: 'Design' } },
  { label: 'Before launch', percentBp: 3334, due: { kind: 'phase', phase: 'Build' } },
];

/** Amounts that don't divide evenly, two GST rates and a discount. */
const awkward = {
  leadId: null,
  clientId: 'acme',
  country: 'IN',
  currency: 'INR',
  stateCode: '29',
  validUntil: '2099-11-30',
  lines: [
    {
      description: 'Website',
      sac: '998314',
      quantity: '1',
      rateMinor: 6_000_101n,
      taxRateBp: 1800,
    },
    { description: 'Print guide', quantity: '3', rateMinor: 33_337n, taxRateBp: 500 },
  ],
  discountMinor: 100_003n,
  schedule: thirds,
};

const dates = { startOn: '2026-10-20', dueOn: '2026-12-15', lead: 'Kiran Rao' };
const part = { dueOn: '2099-11-02', exchangeRate: null, reminders: true, issue: true };

async function signed() {
  const quoteId = await createQuote(awkward);
  const proposalId = (await createProposal(quoteId))!;
  await sendProposal(proposalId, 'srinivas@acmelabs.example');
  const { token } = (await getProposal(proposalId))!.proposal;
  const started = await startSigning(token);
  await acceptProposal(token, { name: 'Srinivas Beere', code: started.code!, ip: '203.0.113.7' });
  return { quoteId, proposalId };
}

async function startedProject() {
  const from = await signed();
  const start = (await projectStart({ proposalId: from.proposalId }))!;
  const id = await createProject({
    ...dates,
    name: start.name,
    // The client on the form is ignored: the quote's is used.
    clientId: 'northwind',
    template: 'seven_phases',
    budgetMinor: start.budgetMinor,
    ...from,
  });
  return { ...from, id, start };
}

const setPhase = (id: string, phase: number) => {
  exampleStore().projects.find((p) => p.id === id)!.phase = phase;
};

describe('from a signed proposal to the last invoice', () => {
  it('fills the project in from the quote and its proposal', async () => {
    const { id, quoteId, proposalId, start } = await startedProject();
    expect(start).toMatchObject({ clientId: 'acme', name: 'Website for Acme Labs', blocked: null });
    const { project } = (await getProject(id))!;
    expect(project).toMatchObject({
      clientId: 'acme',
      quoteId,
      proposalId,
      currency: 'INR',
      phase: 1,
      scope: { included: ['Website', 'Print guide'], excluded: [] },
    });
    const { totals } = (await getQuote(quoteId))!;
    expect(project.budgetMinor).toBe(totals.subtotal.amountMinor);
    expect(await projectForQuote(quoteId)).toEqual({ id, name: start.name });
  });

  it('bills every part, and the invoices come to the quote to the paisa', async () => {
    const { id, quoteId } = await startedProject();
    const { totals: quote } = (await getQuote(quoteId))!;
    expect((await projectBilling(id))!.rows.map((r) => r.state)).toEqual([
      'ready',
      'later',
      'later',
    ]);
    const made: string[] = [];
    for (const phase of [1, 4, 5]) {
      setPhase(id, phase);
      const { next } = (await projectBilling(id))!;
      expect(next!.state).toBe('ready');
      const invoiceId = await createInvoiceFromPart(next!.id, part);
      made.push(invoiceId);
      const page = (await getInvoice(invoiceId))!;
      expect(page.totals.total.amountMinor).toBe(next!.totalMinor);
      expect(page.invoice).toMatchObject({ clientId: 'acme', projectId: id, quoteId });
      expect(page.project!.id).toBe(id);
      expect(page.part).toEqual({ label: next!.label, percentBp: next!.percentBp });
      // Each line keeps its own GST rate.
      expect(page.invoice.lines.map((l) => l.taxRateBp)).toEqual([1800, 500]);
    }
    const pages = await Promise.all(made.map(async (i) => (await getInvoice(i))!.totals));
    const sum = (f: (t: (typeof pages)[number]) => bigint) => pages.reduce((a, t) => a + f(t), 0n);
    expect(sum((t) => t.total.amountMinor)).toBe(quote.total.amountMinor);
    expect(sum((t) => t.subtotal.amountMinor)).toBe(quote.subtotal.amountMinor);
    expect(sum((t) => t.igst.amountMinor)).toBe(quote.igst.amountMinor);
    const plan = (await projectBilling(id))!;
    expect(plan).toMatchObject({
      next: null,
      totalMinor: quote.total.amountMinor,
      invoicedMinor: quote.total.amountMinor,
      paidMinor: 0n,
    });
    expect(plan.rows.map((r) => r.state)).toEqual(['sent', 'sent', 'sent']);
  });

  it('bills a part again after its draft is deleted or its invoice cancelled, never twice', async () => {
    const { id } = await startedProject();
    const first = (await projectBilling(id))!.next!;
    const draft = await createInvoiceFromPart(first.id, { ...part, issue: false });
    expect((await billingPart(first.id))!.part.state).toBe('draft');
    await expect(createInvoiceFromPart(first.id, part)).rejects.toThrow('already has an invoice');
    expect(await cancelInvoice(draft)).toBe('deleted');
    expect(await getInvoice(draft)).toBeNull();

    const issued = await createInvoiceFromPart(first.id, part);
    expect(await cancelInvoice(issued)).toBe('cancelled');
    const page = (await getInvoice(issued))!;
    expect(page.state).toMatchObject({ statusText: 'Cancelled', dueMinor: 0n });
    expect(page.reminders).toBeNull();
    expect((await projectBilling(id))!).toMatchObject({
      invoicedMinor: 0n,
      next: { id: first.id },
    });

    const again = await createInvoiceFromPart(first.id, part);
    expect((await getInvoice(again))!.invoice.number).not.toBe(page.invoice.number);
    expect((await projectBilling(id))!.rows[0]!.invoiceId).toBe(again);
    await recordPayment(again, {
      amountMinor: 100n,
      receivedOn: '2026-10-27',
      method: 'upi',
      reference: null,
      status: 'partially_paid',
    });
    expect((await projectBilling(id))!.paidMinor).toBe(100n);
    await expect(cancelInvoice(again)).rejects.toThrow('has payments');
  });
});

describe('what stops a project from starting', () => {
  const input = {
    ...dates,
    name: 'x',
    clientId: 'acme',
    template: 'blank' as const,
    budgetMinor: 0n,
  };

  it('waits for the signature, and stops when it was declined', async () => {
    expect(await projectStart({ proposalId: 'p-northwind' })).toMatchObject({
      blocked: 'not_signed',
    });
    await expect(createProject({ ...input, proposalId: 'p-northwind' })).rejects.toThrow(
      'isn’t signed yet',
    );
    await declineProposal('example-northwind-7Hq2xP9', 'Over budget');
    expect((await projectStart({ quoteId: 'q-northwind' }))!.blocked).toBe('declined');
    await expect(createProject({ ...input, quoteId: 'q-northwind' })).rejects.toThrow('declined');
  });

  it('needs a client, a quote that exists, and no project yet', async () => {
    const leadQuote = await createQuote({ ...awkward, clientId: null, leadId: 'kite' });
    expect((await projectStart({ quoteId: leadQuote }))!.blocked).toBe('no_client');
    expect(await projectStart({ quoteId: 'nope' })).toBeNull();
    expect((await projectStart({ quoteId: 'q-mitra' }))!.existing).toEqual({
      id: 'clinic-web',
      name: 'Clinic website',
    });
    await expect(createProject({ ...input, quoteId: 'q-mitra' })).rejects.toThrow(
      'already has a project',
    );
  });

  it('starts from a client’s quote without a proposal; an old quote gets one part', async () => {
    exampleStore().quotes.find((q) => q.id === 'q-saffron')!.schedule = null;
    const id = await createProject({ ...input, quoteId: 'q-saffron' });
    expect((await projectBilling(id))!.rows).toMatchObject([
      { label: 'Full payment', percentBp: 10_000, state: 'ready' },
    ]);
  });
});

describe('an invoice from a quote without a project', () => {
  const invoice = {
    clientId: 'saffron',
    currency: 'INR',
    dueOn: '2099-11-02',
    exchangeRate: null,
    lines: [{ description: 'Booking page', quantity: '1', rateMinor: 100n, taxRateBp: 1800 }],
    issue: false,
    reminders: true,
  };
  it('says when the quote is billed already, until that invoice is gone', async () => {
    const from = { quoteId: 'q-saffron' };
    expect((await projectStart(from))!.invoice).toBeNull();
    const { quote, totals } = (await getQuote('q-saffron'))!;
    const id = await createInvoice({
      clientId: 'saffron',
      quoteId: quote.id,
      currency: 'INR',
      dueOn: '2099-01-31',
      lines: checkLines(invoiceLinesOfQuote(quote, totals), 'INR').lines,
      exchangeRate: null,
      reminders: true,
      issue: true,
    });
    const { invoice } = (await getInvoice(id))!;
    expect((await projectStart(from))!.invoice).toEqual({ id, number: invoice.number });
    await cancelInvoice(id);
    expect((await projectStart(from))!.invoice).toBeNull();
  });

  it('keeps the quote, and refuses another client’s or one a project bills', async () => {
    const id = await createInvoice({ ...invoice, quoteId: 'q-saffron' });
    expect((await getInvoice(id))!.invoice.quoteId).toBe('q-saffron');
    await expect(
      createInvoice({ ...invoice, clientId: 'acme', quoteId: 'q-saffron' }),
    ).rejects.toThrow('is for Saffron Stays');
    await expect(
      createInvoice({ ...invoice, clientId: 'mitra', quoteId: 'q-mitra' }),
    ).rejects.toThrow('already has a project');
  });
});

describe('the lines an invoice from a quote starts with', () => {
  const fields = async (input: Parameters<typeof createQuote>[0]) => {
    const { quote, totals } = (await getQuote(await createQuote(input)))!;
    return { fields: invoiceLinesOfQuote(quote, totals), totals };
  };
  it('are the quote’s own, or what each comes to after the discount', async () => {
    const plain = await fields({ ...awkward, discountMinor: 0n });
    expect(plain.fields.map((l) => [l.quantity, l.rate])).toEqual([
      ['1', '60001.01'],
      ['3', '333.37'],
    ]);
    const { fields: lines, totals } = await fields(awkward);
    expect(lines.map((l) => l.quantity)).toEqual(['1', '1']);
    const checked = checkLines(lines, 'INR').lines;
    expect(checked.reduce((a, l) => a + l.rateMinor, 0n)).toBe(totals.subtotal.amountMinor);
  });
});

describe('the example project', () => {
  it('adds up, with its signature matching what was signed', async () => {
    const { quote, totals } = (await getQuote('q-mitra'))!;
    const { proposal } = (await getProposal('p-mitra'))!;
    expect(proposal.signature!.documentHash).toBe(proposalHash(proposal, quote));
    const plan = (await projectBilling('clinic-web'))!;
    expect(plan.totalMinor).toBe(totals.total.amountMinor);
    expect(plan.rows.map((r) => r.state)).toEqual(['paid', 'ready', 'later']);
    expect(plan.paidMinor).toBe(plan.rows[0]!.totalMinor);
    expect(new Set((await invoices()).map((i) => i.number)).size).toBe(6);
  });
  it('goes with the example data, and stays whole when your own invoice bills it', async () => {
    const mine = await createInvoiceFromPart('part-clinic-2', { ...part, issue: false });
    await removeExampleData();
    const s = exampleStore();
    expect(s.invoices.map((i) => i.id)).toEqual([mine]);
    expect(s.projects.map((p) => p.id)).toEqual(['clinic-web']);
    expect(s.quotes.map((q) => q.id)).toEqual(['q-mitra']);
    expect(s.billingItems).toHaveLength(3);
    await cancelInvoice(mine);
    await removeExampleData();
    expect([s.projects, s.quotes, s.billingItems]).toEqual([[], [], []]);
  });
});
