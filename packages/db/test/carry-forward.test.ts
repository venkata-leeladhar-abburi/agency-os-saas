// From a quote or a signed proposal to a project and its invoices (M17): the payment schedule on
// the quote, the project started from it, and the billing plan that adds up to it.
import { randomBytes } from 'node:crypto';
import {
  billingState,
  DEFAULT_SCHEDULE,
  type PaymentSchedule,
  type ProposalBlock,
} from '@agency-os/core';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvitation, createWorkspace, inviteMember } from '../src/accounts';
import { withUser, type Session } from '../src/client';
import { claimPortalAccess, createClient, getClient, invitePortalContact } from '../src/clients';
import {
  cancelInvoice,
  createInvoice,
  createInvoiceFromBillingItem,
  getBillingItem,
  getInvoice,
  issueInvoice,
  listBillingItems,
  updateInvoice,
} from '../src/invoices';
import { createLead } from '../src/leads';
import { exportWorkspace } from '../src/platform';
import {
  createProject,
  getProject,
  portalProjects,
  projectForQuote,
  projectStart,
  type NewProject,
} from '../src/projects';
import {
  createProposal,
  createQuote,
  declineProposal,
  getProposal,
  getQuote,
  requestSigningCode,
  sendProposal,
  sendQuote,
  signProposal,
  updateProposal,
  updateQuote,
  viewProposal,
} from '../src/sales-docs';
import { billingItems, invoices, projects, quotes } from '../src/schema';
import { sha256Json } from '../src/tokens';
import { createTestDb, type TestDb } from './db';

let t: TestDb;
let owner: Session;
let admin: Session;
let lead: Session;
let otherLead: Session;
let member: Session;
let finance: Session;
let outsider: Session;
let portal: Session;
let ws: string;
let theirWs: string;
let clientId: string;

const SECRET = randomBytes(32).toString('hex');
const as = <T>(s: Session, fn: Parameters<typeof withUser<T>>[2]) => withUser(t.db, s, fn);
const pgError = (pattern: RegExp) => ({
  cause: expect.objectContaining({ message: expect.stringMatching(pattern) }),
});
const now = new Date('2026-10-26T09:30:00Z');

/** Amounts that don't halve cleanly, so the parts have paise to get right. */
const items = [
  {
    description: 'Website design',
    sacCode: '998314',
    quantity: 1,
    rateMinor: 10_000_050n,
    taxRateBp: 1800,
  },
  { description: 'Copywriting', quantity: '3', rateMinor: 333_333n, taxRateBp: 1800 },
];
const inThree: PaymentSchedule = [
  { label: 'Advance', percentBp: 4000, due: { kind: 'signing' } },
  { label: 'Designs approved', percentBp: 3000, due: { kind: 'phase', phase: 'design' } },
  { label: 'Balance', percentBp: 3000, due: { kind: 'date', on: '2026-12-15' } },
];

const quoteWith = (paymentSchedule?: PaymentSchedule | null, extra = {}) =>
  as(owner, (tx) =>
    createQuote(tx, ws, { clientId, items, paymentSchedule, ...extra }, owner.userId, now),
  );
const quote = async (id: string) => (await as(owner, (tx) => getQuote(tx, id)))!;
const start = (input: Partial<NewProject>, s = owner) =>
  as(s, (tx) => createProject(tx, ws, { name: 'Example Website', ...input }, s.userId));
const plan = (projectId: string, s = owner) => as(s, (tx) => listBillingItems(tx, [projectId]));
const bill = (id: string, s = owner) =>
  as(s, (tx) => createInvoiceFromBillingItem(tx, ws, id, { dueOn: '2026-11-02' }, s.userId, now));
const invoice = async (id: string) => (await as(owner, (tx) => getInvoice(tx, id, { now })))!;
const issue = (id: string) =>
  as(owner, (tx) => issueInvoice(tx, id, owner.userId, { secret: SECRET, now }));
const cancel = (id: string, s = owner) => as(s, (tx) => cancelInvoice(tx, id, s.userId));

async function send(quoteId: string, blocks?: (standard: ProposalBlock[]) => ProposalBlock[]) {
  const proposalId = await as(owner, (tx) =>
    createProposal(tx, ws, { quoteId }, owner.userId, now),
  );
  if (blocks) {
    const p = (await as(owner, (tx) => getProposal(tx, proposalId)))!;
    await as(owner, (tx) =>
      updateProposal(tx, proposalId, { blocks: blocks(p.blocks as ProposalBlock[]) }),
    );
  }
  const { token } = await as(owner, (tx) => sendProposal(tx, proposalId, owner.userId, now));
  return { proposalId, token };
}

async function sign(token: string) {
  const email = 'priya@kite.example';
  const { code } = await requestSigningCode(t.db, token, email, now);
  await signProposal(t.db, token, { name: 'Example Priya', email, code }, now);
}

beforeAll(async () => {
  t = await createTestDb();
  const user = async (email: string) => ({ userId: await t.createUser(email), email });
  owner = await user('kiran@onestop.in');
  admin = await user('divya@onestop.in');
  lead = await user('ravi@onestop.in');
  otherLead = await user('neha@onestop.in');
  member = await user('arjun@onestop.in');
  finance = await user('meera@onestop.in');
  outsider = await user('sarah@northwind.example');
  portal = await user('client@acme.example');
  ws = await as(owner, (tx) => createWorkspace(tx, { name: 'One Stop Solutions' }));
  theirWs = await as(outsider, (tx) => createWorkspace(tx, { name: 'Northwind Studio' }));
  await t.admin`update workspaces set plan = 'enterprise', gstin = '36AAACO1234A1Z5', state_code = '36',
    invoice_prefix = 'OSS' where id = ${ws}`;
  for (const [s, role] of [
    [admin, 'admin'],
    [lead, 'project_lead'],
    [otherLead, 'project_lead'],
    [member, 'member'],
    [finance, 'finance'],
  ] as const) {
    const { token } = await as(owner, (tx) =>
      inviteMember(tx, { workspaceId: ws, email: s.email!, role, invitedBy: owner.userId }),
    );
    await as(s, (tx) => acceptInvitation(tx, token));
  }
  clientId = await as(owner, (tx) =>
    createClient(
      tx,
      ws,
      {
        name: 'Example Acme Labs',
        stateCode: '36',
        contact: { name: 'Example Client', email: portal.email! },
      },
      owner.userId,
    ),
  );
  const contactId = (await as(owner, (tx) => getClient(tx, clientId)))!.contacts[0]!.id;
  await as(owner, (tx) => invitePortalContact(tx, contactId, owner.userId));
  await as(portal, (tx) => claimPortalAccess(tx));
}, 60_000);

afterAll(async () => {
  await t?.drop();
});

describe('the payment schedule on a quote', () => {
  it('is stored tidied, kept when the lines change, and can be replaced or cleared', async () => {
    const id = await quoteWith([
      { label: ' Advance ', percentBp: 6000, due: { kind: 'signing' } },
      { label: 'Before launch', percentBp: 4000, due: { kind: 'phase', phase: ' Build ' } },
    ]);
    const stored = [
      { label: 'Advance', percentBp: 6000, due: { kind: 'signing' } },
      { label: 'Before launch', percentBp: 4000, due: { kind: 'phase', phase: 'Build' } },
    ];
    expect((await quote(id)).paymentSchedule).toEqual(stored);
    await as(owner, (tx) => updateQuote(tx, id, { items: [items[0]!] }));
    expect((await quote(id)).paymentSchedule).toEqual(stored);
    await as(owner, (tx) => updateQuote(tx, id, { items, paymentSchedule: inThree }));
    expect((await quote(id)).paymentSchedule).toEqual(inThree);
    await as(owner, (tx) => updateQuote(tx, id, { items, paymentSchedule: null }));
    expect((await quote(id)).paymentSchedule).toBeNull();
    expect((await quote(await quoteWith())).paymentSchedule).toBeNull();
  });

  it('has to make 100%, and every part has to come to something', async () => {
    await expect(quoteWith([DEFAULT_SCHEDULE[0]!])).rejects.toMatchObject({
      code: 'schedule_invalid',
      message: 'The parts add up to 50%. They need to make 100%.',
    });
    await expect(
      quoteWith([{ label: ' ', percentBp: 10_000, due: { kind: 'signing' } }]),
    ).rejects.toMatchObject({ code: 'schedule_invalid', message: 'Name this part, like Advance.' });
    // One paisa can't be halved.
    const tiny = [{ ...items[0]!, rateMinor: 1n }];
    await expect(quoteWith(DEFAULT_SCHEDULE, { items: tiny })).rejects.toMatchObject({
      code: 'schedule_part_empty',
    });
    await expect(quoteWith(DEFAULT_SCHEDULE, { roundOff: true })).rejects.toMatchObject({
      code: 'schedule_invalid',
    });
    // Changing the lines is checked against the schedule the quote already has.
    const id = await quoteWith(DEFAULT_SCHEDULE);
    await expect(as(owner, (tx) => updateQuote(tx, id, { items: tiny }))).rejects.toMatchObject({
      code: 'schedule_part_empty',
    });
    expect((await quote(id)).items).toHaveLength(2);
  });

  it('is fixed once the quote is sent', async () => {
    const id = await quoteWith(DEFAULT_SCHEDULE);
    await as(owner, (tx) => sendQuote(tx, id, owner.userId, now));
    await expect(
      as(owner, (tx) => updateQuote(tx, id, { items, paymentSchedule: inThree })),
    ).rejects.toMatchObject({ code: 'quote_locked' });
    for (const paymentSchedule of [inThree, null])
      await expect(
        as(owner, (tx) => tx.update(quotes).set({ paymentSchedule }).where(eq(quotes.id, id))),
      ).rejects.toMatchObject(pgError(/quote_locked/));
  });
});

describe('what the client signs', () => {
  /** What was hashed before quotes had schedules. Proposals already sent hold this hash. */
  async function hashedBefore(proposalId: string) {
    const p = (await as(owner, (tx) => getProposal(tx, proposalId)))!;
    const q = await quote(p.quoteId!);
    return sha256Json({
      title: p.title,
      blocks: p.blocks,
      quote: {
        number: q.number,
        currency: q.currency,
        items: q.items.map((i) => ({
          description: i.description,
          sacCode: i.sacCode,
          quantity: i.quantity,
          rateMinor: i.rateMinor,
          taxableMinor: i.taxableMinor,
          taxRateBp: i.taxRateBp,
          amountMinor: i.amountMinor,
        })),
        discountMinor: q.discountMinor,
        subtotalMinor: q.subtotalMinor,
        cgstMinor: q.cgstMinor,
        sgstMinor: q.sgstMinor,
        igstMinor: q.igstMinor,
        roundOffMinor: q.roundOffMinor,
        totalMinor: q.totalMinor,
        validUntil: q.validUntil,
      },
    });
  }
  const hashOf = async (proposalId: string) =>
    (await as(owner, (tx) => getProposal(tx, proposalId)))!.documentSha256;

  it('is the same as ever for a quote without a schedule, so it can still be signed', async () => {
    const { proposalId, token } = await send(await quoteWith());
    expect(await hashOf(proposalId)).toBe(await hashedBefore(proposalId));
    expect((await viewProposal(t.db, token, {}, now)).quote).not.toHaveProperty('paymentSchedule');
    await sign(token);
    expect((await as(owner, (tx) => getProposal(tx, proposalId)))!.status).toBe('signed');
  });

  it('includes the schedule when there is one, and starts the terms from it', async () => {
    const { proposalId, token } = await send(await quoteWith(inThree));
    expect(await hashOf(proposalId)).not.toBe(await hashedBefore(proposalId));
    const page = await viewProposal(t.db, token, {}, now);
    expect(page.quote).toMatchObject({ paymentSchedule: inThree });
    expect(
      page.blocks.find((b) => b.type === 'text' && b.heading === 'Payment terms'),
    ).toMatchObject({
      body: expect.stringMatching(/^40% on signing, 30% when design is approved/),
    });
    expect(page.blocks.find((b) => b.type === 'timeline')).toMatchObject({
      phases: expect.arrayContaining([
        { name: 'Discover', clientSignOff: false },
        { name: 'Build', clientSignOff: true },
      ]),
    });
    await sign(token);
    expect((await as(owner, (tx) => getProposal(tx, proposalId)))!.status).toBe('signed');
  });
});

describe('starting a project from a signed proposal', () => {
  it('carries the client, currency, budget, scope and plan, for a lead new to the client', async () => {
    const leadId = await as(owner, (tx) =>
      createLead(
        tx,
        ws,
        { name: 'Example Priya', company: 'Example Kite & Co', email: 'priya@kite.example' },
        owner.userId,
      ),
    );
    const quoteId = await as(owner, (tx) =>
      createQuote(tx, ws, { leadId, items, paymentSchedule: DEFAULT_SCHEDULE }, owner.userId, now),
    );
    expect(await as(owner, (tx) => projectStart(tx, { quoteId }))).toMatchObject({
      blocked: 'no_client',
      proposalId: null,
      clientName: 'Example Kite & Co',
    });
    await expect(start({ quoteId })).rejects.toMatchObject({ code: 'quote_no_client' });

    const { proposalId, token } = await send(quoteId, (blocks) =>
      blocks.map((b) => (b.type === 'scope' ? { ...b, excluded: ['Photography'] } : b)),
    );
    expect(await as(lead, (tx) => projectStart(tx, { proposalId }))).toMatchObject({
      blocked: 'not_signed',
    });
    await expect(start({ proposalId })).rejects.toMatchObject({ code: 'proposal_not_signed' });
    await expect(start({ quoteId })).rejects.toMatchObject({ code: 'proposal_not_signed' });

    await sign(token);
    const q = await quote(quoteId);
    // The lead isn't on any of this client's projects yet, so can't open the client.
    expect(await as(lead, (tx) => getClient(tx, q.clientId!))).toBeNull();
    const scope = { included: ['Website design', 'Copywriting'], excluded: ['Photography'] };
    expect(await as(lead, (tx) => projectStart(tx, { proposalId }))).toEqual({
      quoteId,
      proposalId,
      quoteNumber: q.number,
      name: 'Website design for Example Kite & Co',
      clientId: q.clientId,
      clientName: 'Example Kite & Co',
      currency: 'INR',
      budgetMinor: q.subtotalMinor,
      scope,
      schedule: DEFAULT_SCHEDULE,
      existing: null,
      invoice: null,
      blocked: null,
    });

    const id = await start({ proposalId, memberIds: [member.userId] }, lead);
    const p = (await as(lead, (tx) => getProject(tx, id)))!;
    expect(p).toMatchObject({
      clientId: q.clientId,
      quoteId,
      proposalId,
      currency: 'INR',
      budgetMinor: q.subtotalMinor,
      scope,
    });
    // As before: the proposal gate is approved, and the client's contact approves the rest.
    const contact = (await as(owner, (tx) => getClient(tx, q.clientId!)))!.contacts[0]!;
    expect(p.phases[0]).toMatchObject({ status: 'done', gate: { status: 'approved' } });
    const build = p.phases.find((ph) => ph.name === 'Build')!;
    expect(build.gate).toMatchObject({ approverContactId: contact.id });
    const rows = await plan(id, lead);
    expect(rows).toMatchObject([
      { label: 'Advance', percentBp: 5000, dueKind: 'signing', phaseName: null, phaseId: null },
      { label: 'Before launch', dueKind: 'phase', phaseName: 'Build', phaseId: build.id },
    ]);
    expect(rows[1]).toMatchObject({
      invoiceId: null,
      invoiceStatus: null,
      invoiceNumber: null,
      phaseStatus: 'not_started',
      gateStatus: 'not_started',
    });
    expect(rows[0]!.amountMinor + rows[1]!.amountMinor).toBe(q.totalMinor);
    expect(await as(owner, (tx) => projectForQuote(tx, quoteId))).toEqual({
      id,
      name: 'Example Website',
    });
  });

  it('refuses one that was declined', async () => {
    const quoteId = await quoteWith(DEFAULT_SCHEDULE);
    const { proposalId, token } = await send(quoteId);
    await declineProposal(t.db, token, 'Budget moved', now);
    expect(await as(owner, (tx) => projectStart(tx, { proposalId }))).toMatchObject({
      blocked: 'declined',
    });
    await expect(start({ proposalId })).rejects.toMatchObject({ code: 'quote_declined' });
    await expect(start({ quoteId })).rejects.toMatchObject({ code: 'quote_declined' });
    // The database refuses it too, whoever asks.
    await expect(
      as(owner, (tx) =>
        tx.insert(projects).values({
          workspaceId: ws,
          clientId,
          quoteId,
          name: 'Example Sneaky',
          currency: 'INR',
          templateName: 'Blank',
        }),
      ),
    ).rejects.toMatchObject(pgError(/quote_declined/));
  });
});

describe('starting a project from a client’s quote', () => {
  it('takes the client from the quote, matches phases by name and accepts the quote', async () => {
    const other = await as(owner, (tx) =>
      createClient(tx, ws, { name: 'Example Other', stateCode: '36' }, owner.userId),
    );
    const quoteId = await quoteWith(inThree, { title: 'Example Shop' });
    expect(await as(owner, (tx) => projectStart(tx, { quoteId }))).toMatchObject({
      name: 'Example Shop',
      clientId,
      blocked: null,
      scope: { included: ['Website design', 'Copywriting'], excluded: [] },
      schedule: inThree,
    });
    // The client and currency in the form are ignored; the budget can be changed.
    const id = await start({ quoteId, clientId: other, currency: 'USD', budgetMinor: 5_000_000n });
    const p = (await as(owner, (tx) => getProject(tx, id)))!;
    expect(p).toMatchObject({ clientId, currency: 'INR', budgetMinor: 5_000_000n });
    expect(p.phases[0]).toMatchObject({ status: 'not_started', gate: { status: 'not_started' } });
    const design = p.phases.find((ph) => ph.name === 'Design')!;
    const q = await quote(quoteId);
    const rows = await plan(id);
    expect(rows).toMatchObject([
      { position: 0, dueKind: 'signing', currency: 'INR' },
      { position: 1, dueKind: 'phase', phaseName: 'design', phaseId: design.id },
      { position: 2, dueKind: 'date', dueOn: '2026-12-15', phaseId: null },
    ]);
    expect(rows.reduce((sum, r) => sum + r.amountMinor, 0n)).toBe(q.totalMinor);
    // The work is agreed, so the quote can't be edited away from the plan.
    expect(q.status).toBe('accepted');
    await expect(as(owner, (tx) => updateQuote(tx, quoteId, { items }))).rejects.toMatchObject({
      code: 'quote_locked',
    });
  });

  it('bills a quote made before schedules in halves, or whole when it can’t be', async () => {
    const parts = async (input: Partial<NewProject>) =>
      (await plan(await start(input))).map((r) => [r.label, r.percentBp]);
    expect(await parts({ quoteId: await quoteWith() })).toEqual([
      ['Advance', 5000],
      ['Before launch', 5000],
    ]);
    const whole = [['Full payment', 10_000]];
    expect(await parts({ quoteId: await quoteWith(), template: 'blank' })).toEqual(whole);
    const tiny = await quoteWith(null, { items: [{ ...items[0]!, rateMinor: 1n }] });
    expect(await parts({ quoteId: tiny })).toEqual(whole);
    // A quote for nothing has no plan, but its project still starts.
    const free = await quoteWith(null, { items: [{ ...items[0]!, rateMinor: 0n }] });
    expect(await parts({ quoteId: free })).toEqual([]);
  });

  it('keeps a part whose phase the template doesn’t have, ready to bill', async () => {
    const id = await start({ quoteId: await quoteWith(DEFAULT_SCHEDULE), template: 'blank' });
    const [, last] = await plan(id);
    expect(last).toMatchObject({ phaseName: 'Build', phaseId: null, phaseStatus: null });
    expect(
      billingState({
        due: { kind: 'phase', phase: 'Build' },
        phase: null,
        invoiceStatus: last!.invoiceStatus,
        today: '2026-10-26',
      }),
    ).toBe('ready');
  });

  it('starts one live project per quote, even when two people try at once', async () => {
    const quoteId = await quoteWith(DEFAULT_SCHEDULE);
    const tries = await Promise.allSettled([start({ quoteId }), start({ quoteId }, admin)]);
    const started = tries.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    const refused = tries.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
    expect(started).toHaveLength(1);
    expect(refused).toMatchObject([{ code: 'quote_has_project' }]);
    expect((await as(owner, (tx) => projectStart(tx, { quoteId })))!.existing).toMatchObject({
      id: started[0],
    });
    // A lead who can't see that project is still told.
    expect(await as(lead, (tx) => projectForQuote(tx, quoteId))).toBeNull();
    await expect(start({ quoteId }, lead)).rejects.toMatchObject({ code: 'quote_has_project' });
    // Once it's deleted, the quote is free again.
    await t.admin`update projects set deleted_at = now() where id = ${started[0]!}`;
    expect(await start({ quoteId })).toEqual(expect.any(String));
  });

  it('never swaps the quote or client under a project', async () => {
    const id = await start({ quoteId: await quoteWith(DEFAULT_SCHEDULE) });
    const another = await quoteWith(DEFAULT_SCHEDULE);
    const set = (values: Partial<typeof projects.$inferInsert>) =>
      as(owner, (tx) => tx.update(projects).set(values).where(eq(projects.id, id)));
    await expect(set({ quoteId: another })).rejects.toMatchObject(pgError(/project_quote_fixed/));
    await expect(set({ quoteId: null })).rejects.toMatchObject(pgError(/project_quote_fixed/));
    const other = await as(owner, (tx) =>
      createClient(tx, ws, { name: 'Example Swap', stateCode: '36' }, owner.userId),
    );
    await expect(set({ clientId: other })).rejects.toMatchObject(pgError(/project_mismatch/));
  });
});

describe('the billing plan', () => {
  it('can’t be changed, added to or deleted', async () => {
    const id = await start({ quoteId: await quoteWith(DEFAULT_SCHEDULE) });
    const [first] = await plan(id);
    for (const values of [
      { amountMinor: 1n },
      { label: 'Free' },
      { percentBp: 1 },
      { phaseId: null },
    ])
      await expect(
        as(owner, (tx) =>
          tx.update(billingItems).set(values).where(eq(billingItems.id, first!.id)),
        ),
      ).rejects.toMatchObject(pgError(/permission denied/));
    await expect(
      as(owner, (tx) => tx.delete(billingItems).where(eq(billingItems.id, first!.id))),
    ).rejects.toMatchObject(pgError(/permission denied/));
    // Nor by the server itself.
    await expect(
      t.admin`update billing_items set amount_minor = 1 where id = ${first!.id}`,
    ).rejects.toThrow(/billing_item_locked/);
    await expect(
      t.admin`update billing_items set lines = '[]'::jsonb where id = ${first!.id}`,
    ).rejects.toThrow(/billing_item_locked/);
    await expect(t.admin`delete from billing_items where id = ${first!.id}`).rejects.toThrow(
      /billing_total_mismatch/,
    );
    // One part more than the quote comes to is refused when it is saved.
    await expect(
      as(owner, (tx) =>
        tx.insert(billingItems).values({
          workspaceId: ws,
          projectId: id,
          quoteId: first!.quoteId,
          position: 9,
          label: 'Extra',
          percentBp: 1,
          dueKind: 'signing',
          currency: 'INR',
          amountMinor: 1n,
          lines: [],
        }),
      ),
    ).rejects.toThrow(/billing_total_mismatch/);
    expect(await plan(id)).toHaveLength(2);
  });

  it('makes invoices that add up to the quote, one per part', async () => {
    const quoteId = await quoteWith(inThree);
    const id = await start({ quoteId });
    const rows = await plan(id);
    const ids: string[] = [];
    for (const row of rows) ids.push(await bill(row.id));
    const made = await Promise.all(ids.map(invoice));
    expect(made.map((m) => m.row.totalMinor)).toEqual(rows.map((r) => r.amountMinor));
    const q = await quote(quoteId);
    expect(made.reduce((sum, m) => sum + m.row.totalMinor, 0n)).toBe(q.totalMinor);
    expect(made.reduce((sum, m) => sum + m.row.cgstMinor, 0n)).toBe(q.cgstMinor);
    expect(made[1]!.row).toMatchObject({
      clientId,
      projectId: id,
      quoteId,
      phaseId: rows[1]!.phaseId,
      status: 'draft',
      dueOn: '2026-11-02',
    });
    expect(made[0]!.items[0]).toMatchObject({
      description: 'Website design (Advance, 40%)',
      sacCode: '998314',
    });
    expect((await plan(id)).map((r) => [r.invoiceId, r.invoiceStatus])).toEqual(
      ids.map((i) => [i, 'draft']),
    );
    await expect(bill(rows[0]!.id)).rejects.toMatchObject({ code: 'billing_item_billed' });
    const [logged] =
      await t.admin`select changes from audit_log where action = 'invoice.drafted' and subject_id = ${ids[0]!}`;
    expect(logged!.changes).toMatchObject({ subject: 'Advance, Example Website' });
  });

  it('says when the quote is billed already, until that invoice is cancelled', async () => {
    const quoteId = await quoteWith(DEFAULT_SCHEDULE);
    const look = () => as(owner, (tx) => projectStart(tx, { quoteId }));
    expect((await look())!.invoice).toBeNull();
    const id = await as(owner, (tx) =>
      createInvoice(tx, ws, { clientId, quoteId, dueOn: '2026-11-02', items }, owner.userId, now),
    );
    expect((await look())!.invoice).toEqual({ id, number: null });
    await issue(id);
    expect((await look())!.invoice!.number).toMatch(/^OSS/);
    await cancel(id);
    expect((await look())!.invoice).toBeNull();
  });

  it('bills a part once when two people press the button together', async () => {
    const [first] = await plan(await start({ quoteId: await quoteWith(DEFAULT_SCHEDULE) }));
    const tries = await Promise.allSettled([bill(first!.id), bill(first!.id, finance)]);
    expect(tries.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(tries.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []))).toMatchObject([
      { code: 'billing_item_billed' },
    ]);
  });

  it('frees a part when its draft is deleted or its invoice is cancelled', async () => {
    const [first] = await plan(await start({ quoteId: await quoteWith(DEFAULT_SCHEDULE) }));
    const row = async () => (await as(owner, (tx) => getBillingItem(tx, first!.id)))!;
    const draft = await bill(first!.id);
    // A live invoice can't just be let go of.
    await expect(
      as(owner, (tx) =>
        tx.update(billingItems).set({ invoiceId: null }).where(eq(billingItems.id, first!.id)),
      ),
    ).rejects.toMatchObject(pgError(/billing_item_billed/));
    expect(await cancel(draft)).toBe('deleted');
    expect(await row()).toMatchObject({ invoiceId: null, invoiceStatus: null });

    const second = await bill(first!.id);
    const { number } = await issue(second);
    expect(await row()).toMatchObject({
      invoiceId: second,
      invoiceStatus: 'issued',
      invoiceNumber: number,
    });
    await expect(bill(first!.id)).rejects.toMatchObject({ code: 'billing_item_billed' });
    expect(await cancel(second)).toBe('cancelled');
    expect(await row()).toMatchObject({ invoiceStatus: 'cancelled' });

    const third = await bill(first!.id);
    expect(await row()).toMatchObject({ invoiceId: third, invoiceStatus: 'draft' });
    expect((await invoice(second)).row).toMatchObject({
      status: 'cancelled',
      quoteId: first!.quoteId,
    });
  });

  it('fixes the lines and client of a part’s invoice; dates and reminders can change', async () => {
    const [first] = await plan(await start({ quoteId: await quoteWith(DEFAULT_SCHEDULE) }));
    const id = await bill(first!.id);
    const before = await invoice(id);
    const same = before.items.map((i) => ({
      description: i.description,
      sacCode: i.sacCode,
      quantity: i.quantity,
      rateMinor: i.rateMinor,
      taxRateBp: i.taxRateBp,
    }));
    await as(owner, (tx) => updateInvoice(tx, id, { items: same, dueOn: '2026-11-20' }));
    await as(owner, (tx) => updateInvoice(tx, id, { reminders: false }));
    const after = await invoice(id);
    expect(after.row).toMatchObject({
      dueOn: '2026-11-20',
      remindersEnabled: false,
      totalMinor: first!.amountMinor,
    });
    await expect(
      as(owner, (tx) => updateInvoice(tx, id, { items: [{ ...same[0]!, rateMinor: 1n }] })),
    ).rejects.toMatchObject({ code: 'invoice_lines_fixed' });
    await expect(
      as(owner, (tx) => updateInvoice(tx, id, { roundOff: true })),
    ).rejects.toMatchObject({ code: 'invoice_lines_fixed' });
    const other = await as(owner, (tx) =>
      createClient(tx, ws, { name: 'Example Elsewhere', stateCode: '36' }, owner.userId),
    );
    await expect(
      as(owner, (tx) => tx.update(invoices).set({ clientId: other }).where(eq(invoices.id, id))),
    ).rejects.toMatchObject(pgError(/invoice_lines_fixed/));
  });

  it('only takes an invoice for its own project, and an issued one keeps its phase', async () => {
    const id = await start({ quoteId: await quoteWith(inThree) });
    const [first, second] = await plan(id);
    const stray = await as(owner, (tx) =>
      createInvoice(tx, ws, { clientId, dueOn: '2026-11-02', items }, owner.userId, now),
    );
    await expect(
      as(owner, (tx) =>
        tx.update(billingItems).set({ invoiceId: stray }).where(eq(billingItems.id, first!.id)),
      ),
    ).rejects.toMatchObject(pgError(/project_mismatch/));
    // A phase is one of the invoice's own project.
    await expect(
      as(owner, (tx) =>
        tx.update(invoices).set({ phaseId: second!.phaseId }).where(eq(invoices.id, stray)),
      ),
    ).rejects.toMatchObject(pgError(/project_mismatch/));

    const issued = await bill(second!.id);
    await issue(issued);
    const build = (await as(owner, (tx) => getProject(tx, id)))!.phases.find(
      (p) => p.name === 'Build',
    )!;
    await expect(
      as(owner, (tx) =>
        tx.update(invoices).set({ phaseId: build.id }).where(eq(invoices.id, issued)),
      ),
    ).rejects.toMatchObject(pgError(/invoice_locked/));
  });

  it('outlives a deleted phase, and goes with a deleted project', async () => {
    const id = await start({ quoteId: await quoteWith(inThree) });
    const [, second] = await plan(id);
    const issued = await bill(second!.id);
    await issue(issued);
    await t.admin`delete from phases where id = ${second!.phaseId!}`;
    expect(await as(owner, (tx) => getBillingItem(tx, second!.id))).toMatchObject({
      phaseId: null,
      phaseName: 'design',
      invoiceId: issued,
    });
    expect((await invoice(issued)).row.phaseId).toBeNull();
    await t.admin`delete from projects where id = ${id}`;
    expect(await plan(id)).toEqual([]);
    // The issued invoice is a record, so it stays.
    expect((await invoice(issued)).row).toMatchObject({ status: 'issued', projectId: null });
  });

  it('goes with a deleted project whose phases it still points to', async () => {
    const id = await start({ quoteId: await quoteWith(inThree) });
    const [, second] = await plan(id);
    const draft = await bill(second!.id);
    await t.admin`delete from projects where id = ${id}`;
    expect(await plan(id)).toEqual([]);
    expect((await invoice(draft)).row).toMatchObject({ projectId: null, phaseId: null });
  });
});

describe('who sees and bills the plan', () => {
  let quoteId: string;
  let projectId: string;
  let part: string;

  beforeAll(async () => {
    quoteId = await quoteWith(DEFAULT_SCHEDULE);
    projectId = await start({ quoteId, leadMemberId: lead.userId, memberIds: [member.userId] });
    part = (await plan(projectId))[0]!.id;
  });

  it('shows it to those who read the project’s invoices', async () => {
    for (const s of [owner, admin, finance, lead]) expect(await plan(projectId, s)).toHaveLength(2);
    // The other lead isn't on it; members are on it but don't read invoices.
    for (const s of [otherLead, member, outsider, portal]) {
      expect(await plan(projectId, s)).toEqual([]);
      expect(await as(s, (tx) => getBillingItem(tx, part))).toBeNull();
    }
    expect((await as(portal, (tx) => portalProjects(tx))).length).toBeGreaterThan(0);
  });

  it('lets only those who write invoices bill it', async () => {
    for (const s of [lead, otherLead, member, outsider])
      await expect(bill(part, s)).rejects.toMatchObject({ code: 'billing_item_not_found' });
    // Finance bills it and takes it back; an admin bills it again.
    expect(await cancel(await bill(part, finance), finance)).toBe('deleted');
    const id = await bill(part, admin);
    expect(await as(lead, (tx) => getInvoice(tx, id))).not.toBeNull();
    expect(await as(member, (tx) => getInvoice(tx, id))).toBeNull();
  });

  it('starts projects only for those who can create them', async () => {
    const fresh = await quoteWith(DEFAULT_SCHEDULE);
    await expect(start({ quoteId: fresh }, member)).rejects.toMatchObject({
      code: 'quote_not_found',
    });
    await expect(start({ quoteId: fresh }, finance)).rejects.toMatchObject({ code: 'no_access' });
    // A lead starts the ones they lead, plan included, though they can't bill it.
    const id = await start({ quoteId: fresh }, otherLead);
    expect(await plan(id, otherLead)).toHaveLength(2);
  });

  it('is closed to other workspaces', async () => {
    const fresh = await quoteWith(DEFAULT_SCHEDULE);
    expect(await as(outsider, (tx) => projectStart(tx, { quoteId: fresh }))).toBeNull();
    expect(await as(outsider, (tx) => projectForQuote(tx, quoteId))).toBeNull();
    expect(await as(outsider, (tx) => tx.select().from(billingItems))).toEqual([]);
    await expect(
      as(outsider, (tx) =>
        createProject(tx, theirWs, { quoteId: fresh, name: 'Example Taken' }, outsider.userId),
      ),
    ).rejects.toMatchObject({ code: 'quote_not_found' });
    const [mine] = await plan(projectId);
    await expect(
      as(outsider, (tx) =>
        tx.insert(billingItems).values({
          workspaceId: ws,
          projectId,
          quoteId,
          position: 9,
          label: 'Extra',
          percentBp: 1,
          dueKind: 'signing',
          currency: 'INR',
          amountMinor: 1n,
          lines: [],
        }),
      ),
    ).rejects.toMatchObject(pgError(/row-level security/));
    const changed = await as(outsider, (tx) =>
      tx
        .update(billingItems)
        .set({ invoiceId: null })
        .where(eq(billingItems.id, mine!.id))
        .returning({ id: billingItems.id }),
    );
    expect(changed).toEqual([]);
    // Their own client can't hang off our quote, even in their own workspace.
    const theirs = await as(outsider, (tx) =>
      createClient(tx, theirWs, { name: 'Example Theirs' }, outsider.userId),
    );
    await expect(
      as(outsider, (tx) =>
        tx.insert(projects).values({
          workspaceId: theirWs,
          clientId: theirs,
          quoteId: fresh,
          name: 'Example Taken',
          currency: 'INR',
          templateName: 'Blank',
        }),
      ),
    ).rejects.toMatchObject(pgError(/project_mismatch/));
  });

  it('is in the workspace export', async () => {
    const data = await as(owner, (tx) => exportWorkspace(tx, ws, owner.userId));
    expect(data.tables.billing_items!.length).toBeGreaterThan(5);
    expect(data.tables.billing_items![0]).toHaveProperty('amount_minor');
  });
});
