// What the database keeps true whoever asks (migration 0033), for statements a member could send
// straight to it: references stay in the workspace, only payments mark an invoice paid, only a
// signature signs a proposal, only owners decide who owns. The shim gives the same default grants
// as a hosted project.
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  acceptInvitation,
  changeRole,
  createWorkspace,
  inviteMember,
  listMembers,
  removeMember,
  revokeInvitation,
} from '../src/accounts';
import { withUser, type Session, type Tx } from '../src/client';
import { createClient } from '../src/clients';
import { createInvoice, issueInvoice, recordPayment } from '../src/invoices';
import { createProject } from '../src/projects';
import { createProposal, createQuote, sendProposal } from '../src/sales-docs';
import { invitations, memberships } from '../src/schema';
import { createTestDb, type TestDb } from './db';

const SECRET = 's'.repeat(40);
let t: TestDb;
let ownerA: Session, adminA: Session, financeA: Session, ownerB: Session;
let a: string, b: string, clientA: string, clientB: string;

const as = <T>(s: Session, fn: (tx: Tx) => Promise<T>) => withUser(t.db, s, fn);
const refused = (message: string | RegExp) => ({
  cause: expect.objectContaining({
    message: typeof message === 'string' ? message : expect.stringMatching(message),
  }),
});
const line = { description: 'Work', quantity: 1, rateMinor: 100_000n, taxRateBp: 0 };
const user = async (email: string): Promise<Session> => ({
  userId: await t.createUser(email),
  email,
});

beforeAll(async () => {
  t = await createTestDb();
  [ownerA, adminA, financeA, ownerB] = [
    await user('owner@a.example'),
    await user('admin@a.example'),
    await user('finance@a.example'),
    await user('owner@b.example'),
  ];
  a = await as(ownerA, (tx) => createWorkspace(tx, { name: 'Example Alpha' }));
  b = await as(ownerB, (tx) => createWorkspace(tx, { name: 'Example Beta' }));
  await t.admin`update workspaces set plan = 'growth'`;
  for (const [s, role] of [
    [adminA, 'admin'],
    [financeA, 'finance'],
  ] as const) {
    const { token } = await as(ownerA, (tx) =>
      inviteMember(tx, { workspaceId: a, email: s.email!, role, invitedBy: ownerA.userId }),
    );
    await as(s, (tx) => acceptInvitation(tx, token));
  }
  clientA = await as(ownerA, (tx) => createClient(tx, a, { name: 'Example Kite' }, ownerA.userId));
  clientB = await as(ownerB, (tx) => createClient(tx, b, { name: 'Example Loom' }, ownerB.userId));
});
afterAll(() => t?.drop());

describe('the catalogue: every table and function follows the rules', () => {
  it('checks the workspace of every reference between workspace records', async () => {
    const missing = await t.admin<{ ref: string }[]>`
      select c.conrelid::regclass || '.' || a.attname as ref
      from pg_constraint c
      join pg_class r on r.oid = c.confrelid
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey) and a.attname <> 'workspace_id'
      where c.contype = 'f' and c.connamespace = 'public'::regnamespace
        and exists (select 1 from pg_attribute x where x.attrelid = c.conrelid and x.attname = 'workspace_id')
        and exists (select 1 from pg_attribute x where x.attrelid = c.confrelid and x.attname = 'workspace_id')
        and not exists (
          select 1 from pg_trigger tg join pg_proc p on p.oid = tg.tgfoid
          where tg.tgrelid = c.conrelid and p.proname = 'same_workspace' and tg.tgenabled <> 'D'
            and position(a.attname || '\\000' || r.relname || '\\000' in encode(tg.tgargs, 'escape')) > 0)`;
    expect(missing.map((m) => m.ref)).toEqual([]);
  });

  it('has row-level security on, and forced, for every table', async () => {
    const open = await t.admin`select relname from pg_class
      where relnamespace = 'public'::regnamespace and relkind in ('r', 'p')
        and relname <> '__drizzle_migrations' and not (relrowsecurity and relforcerowsecurity)`;
    expect(open.map((r) => r.relname)).toEqual([]);
  });

  it('lets a visitor run only the three public link lookups, and read no table', async () => {
    const functions = await t.admin`select p.proname from pg_proc p
      where p.pronamespace = 'public'::regnamespace and p.prosecdef
        and has_function_privilege('anon', p.oid, 'execute') order by 1`;
    expect(functions.map((f) => f.proname)).toEqual([
      'enquiry_form_workspace',
      'invoice_link_workspace',
      'proposal_link_workspace',
    ]);
    const tables = await t.admin`select c.relname from pg_class c, aclexplode(c.relacl) g
      where c.relnamespace = 'public'::regnamespace and g.grantee in (0, 'anon'::regrole)`;
    expect(tables).toHaveLength(0);
  });

  it('keeps internal and trigger functions away from members', async () => {
    const rows = await t.admin`select p.proname from pg_proc p
      where p.pronamespace = 'public'::regnamespace and p.prosecdef
        and has_function_privilege('authenticated', p.oid, 'execute')
        and (p.prorettype = 'trigger'::regtype or p.proname in ('apply_gate_decision', 'log_gate_event',
          'user_emails', 'active_workspace_ids', 'workspaces_with_email_due'))`;
    expect(rows).toHaveLength(0);
    const truncate =
      await t.admin`select relname from pg_class where relnamespace = 'public'::regnamespace
      and relkind = 'r' and has_table_privilege('authenticated', oid, 'truncate')`;
    expect(truncate).toHaveLength(0);
  });
});

describe('records stay in their workspace', () => {
  it('refuses another workspace’s client on a quote, an invoice and a project', async () => {
    const quote = await as(ownerB, (tx) =>
      createQuote(tx, b, { clientId: clientB, items: [line] }, ownerB.userId),
    );
    const invoice = await as(ownerB, (tx) =>
      createInvoice(
        tx,
        b,
        { clientId: clientB, dueOn: '2027-02-10', items: [line] },
        ownerB.userId,
      ),
    );
    for (const [table, id] of [
      ['quotes', quote],
      ['invoices', invoice],
    ] as const)
      await expect(
        as(ownerB, (tx) =>
          tx.execute(
            sql`update ${sql.identifier(table)} set client_id = ${clientA} where id = ${id}`,
          ),
        ),
        table,
      ).rejects.toMatchObject(refused('workspace_mismatch'));
    await expect(
      as(ownerB, (tx) =>
        createProject(
          tx,
          b,
          { clientId: clientA, name: 'Example', leadMemberId: ownerB.userId },
          ownerB.userId,
        ),
      ),
    ).rejects.toThrow();
  });

  it('refuses a move to another workspace, even by someone in both', async () => {
    const { token } = await as(ownerA, (tx) =>
      inviteMember(tx, {
        workspaceId: a,
        email: ownerB.email!,
        role: 'admin',
        invitedBy: ownerA.userId,
      }),
    );
    await as(ownerB, (tx) => acceptInvitation(tx, token));
    await expect(
      as(ownerB, (tx) =>
        tx.execute(sql`update clients set workspace_id = ${a} where id = ${clientB}`),
      ),
    ).rejects.toMatchObject(refused('workspace_fixed'));
    await t.admin`delete from memberships where workspace_id = ${a} and user_id = ${ownerB.userId}`;
  });
});

describe('the plan, payments and signatures', () => {
  it('keeps the plan to the subscription, and other settings to the owner', async () => {
    await expect(
      as(ownerB, (tx) =>
        tx.execute(sql`update workspaces set plan = 'enterprise' where id = ${b}`),
      ),
    ).rejects.toMatchObject(refused('no_access'));
    await as(ownerB, (tx) =>
      tx.execute(sql`update workspaces set name = 'Example Beta 2' where id = ${b}`),
    );
  });

  it('marks an invoice paid only through its payments', async () => {
    const id = await as(ownerA, (tx) =>
      createInvoice(
        tx,
        a,
        { clientId: clientA, dueOn: '2027-02-10', items: [line] },
        ownerA.userId,
      ),
    );
    await as(ownerA, (tx) => issueInvoice(tx, id, ownerA.userId, { secret: SECRET }));
    for (const change of [
      sql`status = 'paid'`,
      sql`amount_paid_minor = total_minor`,
      sql`status = 'paid', amount_paid_minor = total_minor`,
    ])
      await expect(
        as(financeA, (tx) => tx.execute(sql`update invoices set ${change} where id = ${id}`)),
      ).rejects.toMatchObject(refused('invoice_locked'));
    await as(financeA, (tx) =>
      recordPayment(
        tx,
        id,
        { amountMinor: 100_000n, method: 'bank_transfer', receivedOn: '2027-01-02' },
        financeA.userId,
      ),
    );
    const [row] = await t.admin`select status from invoices where id = ${id}`;
    expect(row!.status).toBe('paid');
    await expect(
      as(financeA, (tx) =>
        tx.execute(
          sql`insert into invoices (id, workspace_id, client_id, type, status, currency, base_currency, due_on)
            select gen_random_uuid(), workspace_id, client_id, type, 'paid', currency, base_currency, due_on
            from invoices where id = ${id}`,
        ),
      ),
    ).rejects.toMatchObject(refused(/invoice_locked|invoice_number_required/));
  });

  it('signs a proposal only through the client’s link, and keeps what was sent', async () => {
    const quoteId = await as(ownerA, (tx) =>
      createQuote(tx, a, { clientId: clientA, items: [line] }, ownerA.userId),
    );
    const id = await as(ownerA, (tx) => createProposal(tx, a, { quoteId }, ownerA.userId));
    await as(ownerA, (tx) =>
      sendProposal(tx, id, ownerA.userId, new Date(), { secret: SECRET, email: 'k@k.example' }),
    );
    for (const statement of [
      sql`update proposals set status = 'signed', decided_at = now() where id = ${id}`,
      sql`update proposals set status = 'viewed' where id = ${id}`,
      sql`update proposals set view_count = 9 where id = ${id}`,
      sql`delete from proposals where id = ${id}`,
    ])
      await expect(as(ownerA, (tx) => tx.execute(statement))).rejects.toMatchObject(
        refused('proposal_locked'),
      );
    await expect(
      as(ownerA, (tx) => tx.execute(sql`update quotes set status = 'draft' where id = ${quoteId}`)),
    ).rejects.toMatchObject(refused('quote_locked'));
  });
});

describe('who owns the workspace', () => {
  const memberId = async (s: Session) =>
    (await as(ownerA, (tx) => listMembers(tx, a))).find((m) => m.userId === s.userId)!.id;

  it('lets an admin change roles, but not make, change or remove an owner', async () => {
    const [admin, owner, finance] = [
      await memberId(adminA),
      await memberId(ownerA),
      await memberId(financeA),
    ];
    await expect(as(adminA, (tx) => changeRole(tx, admin, 'owner'))).rejects.toMatchObject({
      code: 'owner_only',
    });
    await expect(as(adminA, (tx) => changeRole(tx, owner, 'member'))).rejects.toMatchObject({
      code: 'owner_only',
    });
    await as(ownerA, (tx) => changeRole(tx, finance, 'owner'));
    await expect(as(adminA, (tx) => removeMember(tx, owner))).rejects.toMatchObject({
      code: 'owner_only',
    });
    await as(ownerA, (tx) => changeRole(tx, finance, 'finance'));
    await as(adminA, (tx) => changeRole(tx, finance, 'hr'));
    await as(adminA, (tx) => changeRole(tx, finance, 'finance'));
  });

  it('adds people only by invitation, never as an owner, and an invitation can’t be rewritten', async () => {
    await expect(
      as(adminA, (tx) =>
        tx.insert(memberships).values({ workspaceId: a, userId: ownerB.userId, role: 'member' }),
      ),
    ).rejects.toMatchObject(refused('no_access'));
    await expect(
      as(adminA, (tx) =>
        tx.insert(invitations).values({
          workspaceId: a,
          email: 'x@example.com',
          role: 'owner',
          tokenHash: 'x',
          invitedBy: adminA.userId,
          expiresAt: new Date(Date.now() + 86_400_000),
        }),
      ),
    ).rejects.toMatchObject(refused('owner_only'));
    const { id } = await as(adminA, (tx) =>
      inviteMember(tx, {
        workspaceId: a,
        email: 'y@example.com',
        role: 'member',
        invitedBy: adminA.userId,
      }),
    );
    await expect(
      as(adminA, (tx) =>
        tx.update(invitations).set({ role: 'owner' }).where(eq(invitations.id, id)),
      ),
    ).rejects.toMatchObject(refused('no_access'));
    expect(await as(adminA, (tx) => revokeInvitation(tx, id))).toBe(true);
  });
});
