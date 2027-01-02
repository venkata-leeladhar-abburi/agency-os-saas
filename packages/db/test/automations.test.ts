// The automations against a real Postgres: events written with the change, each run once, steps
// that wait, retries, the timed ones, and a deal from signing to paid (M18).
import { randomBytes } from 'node:crypto';
import { AUTOMATIONS, type AutomationKey, type AutomationMode } from '@agency-os/core';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { acceptInvitation, createWorkspace, inviteMember } from '../src/accounts';
import {
  approveStep,
  automationOffers,
  dismissStep,
  emitMorningEvents,
  emitTimedEvents,
  keepAsking,
  listAutomationSettings,
  readySteps,
  refreshSteps,
  runEvents,
  setAutomationMode,
  workspacesWithEvents,
} from '../src/automations';
import { withService, withUser, type Session } from '../src/client';
import { claimPortalAccess, createClient, getClient, invitePortalContact } from '../src/clients';
import { queueEmails, sendDueEmails } from '../src/email';
import {
  createInvoiceFromBillingItem,
  issueInvoice,
  listBillingItems,
  recordPayment,
} from '../src/invoices';
import { createLead, getLead } from '../src/leads';
import { exportWorkspace } from '../src/platform';
import {
  createProject,
  decideGateAsClient,
  getProject,
  listProjects,
  requestGateApproval,
  setChecklistItem,
  startPhase,
} from '../src/projects';
import {
  createProposal,
  createQuote,
  declineProposal,
  requestSigningCode,
  sendProposal,
  signProposal,
  viewProposal,
} from '../src/sales-docs';
import { automationRuns, automationSettings, events } from '../src/schema';
import { createTestDb, type TestDb } from './db';

let t: TestDb;
let owner: Session;
let admin: Session;
let lead: Session;
let otherLead: Session;
let finance: Session;
let outsider: Session;
let portal: Session;
let ws: string;
let theirWs: string;
let clientId: string;

const SECRET = randomBytes(32).toString('hex');
const DAY = 86_400_000;
const as = <T>(s: Session, fn: Parameters<typeof withUser<T>>[2]) => withUser(t.db, s, fn);
const ago = (days: number) => new Date(Date.now() - days * DAY);
const run = (limit?: number) => runEvents(t.db, ws, { limit });
const ready = (s = owner) => as(s, (tx) => readySteps(tx, ws));
const readyKeys = async (s = owner) => (await ready(s)).map((r) => r.automation).sort();
const step = async (key: AutomationKey) => (await ready()).find((r) => r.automation === key)!;
const approve = (id: string, s = owner, message?: string) =>
  approveStep(t.db, s, ws, id, { message });
const set = (key: AutomationKey, mode: AutomationMode, s = owner) =>
  as(s, (tx) => setAutomationMode(tx, ws, key, mode, s.userId));
const project = async (id: string) => (await as(owner, (tx) => getProject(tx, id)))!;
const history = (type: string, id: string) =>
  t.admin`select kind, actor_id, meta from activities
    where subject_type = ${type} and subject_id = ${id} order by created_at, id`;

async function proposal({ sentAt = new Date(), email = 'client@acme.example' } = {}) {
  const quoteId = await as(owner, (tx) =>
    createQuote(
      tx,
      ws,
      {
        clientId,
        title: 'Example website',
        items: [
          {
            description: 'Website design',
            sacCode: '998314',
            quantity: 1,
            rateMinor: 10_000_000n,
            taxRateBp: 1800,
          },
        ],
        paymentSchedule: [
          { label: 'Advance', percentBp: 4000, due: { kind: 'signing' } },
          { label: 'Scope approved', percentBp: 3000, due: { kind: 'phase', phase: 'Define' } },
          { label: 'Balance', percentBp: 3000, due: { kind: 'phase', phase: 'Launch' } },
        ],
      },
      owner.userId,
    ),
  );
  const id = await as(owner, (tx) => createProposal(tx, ws, { quoteId }, owner.userId));
  const { token } = await as(owner, (tx) =>
    sendProposal(tx, id, owner.userId, sentAt, { secret: SECRET, email }),
  );
  return { id, token };
}

async function sign(token: string) {
  const email = 'client@acme.example';
  const { code } = await requestSigningCode(t.db, token, email);
  await signProposal(t.db, token, { name: 'Example Priya', email, code });
}

const projectOf = async (proposalId: string) =>
  (await as(owner, (tx) => listProjects(tx, ws))).find((p) => p.proposalId === proposalId);

/** A project led by `lead`, with its first phase under way. */
async function ledProject() {
  const id = await as(owner, (tx) =>
    createProject(
      tx,
      ws,
      { clientId, name: 'Example app', leadMemberId: lead.userId },
      owner.userId,
    ),
  );
  const phases = (await project(id)).phases;
  await as(owner, (tx) => startPhase(tx, phases[0]!.id));
  return { id, phases, gateId: phases[0]!.gate!.id };
}

const finish = async (items: { id: string }[], s = lead) => {
  for (const i of items) await as(s, (tx) => setChecklistItem(tx, i.id, true, s.userId));
};

beforeAll(async () => {
  t = await createTestDb();
  const user = async (email: string) => ({ userId: await t.createUser(email), email });
  owner = await user('kiran@onestop.in');
  admin = await user('divya@onestop.in');
  lead = await user('ravi@onestop.in');
  otherLead = await user('neha@onestop.in');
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
        contact: { name: 'Example Priya', email: portal.email! },
      },
      owner.userId,
    ),
  );
}, 60_000);

afterAll(async () => {
  await t?.drop();
});

beforeEach(async () => {
  await t.admin`delete from automation_runs`;
  await t.admin`delete from events`;
  await t.admin`delete from automation_settings`;
  await t.admin`delete from email_outbox`;
  await t.admin`update workspaces set plan = 'enterprise' where id = ${ws}`;
  await t.admin`update client_contacts set portal_invited_at = null, user_id = null`;
});

describe('signing to paid', () => {
  it('starts the project, readies the invoice and the invite, and follows the money', async () => {
    const p = await proposal();
    await viewProposal(t.db, p.token);
    await sign(p.token);
    expect(await workspacesWithEvents(t.db)).toEqual([ws]);
    expect(await run()).toMatchObject({ done: 1, waiting: 2, failed: 0 });
    expect(await workspacesWithEvents(t.db)).toEqual([]);

    const started = (await projectOf(p.id))!;
    expect(started).toMatchObject({
      name: 'Example website',
      clientId,
      budgetMinor: 10_000_000n,
      leadMemberId: owner.userId,
    });
    expect(started.startOn! < started.dueOn!).toBe(true);
    expect(await readyKeys()).toEqual(['advance_invoice', 'portal_invite']);
    expect((await step('advance_invoice')).prepared).toMatchObject({
      title: '₹47,200.00 invoice for Example Acme Labs',
      detail: 'Advance · Example website. Example Acme Labs signed the proposal.',
      approve: 'Create draft',
    });

    // The proposal's activity says what happened by itself, and nobody is shown doing it.
    const own = (await history('proposal', p.id)).find((a) => a.kind === 'automation')!;
    expect(own.actor_id).toBeNull();
    expect(own.meta).toMatchObject({
      automation: 'project_from_proposal',
      text: 'created the project “Example website”. Example Acme Labs signed the proposal',
      href: `/projects/${started.id}`,
    });
    expect((await history('project', started.id))[0]).toMatchObject({
      kind: 'created',
      actor_id: null,
      meta: { automation: 'project_from_proposal' },
    });

    // Approved: a draft, made as the person who approved it.
    const made = await approve((await step('advance_invoice')).id, finance);
    expect(made).toMatchObject({ status: 'done', href: expect.stringMatching(/^\/invoices\//) });
    const invoiceId = (made as { href: string }).href.split('/')[2]!;
    const [invoice] =
      await t.admin`select status, created_by from invoices where id = ${invoiceId}`;
    expect(invoice).toEqual({ status: 'draft', created_by: finance.userId });
    await approve((await step('portal_invite')).id);
    expect(
      (await as(owner, (tx) => getClient(tx, clientId)))!.contacts[0]!.portalInvitedAt,
    ).not.toBeNull();
    const [email] = await t.admin`select kind, to_email from email_outbox
      where kind = 'portal.invited'`;
    expect(email).toMatchObject({ to_email: 'client@acme.example' });
    expect(await ready()).toEqual([]);

    // Paid: the first open phase starts and the team hears.
    await as(finance, (tx) => issueInvoice(tx, invoiceId, finance.userId, { secret: SECRET }));
    await as(finance, (tx) =>
      recordPayment(
        tx,
        invoiceId,
        { amountMinor: 4_720_000n, receivedOn: '2026-10-26', method: 'upi' },
        finance.userId,
      ),
    );
    expect(await run()).toMatchObject({ done: 1, waiting: 0, failed: 0 });
    let phases = (await project(started.id)).phases;
    expect(phases.map((x) => x.status).slice(0, 3)).toEqual(['done', 'in_progress', 'not_started']);
    const [told] = await t.admin`select payload from notifications
      where kind = 'automation.update' and user_id = ${owner.userId} order by created_at desc`;
    expect(told!.payload).toMatchObject({
      title: 'Discover has started',
      href: `/projects/${started.id}`,
    });

    // The client approves a phase: the next one starts and that phase's invoice is ready.
    await as(portal, (tx) => claimPortalAccess(tx));
    const define = phases[2]!;
    await as(owner, (tx) => startPhase(tx, define.id));
    await as(owner, (tx) => requestGateApproval(tx, define.gate!.id));
    await as(portal, (tx) => decideGateAsClient(tx, define.gate!.id, true));
    expect(await run()).toMatchObject({ done: 1, waiting: 1, failed: 0 });
    phases = (await project(started.id)).phases;
    expect(phases[2]!.status).toBe('done');
    expect(phases[3]!.status).toBe('in_progress');
    expect((await step('phase_invoice')).prepared.detail).toBe(
      'Scope approved · Example website. Example Priya approved Define.',
    );
  });

  it('drafts the invoice by itself when it is set to', async () => {
    await set('advance_invoice', 'do');
    await set('portal_invite', 'off');
    const p = await proposal();
    await sign(p.token);
    expect(await run()).toMatchObject({ done: 2, waiting: 0, failed: 0 });
    const parts = await as(owner, async (tx) =>
      listBillingItems(tx, [(await listProjects(tx, ws)).find((x) => x.proposalId === p.id)!.id]),
    );
    expect(parts[0]).toMatchObject({ label: 'Advance', invoiceStatus: 'draft' });
  });
});

describe('only once', () => {
  it('does nothing more when the same event is run again', async () => {
    const p = await proposal();
    await sign(p.token);
    await run();
    const before = await t.admin`select id, status from automation_runs order by id`;
    await t.admin`update events set processed_at = null, attempts = 0`;
    expect(await run()).toMatchObject({ done: 0, waiting: 0, failed: 0 });
    expect(await t.admin`select id, status from automation_runs order by id`).toEqual(before);
    expect(
      (await as(owner, (tx) => listProjects(tx, ws))).filter((x) => x.proposalId === p.id),
    ).toHaveLength(1);
  });

  it('shares the work between two runners without doing any of it twice', async () => {
    const all = await Promise.all([proposal(), proposal(), proposal()]);
    for (const p of all) await sign(p.token);
    const totals = await Promise.all([run(), run(), run()]);
    expect(totals.reduce((n, x) => n + x.done, 0)).toBe(3);
    const rows = await t.admin`select proposal_id, count(*)::int as n from projects
      where proposal_id in ${t.admin(all.map((p) => p.id))} group by 1`;
    expect(rows.map((r) => r.n)).toEqual([1, 1, 1]);
    const runs = await t.admin`select automation, count(*)::int as n from automation_runs
      group by 1 order by 1`;
    expect(runs).toEqual([
      { automation: 'advance_invoice', n: 3 },
      { automation: 'portal_invite', n: 3 },
      { automation: 'project_from_proposal', n: 3 },
    ]);
  });

  it('asks once for a checklist that is reopened and finished again', async () => {
    const { phases } = await ledProject();
    await finish(phases[0]!.checklist);
    await run();
    const last = phases[0]!.checklist.at(-1)!;
    await as(lead, (tx) => setChecklistItem(tx, last.id, false, lead.userId));
    await as(lead, (tx) => setChecklistItem(tx, last.id, true, lead.userId));
    await run();
    expect(await readyKeys()).toEqual(['signoff_request']);
  });

  it('lets one person decide a step', async () => {
    const p = await proposal();
    await sign(p.token);
    await run();
    const { id } = await step('advance_invoice');
    const both = await Promise.allSettled([approve(id), approve(id, finance)]);
    expect(both.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(both.find((r) => r.status === 'rejected')).toMatchObject({
      reason: { code: 'step_decided' },
    });
  });
});

describe('the setting', () => {
  it('counts when the event runs, not when it happened', async () => {
    const p = await proposal();
    await sign(p.token);
    await set('project_from_proposal', 'off', admin);
    await set('portal_invite', 'off', admin);
    expect(await run()).toMatchObject({ done: 0, waiting: 0, failed: 0 });
    expect(await projectOf(p.id)).toBeUndefined();
  });

  it('closes what waits when it is switched off', async () => {
    const p = await proposal();
    await sign(p.token);
    await run();
    await set('portal_invite', 'off');
    expect(await refreshSteps(t.db, ws)).toEqual({ closed: 1 });
    expect(await readyKeys()).toEqual(['advance_invoice']);
    const [closed] = await t.admin`select status, result, decided_by from automation_runs
      where automation = 'portal_invite'`;
    expect(closed).toEqual({
      status: 'dismissed',
      result: { reason: 'This automation is off.' },
      decided_by: null,
    });
  });

  it('is changed by owners and admins, and written in the audit log', async () => {
    await set('lead_follow_up', 'ask', admin);
    for (const s of [lead, finance])
      await expect(set('lead_follow_up', 'off', s)).rejects.toMatchObject({ code: 'no_access' });
    await expect(set('lead_follow_up', 'off', outsider)).rejects.toMatchObject({
      code: 'no_access',
    });
    await expect(
      as(finance, (tx) =>
        tx.insert(automationSettings).values({
          workspaceId: ws,
          automation: 'next_phase',
          mode: 'off',
          changedBy: finance.userId,
        }),
      ),
    ).rejects.toThrow();
    // Everyone in the workspace may read them: a record says what happens next.
    const read = await as(lead, (tx) => listAutomationSettings(tx, ws));
    expect(read.find((s) => s.key === 'lead_follow_up')!.mode).toBe('ask');
    expect(read.find((s) => s.key === 'next_phase')!.mode).toBe(AUTOMATIONS.next_phase.default);
    const [entry] = await t.admin`select changes from audit_log where action = 'automation.changed'
      order by created_at desc limit 1`;
    expect(entry!.changes).toMatchObject({ detail: 'Do it to Ask me first' });
  });
});

describe('who sees and decides a step', () => {
  it('shows it to people who could do it by hand, and to nobody else', async () => {
    const { phases } = await ledProject();
    await finish(phases[0]!.checklist);
    const p = await proposal();
    await sign(p.token);
    await run();
    expect(await readyKeys(lead)).toEqual(['signoff_request']);
    expect(await readyKeys(otherLead)).toEqual([]);
    expect(await readyKeys(finance)).toEqual(['advance_invoice']);
    expect(await readyKeys(outsider)).toEqual([]);

    const invoice = await step('advance_invoice');
    for (const s of [lead, outsider]) {
      await expect(approve(invoice.id, s)).rejects.toMatchObject({ code: 'step_not_found' });
      await expect(dismissStep(t.db, s, ws, invoice.id)).rejects.toMatchObject({
        code: 'step_not_found',
      });
    }
    await expect(approveStep(t.db, outsider, theirWs, invoice.id)).rejects.toMatchObject({
      code: 'step_not_found',
    });
    expect((await step('advance_invoice')).status).toBe('waiting');

    // The lead asks, in their own words.
    const signoff = await step('signoff_request');
    await approve(signoff.id, lead, 'Please look at the recap first.');
    const gate = (await project(signoff.subjectId)).phases[0]!.gate!;
    expect(gate).toMatchObject({
      status: 'waiting',
      requestMessage: 'Please look at the recap first.',
      requestedBy: lead.userId,
    });
    const [email] = await t.admin`select payload from email_outbox where kind = 'gate.requested'`;
    expect(email!.payload.message).toBe('Please look at the recap first.');
    const [saved] = await t.admin`select edited, decided_by, status from automation_runs
      where id = ${signoff.id}`;
    expect(saved).toEqual({ edited: true, decided_by: lead.userId, status: 'done' });
  });

  it('runs as someone who may, when the person responsible has gone', async () => {
    const { id, phases, gateId } = await ledProject();
    await as(lead, (tx) => requestGateApproval(tx, gateId));
    await t.admin`update memberships set role = 'member' where user_id = ${lead.userId}`;
    try {
      const contact = (await as(owner, (tx) => getClient(tx, clientId)))!.contacts[0]!;
      await as(owner, (tx) => invitePortalContact(tx, contact.id, owner.userId));
      await as(portal, (tx) => claimPortalAccess(tx));
      await as(portal, (tx) => decideGateAsClient(tx, gateId, true));
      expect(await run()).toMatchObject({ done: 1, failed: 0 });
      expect((await project(id)).phases[1]!.status).toBe('in_progress');
      expect(phases[1]!.status).toBe('not_started');
    } finally {
      await t.admin`update memberships set role = 'project_lead' where user_id = ${lead.userId}`;
    }
  });

  it('keeps every workspace’s events, settings and runs to itself', async () => {
    const p = await proposal();
    await sign(p.token);
    await run();
    await set('next_phase', 'ask');
    for (const table of [events, automationSettings, automationRuns]) {
      expect((await as(owner, (tx) => tx.select().from(table))).length).toBeGreaterThan(0);
      expect(await as(outsider, (tx) => tx.select().from(table))).toEqual([]);
    }
    expect(await as(finance, (tx) => tx.select().from(events))).toEqual([]);
    expect(await runEvents(t.db, theirWs)).toMatchObject({ events: 0 });

    // Members never write events or runs, and a run can't point into another workspace.
    await expect(
      as(owner, (tx) =>
        tx.insert(events).values({
          workspaceId: ws,
          kind: 'proposal.signed',
          subjectType: 'proposal',
          subjectId: p.id,
        }),
      ),
    ).rejects.toThrow();
    const { id } = await step('advance_invoice');
    await expect(
      as(owner, (tx) =>
        tx.update(automationRuns).set({ status: 'done' }).where(eq(automationRuns.id, id)),
      ),
    ).rejects.toThrow();
    await expect(
      t.admin`update automation_runs set workspace_id = ${theirWs} where id = ${id}`,
    ).rejects.toThrow(/project_mismatch|workspace_fixed/);
    await expect(
      as(owner, (tx) => tx.execute(`select emit_event('${ws}', 'x', 'y', '${p.id}')`)),
    ).rejects.toThrow();
  });
});

describe('when the record changed since', () => {
  it('closes the step and says why, when it is approved', async () => {
    const p = await proposal();
    await sign(p.token);
    await run();
    const waiting = await step('advance_invoice');
    const [part] = await as(owner, async (tx) => listBillingItems(tx, [waiting.subjectId]));
    await as(owner, (tx) =>
      createInvoiceFromBillingItem(tx, ws, part!.id, { dueOn: '2027-01-30' }, owner.userId),
    );
    expect(await approve(waiting.id)).toEqual({
      status: 'closed',
      reason: 'Everything due here already has an invoice.',
    });
    expect(await readyKeys()).toEqual(['portal_invite']);
  });

  it('nudges nobody who has declined', async () => {
    const p = await proposal({ sentAt: ago(5) });
    await viewProposal(t.db, p.token, {}, ago(4));
    await emitTimedEvents(t.db, ws);
    await run();
    const nudge = await step('proposal_nudge');
    await declineProposal(t.db, p.token, 'Budget moved');
    expect(await refreshSteps(t.db, ws)).toEqual({ closed: 1 });
    await expect(approve(nudge.id)).rejects.toMatchObject({ code: 'step_decided' });
    expect(await t.admin`select 1 from email_outbox where kind = 'proposal.nudge'`).toHaveLength(0);
  });

  it('says the new amount when the facts moved', async () => {
    const p = await proposal();
    await sign(p.token);
    await run();
    await t.admin`update clients set name = 'Example Acme Studio' where id = ${clientId}`;
    try {
      await refreshSteps(t.db, ws);
      expect((await step('advance_invoice')).prepared.title).toBe(
        '₹47,200.00 invoice for Example Acme Studio',
      );
    } finally {
      await t.admin`update clients set name = 'Example Acme Labs' where id = ${clientId}`;
    }
  });
});

describe('when it goes wrong', () => {
  it('tries three more times, then shows it with the reason, and can be approved after', async () => {
    await set('portal_invite', 'do');
    await set('project_from_proposal', 'off');
    const p = await proposal();
    await sign(p.token);
    await t.admin`update workspaces set plan = 'free' where id = ${ws}`;
    const other = await as(owner, (tx) =>
      createClient(
        tx,
        ws,
        { name: 'Example Kite', contact: { name: 'Example Kiran', email: 'k@kite.example' } },
        owner.userId,
      ),
    );
    await t.admin`update client_contacts set portal_invited_at = now() where client_id = ${other}`;
    try {
      let now = new Date();
      for (let i = 0; i < 3; i++) {
        expect(await runEvents(t.db, ws, { now })).toMatchObject({ failed: 0, done: 0 });
        expect(await ready()).toEqual([]);
        // Not before its time.
        expect(await runEvents(t.db, ws, { now })).toMatchObject({ events: 0 });
        now = new Date(now.getTime() + 31 * 60_000);
      }
      expect(await runEvents(t.db, ws, { now })).toMatchObject({ failed: 1 });
      const failed = await step('portal_invite');
      expect(failed).toMatchObject({
        status: 'failed',
        prepared: { title: 'Invite Example Acme Labs to the portal' },
        result: { reason: expect.stringMatching(/Your Free plan includes 1 client/) },
      });
      expect(await runEvents(t.db, ws, { now })).toMatchObject({ events: 0 });
      // The plan's limit holds for a person too, and the step stays.
      await expect(approve(failed.id)).rejects.toMatchObject({ code: 'plan_limit' });
      expect((await step('portal_invite')).status).toBe('failed');
      await t.admin`update workspaces set plan = 'growth' where id = ${ws}`;
      expect(await approve(failed.id)).toMatchObject({ status: 'done' });
    } finally {
      await t.admin`update workspaces set plan = 'enterprise' where id = ${ws}`;
      await t.admin`update client_contacts set portal_invited_at = null`;
    }
  });

  it('does the event’s other automation, and only the failed one again', async () => {
    await set('portal_invite', 'do');
    const p = await proposal();
    await sign(p.token);
    await t.admin`update workspaces set plan = 'free' where id = ${ws}`;
    await t.admin`update client_contacts set portal_invited_at = now()
      where client_id <> ${clientId}`;
    expect(await run()).toMatchObject({ done: 1, failed: 0 });
    await t.admin`update workspaces set plan = 'enterprise' where id = ${ws}`;
    const later = new Date(Date.now() + 2 * 60_000);
    expect(await runEvents(t.db, ws, { now: later })).toMatchObject({ done: 1 });
    expect(await t.admin`select 1 from projects where proposal_id = ${p.id}`).toHaveLength(1);
  });
});

describe('the timed ones', () => {
  const leadAt = async (days: number, tz = 'Asia/Kolkata') => {
    await t.admin`update workspaces set time_zone = ${tz} where id = ${ws}`;
    const id = await as(owner, (tx) =>
      createLead(
        tx,
        ws,
        { name: 'Example Orbit', email: 'hi@orbit.example', ownerId: owner.userId },
        owner.userId,
      ),
    );
    await t.admin`update leads set next_follow_up_at = null, created_at = ${ago(days)} where id = ${id}`;
    await t.admin`update activities set created_at = ${ago(days)} where subject_id = ${id}`;
    return id;
  };

  it('sets a follow-up for a quiet lead, once', async () => {
    await t.admin`update leads set next_follow_up_at = now()`;
    const id = await leadAt(8);
    const fresh = await leadAt(2);
    expect(await emitTimedEvents(t.db, ws)).toBe(1);
    expect(await emitTimedEvents(t.db, ws)).toBe(0);
    expect(await run()).toMatchObject({ done: 1 });
    expect((await as(owner, (tx) => getLead(tx, id)))!.nextFollowUpAt).not.toBeNull();
    expect((await as(owner, (tx) => getLead(tx, fresh)))!.nextFollowUpAt).toBeNull();
    const rows = await history('lead', id);
    expect(rows.filter((a) => a.kind === 'follow_up_set').map((a) => a.actor_id)).toEqual([null]);
    expect(rows.at(-1)).toMatchObject({ kind: 'automation', actor_id: null });
  });

  it('counts days on the workspace’s calendar, in its own morning', async () => {
    await t.admin`update leads set next_follow_up_at = now()`;
    const id = await leadAt(1, 'America/Los_Angeles');
    // Added on 2 Nov at 20:00 in Los Angeles, which is already 3 Nov in India.
    await t.admin`update leads set created_at = '2026-11-03T04:00:00Z' where id = ${id}`;
    await t.admin`update activities set created_at = '2026-11-03T04:00:00Z' where subject_id = ${id}`;
    const emit = (at: string) => emitMorningEvents(t.db, ws, new Date(at));
    try {
      expect(await emit('2026-11-08T16:10:00Z')).toBe(0); // 8 Nov, 08:10: six days
      expect(await emit('2026-11-09T02:30:00Z')).toBe(0); // India's morning, not theirs
      expect(await emit('2026-11-09T17:10:00Z')).toBe(0); // 9 Nov, 09:10: the hour has passed
      expect(await emit('2026-11-09T16:10:00Z')).toBe(1); // 9 Nov, 08:10
      expect(await emit('2026-11-09T16:40:00Z')).toBe(0);
    } finally {
      await t.admin`update workspaces set time_zone = 'Asia/Kolkata' where id = ${ws}`;
    }
  });

  it('prepares a nudge and a last reminder, and tells the sender about the last one', async () => {
    const p = await proposal({ sentAt: ago(12) });
    await viewProposal(t.db, p.token, {}, ago(11));
    await emitTimedEvents(t.db, ws);
    expect(await run()).toMatchObject({ waiting: 2 });
    const [told] = await t.admin`select payload from notifications where kind = 'automation.update'
      order by created_at desc limit 1`;
    expect(told!.payload).toMatchObject({
      title: 'Remind Example Acme Labs before the proposal expires',
      detail: 'Ready for you in Today',
    });
    await approve((await step('proposal_nudge')).id, owner, 'A word from us.');
    const [email] = await t.admin`select to_email, payload from email_outbox
      where kind = 'proposal.nudge'`;
    expect(email).toMatchObject({
      to_email: 'client@acme.example',
      payload: { proposalId: p.id, message: 'A word from us.', audience: 'client' },
    });
  });

  it('reminds the client after 3 days and tells the lead after 5, until they answer', async () => {
    const { id, gateId } = await ledProject();
    await as(lead, (tx) => requestGateApproval(tx, gateId));
    const waited = (days: number) =>
      t.admin.begin(async (sql) => {
        await sql`select set_config('app.gate_decision', 'on', true)`;
        await sql`update gates set requested_at = ${ago(days)} where id = ${gateId}`;
      });
    await waited(3);
    await emitTimedEvents(t.db, ws);
    expect(await run()).toMatchObject({ done: 1 });
    expect(await t.admin`select to_email from email_outbox where kind = 'gate.reminder'`).toEqual([
      { to_email: 'client@acme.example' },
    ]);
    await waited(5);
    await t.admin`delete from events`;
    await emitTimedEvents(t.db, ws);
    await run();
    const [told] = await t.admin`select user_id, payload from notifications
      where kind = 'automation.update' and user_id = ${lead.userId} order by created_at desc`;
    expect(told).toMatchObject({
      payload: { href: `/projects/${id}`, detail: 'Example app · waiting for 5 days' },
    });
  });
});

describe('messages to clients', () => {
  it('go out in their day, and one a day', async () => {
    const queue = (kind: string, n: number) =>
      withService(t.db, ws, (tx) =>
        queueEmails(tx, ws, [
          {
            kind,
            toEmail: 'client@acme.example',
            audience: 'client',
            payload: { timeZone: 'Asia/Kolkata' },
            dedupeKey: `${kind}:${n}`,
          },
        ]),
      );
    await queue('proposal.nudge', 1);
    await queue('gate.reminder', 2);
    await queue('portal.invited', 3);
    const sent: string[] = [];
    const send = (at: string) =>
      sendDueEmails(
        t.db,
        ws,
        async (row) => {
          sent.push(row.kind);
          return { status: 'sent', providerId: null };
        },
        { now: new Date(at) },
      );
    await t.admin`update email_outbox set next_attempt_at = '2027-01-01'`;
    await send('2030-01-07T15:00:00Z'); // 20:30 in India: only what they asked for
    expect(sent).toEqual(['portal.invited']);
    await send('2030-01-08T03:30:00Z'); // 09:00
    expect(sent).toEqual(['portal.invited', 'proposal.nudge']);
    await send('2030-01-08T09:00:00Z');
    expect(sent).toHaveLength(2);
    await send('2030-01-09T03:30:00Z');
    expect(sent.at(-1)).toBe('gate.reminder');
  });
});

describe('offering to stop asking', () => {
  const approveOne = async () => {
    const p = await proposal();
    await sign(p.token);
    await run();
    await approve((await step('advance_invoice')).id);
    await t.admin`update automation_runs set status = 'dismissed' where status = 'waiting'`;
  };
  const offers = (s = owner) => as(s, (tx) => automationOffers(tx, ws));

  it('comes after five approvals in a row, waits again when declined, and never switches', async () => {
    for (let i = 0; i < 4; i++) await approveOne();
    expect(await offers()).toEqual([]);
    await approveOne();
    expect(await offers()).toEqual(['advance_invoice']);
    expect(
      (await as(owner, (tx) => listAutomationSettings(tx, ws))).find(
        (s) => s.key === 'advance_invoice',
      ),
    ).toMatchObject({ mode: 'ask', lastRanAt: expect.any(Date) });
    await expect(
      as(finance, (tx) => keepAsking(tx, ws, 'advance_invoice', finance.userId)),
    ).rejects.toMatchObject({ code: 'no_access' });
    await as(owner, (tx) => keepAsking(tx, ws, 'advance_invoice', owner.userId));
    expect(await offers()).toEqual([]);
  }, 60_000);
});

it('goes in the workspace’s export', async () => {
  const p = await proposal();
  await sign(p.token);
  await run();
  await set('next_phase', 'ask');
  const { tables } = await as(owner, (tx) => exportWorkspace(tx, ws, owner.userId));
  expect(tables.events!.length).toBeGreaterThan(0);
  expect(tables.automation_settings).toHaveLength(1);
  expect(tables.automation_runs!.length).toBeGreaterThan(0);
});
