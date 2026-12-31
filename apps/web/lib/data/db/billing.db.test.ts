// Runs the billing plan's data functions against a real Postgres (TEST_DATABASE_URL), as a
// member, with RLS: from a signed proposal to a project and an invoice for each part.
import { randomBytes } from 'node:crypto';
import type { InvoiceTotals, PaymentSchedule } from '@agency-os/core';
import {
  acceptInvitation,
  createClient,
  createWorkspace,
  getProject,
  inviteMember,
  proposalLinkToken,
  skipPhase,
  withUser,
  type Session,
} from '@agency-os/db';
import { createTestDb, type TestDb } from '@agency-os/db/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { WorkspaceCtx } from '../../server/workspace';
import {
  billingFor,
  billingPartFor,
  billingRowsFor,
  createInvoiceFromPartFor,
  projectForQuoteFor,
  projectStartFor,
  todayFor,
} from './billing';
import { cancelInvoiceFor, invoiceDetail, invoiceRows, recordPaymentFor } from './invoices';
import {
  createProposalFor,
  createQuoteFor,
  quoteDetail,
  sendProposalFor,
  signFor,
  signingCodeFor,
} from './sales';
import { createProjectFor, projectDetail } from './work';

const run = describe.skipIf(!process.env.TEST_DATABASE_URL);
const SECRET = randomBytes(32).toString('hex');
let t: TestDb;
let ctx: WorkspaceCtx;
let member: WorkspaceCtx;
let other: WorkspaceCtx;
let client: string;
let quote: string;
let proposal: string;
let project: string;
const now = new Date('2026-10-26T09:30:00Z');

const thirds: PaymentSchedule = [
  { label: 'Advance', percentBp: 3333, due: { kind: 'signing' } },
  { label: 'Designs approved', percentBp: 3333, due: { kind: 'phase', phase: 'Design' } },
  { label: 'Before launch', percentBp: 3334, due: { kind: 'phase', phase: 'Build' } },
];
const quoteInput = () => ({
  leadId: null,
  clientId: client,
  country: 'IN',
  currency: 'INR',
  stateCode: '29',
  validUntil: '2026-11-30',
  lines: [
    { description: 'Website', sac: '998314', quantity: 1, rateMinor: 6_000_101n, taxRateBp: 1800 },
    { description: 'Print guide', quantity: 3, rateMinor: 33_337n, taxRateBp: 500 },
  ],
  discountMinor: 100_003n,
  schedule: thirds,
});
const projectInput = {
  name: 'Website redesign',
  template: 'seven_phases' as const,
  lead: 'Kiran Rao',
  budgetMinor: 5_900_000n,
  startOn: '2026-10-26',
  dueOn: '2026-12-21',
};
const part = { dueOn: '2026-11-02', exchangeRate: null, reminders: true, issue: true };

run('billing plans on the database', () => {
  beforeAll(async () => {
    t = await createTestDb();
    vi.stubEnv('LINK_SIGNING_SECRET', SECRET);
    vi.stubEnv('DATABASE_URL', t.url);
    const session = async (email: string): Promise<Session> => ({
      userId: await t.createUser(email),
      email,
    });
    const owner = await session('kiran@onestop.in');
    const ravi = await session('ravi@onestop.in');
    const outsider = await session('sarah@northwind.example');
    const as = <T>(s: Session, fn: Parameters<typeof withUser<T>>[2]) => withUser(t.db, s, fn);
    const ws = await as(owner, (tx) =>
      createWorkspace(tx, { name: 'One Stop Solutions', slug: 'one-stop' }),
    );
    const ws2 = await as(outsider, (tx) =>
      createWorkspace(tx, { name: 'Northwind', slug: 'northwind' }),
    );
    await t.admin`update workspaces set plan = 'growth', gstin = '37ABCDE1234F1ZZ', state_code = '37', invoice_prefix = 'OSS' where id = ${ws}`;
    await t.admin`update profiles set full_name = 'Kiran Rao' where id = ${owner.userId}`;
    const { token } = await as(owner, (tx) =>
      inviteMember(tx, {
        workspaceId: ws,
        email: 'ravi@onestop.in',
        role: 'member',
        invitedBy: owner.userId,
      }),
    );
    await as(ravi, (tx) => acceptInvitation(tx, token));
    client = await as(owner, (tx) =>
      createClient(
        tx,
        ws,
        {
          name: 'Example Acme Labs',
          gstin: '29ABCDE1234F1ZW',
          contact: { name: 'Example Srinivas', email: 'srinivas@acme.example' },
        },
        owner.userId,
      ),
    );
    ctx = {
      db: t.db,
      session: owner,
      workspaceId: ws,
      slug: 'one-stop',
      role: 'owner',
      plan: 'growth',
    };
    member = { ...ctx, session: ravi, role: 'member' };
    other = {
      ...ctx,
      session: outsider,
      workspaceId: ws2,
      slug: 'northwind',
      plan: 'free',
    };
    quote = await createQuoteFor(ctx, quoteInput());
    proposal = await createProposalFor(ctx, quote);
    await sendProposalFor(ctx, proposal, 'srinivas@acme.example');
  }, 60_000);

  afterAll(async () => {
    vi.unstubAllEnvs();
    await t?.drop();
  });

  it('waits for the signature, then says what the project takes from the quote', async () => {
    expect((await projectStartFor(ctx, { proposalId: proposal }))!.blocked).toBe('not_signed');
    await expect(
      createProjectFor(ctx, { ...projectInput, clientId: client, proposalId: proposal }),
    ).rejects.toThrow('isn’t signed yet');
    const token = proposalLinkToken(SECRET, proposal);
    const { code } = await signingCodeFor(token);
    await signFor(token, { name: 'Example Srinivas', code, ip: '203.0.113.7' });
    const { totals } = (await quoteDetail(ctx, quote))!;
    expect(await projectStartFor(ctx, { proposalId: proposal })).toMatchObject({
      quoteId: quote,
      proposalId: proposal,
      clientId: client,
      clientName: 'Example Acme Labs',
      budgetMinor: totals.subtotal.amountMinor,
      scope: { included: ['Website', 'Print guide'], excluded: [] },
      existing: null,
      blocked: null,
    });
    expect(await todayFor(ctx, new Date('2026-10-26T20:00:00Z'))).toBe('2026-10-27');
  });

  it('starts the project with its scope and billing plan, once', async () => {
    const input = { ...projectInput, clientId: client, quoteId: quote, proposalId: proposal };
    project = await createProjectFor(ctx, input);
    const { project: p } = (await projectDetail(ctx, project, now))!;
    expect(p).toMatchObject({
      quoteId: quote,
      proposalId: proposal,
      currency: 'INR',
      phase: 1,
      scope: { included: ['Website', 'Print guide'], excluded: [] },
    });
    expect(await projectForQuoteFor(ctx, quote)).toEqual({ id: project, name: 'Website redesign' });
    expect((await billingFor(ctx, project, now))!.rows.map((r) => [r.label, r.state])).toEqual([
      ['Advance', 'ready'],
      ['Designs approved', 'later'],
      ['Before launch', 'later'],
    ]);
    await expect(createProjectFor(ctx, input)).rejects.toThrow('already has a project');
  });

  it('bills a part again after its draft is deleted or its invoice cancelled', async () => {
    const [first] = (await billingFor(ctx, project, now))!.rows;
    const draft = await createInvoiceFromPartFor(ctx, first!.id, { ...part, issue: false }, now);
    const page = (await invoiceDetail(ctx, draft, now))!;
    expect(page).toMatchObject({
      project: { id: project, name: 'Website redesign' },
      part: { label: 'Advance', percentBp: 3333 },
      invoice: { clientId: client, projectId: project, quoteId: quote, billingItemId: first!.id },
    });
    expect((await billingPartFor(ctx, first!.id, now))!.part).toMatchObject({
      invoiceId: draft,
      state: 'draft',
    });
    await expect(createInvoiceFromPartFor(ctx, first!.id, part, now)).rejects.toThrow(
      'already has an invoice',
    );
    expect(await cancelInvoiceFor(ctx, draft)).toBe('deleted');
    const issued = await createInvoiceFromPartFor(ctx, first!.id, part, now);
    expect(await cancelInvoiceFor(ctx, issued)).toBe('cancelled');
    expect((await invoiceDetail(ctx, issued, now))!).toMatchObject({
      invoice: { cancelled: true },
      state: { statusText: 'Cancelled', dueMinor: 0n },
    });
    expect((await billingPartFor(ctx, first!.id, now))!.part).toMatchObject({
      invoiceId: null,
      state: 'ready',
    });
  });

  it('bills every part, and the invoices come to the quote to the paisa', async () => {
    const { totals: quoted } = (await quoteDetail(ctx, quote))!;
    // A phase the agency skips holds nothing back, like one the client approved.
    await withUser(ctx.db, ctx.session, async (tx) => {
      const { phases } = (await getProject(tx, project))!;
      for (const p of phases)
        if (p.name === 'Design' || p.name === 'Build') await skipPhase(tx, p.id);
    });
    const { rows } = (await billingFor(ctx, project, now))!;
    expect(rows.map((r) => r.state)).toEqual(['ready', 'ready', 'ready']);
    const made = [];
    for (const row of rows) made.push(await createInvoiceFromPartFor(ctx, row.id, part, now));
    const totals: InvoiceTotals[] = [];
    for (const id of made) totals.push((await invoiceDetail(ctx, id, now))!.totals);
    expect(totals.map((x) => x.total.amountMinor)).toEqual(rows.map((r) => r.totalMinor));
    const sum = (f: (x: InvoiceTotals) => bigint) => totals.reduce((a, x) => a + f(x), 0n);
    expect(sum((x) => x.total.amountMinor)).toBe(quoted.total.amountMinor);
    expect(sum((x) => x.subtotal.amountMinor)).toBe(quoted.subtotal.amountMinor);
    expect(sum((x) => x.igst.amountMinor)).toBe(quoted.igst.amountMinor);

    await recordPaymentFor(ctx, made[0]!, {
      amountMinor: rows[0]!.totalMinor,
      receivedOn: '2026-10-26',
      method: 'upi',
      reference: null,
      status: 'paid',
    });
    const after = (await billingFor(ctx, project, now))!;
    expect(after.rows.map((r) => r.state)).toEqual(['paid', 'sent', 'sent']);
    expect(after.invoices.reduce((a, i) => a + i.totalMinor, 0n)).toBe(quoted.total.amountMinor);
    expect(after.invoices.reduce((a, i) => a + i.paidMinor, 0n)).toBe(rows[0]!.totalMinor);
    await expect(cancelInvoiceFor(ctx, made[0]!)).rejects.toThrow('has payments');
    // Three live ones and the one cancelled above.
    expect(await invoiceRows(ctx, now)).toHaveLength(4);
  });

  it('shows the plan to nobody who may not read its invoices', async () => {
    const [row] = (await billingFor(ctx, project, now))!.rows;
    for (const who of [member, other]) {
      expect(await billingRowsFor(who, [project], now)).toEqual([]);
      expect(await billingFor(who, project, now)).toBeNull();
      expect(await billingPartFor(who, row!.id, now)).toBeNull();
    }
    expect(await projectStartFor(other, { quoteId: quote })).toBeNull();
    expect(await billingPartFor(ctx, 'not-an-id', now)).toBeNull();
  });
});
