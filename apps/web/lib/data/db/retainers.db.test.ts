// Retainers through the web app's data functions on a real Postgres (TEST_DATABASE_URL), as a
// member, with RLS: one draft for each period, prices, pausing, ending, roles and the audit log.
import { randomBytes } from 'node:crypto';
import {
  acceptInvitation,
  createClient,
  createWorkspace,
  inviteMember,
  retainerPeriodsDue,
  withUser,
  type Session,
} from '@agency-os/db';
import { createTestDb, type TestDb } from '@agency-os/db/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { WorkspaceCtx } from '../../server/workspace';
import { periodRows, priceDates } from '../retainer-views';
import { istDateIn } from '../views';
import { exportAll } from './export';
import { cancelInvoiceFor, invoiceDetail } from './invoices';
import {
  billPeriodFor,
  changePriceFor,
  createRetainerFor,
  deleteFor,
  endFor,
  pauseFor,
  ratesFor,
  removePriceFor,
  resumeFor,
  retainerFor,
  retainerOfInvoiceFor,
  retainersFor,
  todayFor,
} from './retainers';
import { searchFor } from './search';
import { auditFor } from './team';

const run = describe.skipIf(!process.env.TEST_DATABASE_URL);
let t: TestDb;
let ctx: WorkspaceCtx;
let member: WorkspaceCtx;
let other: WorkspaceCtx;
let client: string;

const line = (rateMinor: bigint) => ({
  description: 'Example hosting',
  sac: '998314',
  quantity: '1',
  rateMinor,
  taxRateBp: 1800,
});
const startsOn = istDateIn(-20);
const input = () => ({
  clientId: client,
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

run('retainers on the database', () => {
  beforeAll(async () => {
    t = await createTestDb();
    vi.stubEnv('LINK_SIGNING_SECRET', randomBytes(32).toString('hex'));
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
    await t.admin`update workspaces set plan = 'growth', gstin = '37ABCDE1234F1ZZ', state_code = '37' where id = ${ws}`;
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
        { name: 'Example Acme Labs', contact: { name: 'Example Srinivas' } },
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
    other = { ...ctx, session: outsider, workspaceId: ws2, slug: 'northwind' };
  }, 60_000);

  afterAll(async () => {
    vi.unstubAllEnvs();
    await t?.drop();
  });

  it('drafts each period once, and frees it when the draft is deleted', async () => {
    const id = await createRetainerFor(ctx, input());
    const today = await todayFor(ctx);
    const rows = async () => periodRows((await retainerFor(ctx, id))!, today);
    const ready = (await rows()).find((p) => p.label === 'ready')!;
    // The period on the screen is the one a job would find.
    const due = await withUser(t.db, ctx.session, (tx) =>
      retainerPeriodsDue(tx, ctx.workspaceId, today),
    );
    expect(due.map((p) => p.id)).toEqual([ready.id]);
    expect(due[0]!.amountMinor).toBe(ready.amountMinor);

    const invoice = await billPeriodFor(ctx, ready.id, null);
    expect((await invoiceDetail(ctx, invoice))!.totals.total.amountMinor).toBe(11_800_00n);
    expect(await retainerOfInvoiceFor(ctx, invoice)).toMatchObject({ id, name: 'Example hosting' });
    expect((await rows()).find((p) => p.id === ready.id)!.label).toBe('draft');
    await expect(billPeriodFor(ctx, ready.id, null)).rejects.toMatchObject({
      code: 'retainer_period_billed',
    });
    await expect(deleteFor(ctx, id)).rejects.toMatchObject({ code: 'retainer_billed' });

    await cancelInvoiceFor(ctx, invoice);
    expect((await rows()).find((p) => p.id === ready.id)!.label).toBe('ready');
    await billPeriodFor(ctx, ready.id, null);
  });

  it('changes the price from a period the form offers, and takes it back', async () => {
    const [r] = await retainersFor(ctx);
    const fromOn = priceDates(r!, await todayFor(ctx))[0]!.value;
    await changePriceFor(ctx, r!.id, { fromOn, lines: [line(12_500_00n)], tellClient: true });
    expect((await retainerFor(ctx, r!.id))!.prices.at(-1)).toMatchObject({
      fromOn,
      amountMinor: 12_500_00n,
      tellClient: true,
    });
    await removePriceFor(ctx, r!.id, fromOn);
    expect((await retainerFor(ctx, r!.id))!.prices).toHaveLength(1);
  });

  it('pauses, resumes, ends and deletes, each in the audit log', async () => {
    const id = await createRetainerFor(ctx, { ...input(), name: 'Example posts' });
    await pauseFor(ctx, id);
    await resumeFor(ctx, id);
    await endFor(ctx, id, istDateIn(40));
    await endFor(ctx, id, null);
    await deleteFor(ctx, id);
    expect(await retainerFor(ctx, id)).toBeNull();
    const actions = (await auditFor(ctx)).rows
      .filter((e) => e.subject === 'Example posts')
      .map((e) => e.action);
    expect(actions.sort()).toEqual([
      'retainer.created',
      'retainer.deleted',
      'retainer.end_removed',
      'retainer.ended',
      'retainer.paused',
      'retainer.resumed',
    ]);
  });

  it('is found by search and is in the export', async () => {
    const found = (await searchFor(ctx, 'one-stop', 'hosting')).find((i) => i.kind === 'retainer');
    expect(found!.meta).toMatch(/^Retainer · Example Acme Labs · ₹10,000(\.00)? a month$/);
    expect(await exportAll(ctx)).toContain('"retainer_prices"');
    expect(await ratesFor(ctx)).toEqual({});
  });

  it('shows nothing to a role without invoices, or to another workspace', async () => {
    const [r] = await retainersFor(ctx);
    for (const who of [member, other]) {
      expect(await retainersFor(who)).toEqual([]);
      expect(await retainerFor(who, r!.id)).toBeNull();
      await expect(pauseFor(who, r!.id)).rejects.toThrow();
    }
    await expect(createRetainerFor(member, input())).rejects.toThrow();
  });
});
