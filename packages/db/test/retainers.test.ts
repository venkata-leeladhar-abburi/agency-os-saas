// Retainers (M19): billing days across a year, one live invoice a period however many jobs run,
// what can't change once billed, who may do what, and the client's plan in the portal.
import { randomBytes } from 'node:crypto';
import type { RetainerLine } from '@agency-os/core';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvitation, createWorkspace, inviteMember } from '../src/accounts';
import { withService, withUser, type Session } from '../src/client';
import { claimPortalAccess, createClient, getClient, invitePortalContact } from '../src/clients';
import { recordVisible } from '../src/exists';
import { cancelInvoice, getInvoice, issueInvoice } from '../src/invoices';
import { exportWorkspace } from '../src/platform';
import { createProject } from '../src/projects';
import {
  changeRetainerPrice,
  createRetainer,
  deleteRetainer,
  draftRetainerInvoice,
  endRetainer,
  getRetainer,
  latestExchangeRates,
  listRetainers,
  pauseRetainer,
  portalRetainers,
  removeRetainerPrice,
  resumeRetainer,
  retainerOfInvoice,
  retainerPeriodsDue,
  type RetainerInput,
} from '../src/retainers';
import { invoices, retainerPeriods, retainers } from '../src/schema';
import { searchRecords } from '../src/search';
import { createTestDb, type TestDb } from './db';

let t: TestDb;
let owner: Session;
let admin: Session;
let lead: Session;
let member: Session;
let hr: Session;
let finance: Session;
let outsider: Session;
let portal: Session;
let ws: string;
let theirWs: string;
let clientId: string;
let usClientId: string;
let theirClientId: string;

const SECRET = randomBytes(32).toString('hex');
const as = <T>(s: Session, fn: Parameters<typeof withUser<T>>[2]) => withUser(t.db, s, fn);
const job = <T>(w: string, fn: Parameters<typeof withService<T>>[2]) => withService(t.db, w, fn);
/** Noon in India on a calendar date. */
const noon = (date: string) => new Date(`${date}T12:00:00+05:30`);
const pgError = (pattern: RegExp) => ({
  cause: expect.objectContaining({ message: expect.stringMatching(pattern) }),
});
const line = (rateMinor: bigint): RetainerLine => ({
  description: 'Social media management',
  sac: '998361',
  quantity: '1',
  rateMinor,
  taxRateBp: 1800,
});

const add = (input: Partial<RetainerInput> = {}, s = owner, w = ws) =>
  as(s, (tx) =>
    createRetainer(
      tx,
      w,
      {
        clientId,
        name: 'Example retainer',
        billingDay: 1,
        every: 'month',
        timing: 'advance',
        first: 'days',
        startsOn: '2026-11-01',
        lines: [line(4_000_000n)],
        ...input,
      },
      s.userId,
    ),
  );
const read = async (id: string) => (await as(owner, (tx) => getRetainer(tx, ws, id)))!;
const due = async (id: string, today: string) =>
  (await job(ws, (tx) => retainerPeriodsDue(tx, ws, today)))
    .filter((p) => p.retainerId === id)
    .map((p) => p.startsOn);
const draft = (id: string, start: string, on: string, s = owner) =>
  as(s, (tx) => draftRetainerInvoice(tx, ws, `${id}:${start}`, { now: noon(on) }, s.userId));
const issue = (id: string, on: string) =>
  as(owner, (tx) => issueInvoice(tx, id, owner.userId, { secret: SECRET, now: noon(on) }));
const invoice = async (id: string, on = '2026-11-01') =>
  (await as(owner, (tx) => getInvoice(tx, id, { now: noon(on) })))!;

beforeAll(async () => {
  t = await createTestDb();
  const user = async (email: string) => ({ userId: await t.createUser(email), email });
  owner = await user('owner@example.com');
  admin = await user('admin@example.com');
  lead = await user('lead@example.com');
  member = await user('member@example.com');
  hr = await user('hr@example.com');
  finance = await user('finance@example.com');
  outsider = await user('outsider@example.com');
  portal = await user('client@example.com');
  ws = await as(owner, (tx) => createWorkspace(tx, { name: 'One Stop Solutions' }));
  theirWs = await as(outsider, (tx) => createWorkspace(tx, { name: 'Northwind Studio' }));
  await t.admin`update workspaces set plan = 'enterprise', gstin = '36AAACO1234A1Z5', state_code = '36',
    invoice_prefix = 'OSS' where id = ${ws}`;
  for (const [s, role] of [
    [admin, 'admin'],
    [lead, 'project_lead'],
    [member, 'member'],
    [hr, 'hr'],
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
  usClientId = await as(owner, (tx) =>
    createClient(tx, ws, { name: 'Example US', country: 'US', currency: 'USD' }, owner.userId),
  );
  theirClientId = await as(outsider, (tx) =>
    createClient(tx, theirWs, { name: 'Example Theirs', stateCode: '36' }, outsider.userId),
  );
  const contact = (await as(owner, (tx) => getClient(tx, clientId)))!.contacts[0]!.id;
  await as(owner, (tx) => invitePortalContact(tx, contact, owner.userId));
  await as(portal, (tx) => claimPortalAccess(tx));
}, 60_000);

afterAll(async () => {
  await t?.drop();
});

describe('a year of billing days', () => {
  it('bills the 31st, February, a pause and a price change once each, with gapless numbers', async () => {
    const id = await add({ billingDay: 31, startsOn: '2026-10-31' });
    const made: { on: string; number: string; subtotal: bigint; total: bigint }[] = [];
    for (let ms = Date.parse('2026-10-25'); ms <= Date.parse('2027-10-01'); ms += 86_400_000) {
      const day = new Date(ms).toISOString().slice(0, 10);
      if (day === '2027-02-10')
        await as(owner, (tx) =>
          changeRetainerPrice(
            tx,
            ws,
            id,
            { fromOn: '2027-03-31', lines: [line(5_000_000n)], tellClient: false },
            owner.userId,
            noon(day),
          ),
        );
      if (day === '2027-05-10')
        await as(owner, (tx) => pauseRetainer(tx, ws, id, owner.userId, noon(day)));
      if (day === '2027-07-01')
        await as(owner, (tx) => resumeRetainer(tx, ws, id, owner.userId, noon(day)));
      for (const start of await due(id, day)) {
        const invoiceId = await job(ws, (tx) =>
          draftRetainerInvoice(tx, ws, `${id}:${start}`, { now: noon(day) }),
        );
        const { number } = await issue(invoiceId, day);
        const { invoice: inv } = await invoice(invoiceId, day);
        expect(inv.createdBy).toBeNull();
        made.push({ on: day, number, subtotal: inv.subtotalMinor, total: inv.totalMinor });
      }
    }
    expect(made.map((m) => [m.on, m.number, m.subtotal])).toEqual([
      ['2026-10-31', 'OSS/26-27/001', 4_000_000n],
      ['2026-11-30', 'OSS/26-27/002', 4_000_000n],
      ['2026-12-31', 'OSS/26-27/003', 4_000_000n],
      ['2027-01-31', 'OSS/26-27/004', 4_000_000n],
      ['2027-02-28', 'OSS/26-27/005', 4_000_000n],
      ['2027-03-31', 'OSS/26-27/006', 5_000_000n],
      ['2027-04-30', 'OSS/27-28/001', 5_000_000n],
      // 31 May and 30 June started in the pause.
      ['2027-07-31', 'OSS/27-28/002', 5_000_000n],
      ['2027-08-31', 'OSS/27-28/003', 5_000_000n],
      ['2027-09-30', 'OSS/27-28/004', 5_000_000n],
    ]);
    expect(made[0]!.total).toBe(4_720_000n);
    // The paused ones stay unbilled for good.
    expect(await due(id, '2027-10-01')).toEqual([]);
    await expect(draft(id, '2027-05-31', '2027-10-01')).rejects.toMatchObject({
      code: 'retainer_period_paused',
    });
  }, 60_000);

  it('finds a period missed for some days, and not before its day', async () => {
    const id = await add({ startsOn: '2027-01-01' });
    expect(await due(id, '2026-12-31')).toEqual([]);
    await expect(draft(id, '2027-02-01', '2027-01-20')).rejects.toMatchObject({
      code: 'retainer_period_not_ready',
    });
    expect(await due(id, '2027-02-09')).toEqual(['2027-01-01', '2027-02-01']);
  });
});

describe('the draft', () => {
  it('has the client, project, tax, due date and dates of the period, and no number', async () => {
    const projectId = await as(owner, (tx) =>
      createProject(tx, ws, { clientId, name: 'Example Project' }, owner.userId),
    );
    const id = await add({ projectId, startsOn: '2026-11-10' });
    const invoiceId = await draft(id, '2026-11-10', '2026-11-12', finance);
    const { invoice: inv, items } = await invoice(invoiceId);
    const [w] = await t.admin`select payment_terms_days as d from workspaces where id = ${ws}`;
    expect(inv).toMatchObject({
      status: 'draft',
      number: null,
      clientId,
      projectId,
      currency: 'INR',
      subtotalMinor: 2_800_000n,
      cgstMinor: 252_000n,
      sgstMinor: 252_000n,
      totalMinor: 3_304_000n,
      createdBy: finance.userId,
      dueOn: new Date(Date.parse('2026-11-12') + w!.d * 86_400_000).toISOString().slice(0, 10),
    });
    expect(items[0]!.description).toBe(
      'Social media management, 10 Nov to 30 Nov 2026 (21 of 30 days)',
    );
    expect(await as(owner, (tx) => retainerOfInvoice(tx, invoiceId))).toEqual({
      retainerId: id,
      name: 'Example retainer',
      startsOn: '2026-11-10',
      endsOn: '2026-11-30',
    });
    expect(await due(id, '2026-11-12')).toEqual([]);
  });

  it('is made once when two jobs run at the same time', async () => {
    const id = await add();
    const run = () => job(ws, (tx) => draftRetainerInvoice(tx, ws, `${id}:2026-11-01`));
    const now = { now: noon('2026-11-02') };
    const results = await Promise.allSettled(
      Array.from({ length: 4 }, () =>
        job(ws, (tx) => draftRetainerInvoice(tx, ws, `${id}:2026-11-01`, now)),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    for (const r of results)
      if (r.status === 'rejected')
        expect(r.reason).toMatchObject({ code: 'retainer_period_billed' });
    await expect(run()).rejects.toBeTruthy();
    const [n] =
      await t.admin`select count(*)::int as n from retainer_periods where retainer_id = ${id}`;
    expect(n!.n).toBe(1);
  });

  it('frees the period when it is deleted, or cancelled unpaid', async () => {
    const id = await add();
    const first = await draft(id, '2026-11-01', '2026-11-02');
    await expect(draft(id, '2026-11-01', '2026-11-02')).rejects.toMatchObject({
      code: 'retainer_period_billed',
    });
    await as(owner, (tx) => cancelInvoice(tx, first, owner.userId));
    expect(await due(id, '2026-11-02')).toEqual(['2026-11-01']);
    const second = await draft(id, '2026-11-01', '2026-11-03');
    await issue(second, '2026-11-03');
    expect(await due(id, '2026-11-03')).toEqual([]);
    await as(owner, (tx) => cancelInvoice(tx, second, owner.userId));
    expect(await due(id, '2026-11-03')).toEqual(['2026-11-01']);
    const third = await draft(id, '2026-11-01', '2026-11-04');
    expect((await read(id)).billed).toMatchObject([{ invoice: { id: third, status: 'draft' } }]);
  });

  it('keeps the client and currency the retainer has', async () => {
    const id = await add();
    const invoiceId = await draft(id, '2026-11-01', '2026-11-02');
    await expect(
      as(owner, (tx) =>
        tx.update(invoices).set({ clientId: usClientId }).where(eq(invoices.id, invoiceId)),
      ),
    ).rejects.toMatchObject(pgError(/invoice_retainer_fixed/));
  });

  it('needs the rate for another currency, and says so in the list', async () => {
    const id = await add({ clientId: usClientId, lines: [line(100_000n)] });
    const [p] = (await job(ws, (tx) => retainerPeriodsDue(tx, ws, '2026-11-02'))).filter(
      (x) => x.retainerId === id,
    );
    expect(p).toMatchObject({
      currency: 'USD',
      needsExchangeRate: true,
      amountMinor: 100_000n,
      id: `${id}:2026-11-01`,
    });
    await expect(draft(id, '2026-11-01', '2026-11-02')).rejects.toMatchObject({
      code: 'exchange_rate_required',
    });
    expect(await as(owner, (tx) => latestExchangeRates(tx, ws))).toEqual({});
    const invoiceId = await as(owner, (tx) =>
      draftRetainerInvoice(
        tx,
        ws,
        p!.id,
        { exchangeRate: '84.20', now: noon('2026-11-02') },
        owner.userId,
      ),
    );
    expect((await invoice(invoiceId)).invoice).toMatchObject({
      currency: 'USD',
      type: 'export_invoice',
    });
    await issue(invoiceId, '2026-11-02');
    expect(await as(owner, (tx) => latestExchangeRates(tx, ws))).toEqual({
      USD: { rate: '84.20000000', on: '2026-11-02' },
    });
  });
});

describe('changing a retainer', () => {
  const change = (id: string, fromOn: string, rate = 6_000_000n) =>
    as(owner, (tx) =>
      changeRetainerPrice(
        tx,
        ws,
        id,
        { fromOn, lines: [line(rate)], tellClient: false },
        owner.userId,
        noon('2026-11-05'),
      ),
    );

  it('changes the price only for periods that aren’t billed', async () => {
    const id = await add();
    await draft(id, '2026-11-01', '2026-11-02');
    await expect(change(id, '2026-11-01')).rejects.toMatchObject({ code: 'retainer_price_billed' });
    await expect(change(id, '2026-10-01')).rejects.toMatchObject({ code: 'retainer_price_date' });
    await change(id, '2026-12-01');
    await change(id, '2026-12-01', 7_000_000n);
    expect((await read(id)).prices.map((p) => [p.fromOn, p.amountMinor])).toEqual([
      ['2026-11-01', 4_000_000n],
      ['2026-12-01', 7_000_000n],
    ]);
    const remove = (fromOn: string) =>
      as(owner, (tx) => removeRetainerPrice(tx, ws, id, fromOn, owner.userId, noon('2026-11-05')));
    await expect(remove('2026-11-01')).rejects.toMatchObject({ code: 'retainer_price_date' });
    await remove('2026-12-01');
    expect((await read(id)).prices).toHaveLength(1);
  });

  it('ends on a date, never before a billed period, and stays ended', async () => {
    const id = await add();
    await draft(id, '2026-11-01', '2026-12-02');
    await draft(id, '2026-12-01', '2026-12-02');
    const end = (on: string | null, now = '2026-12-02') =>
      as(owner, (tx) => endRetainer(tx, ws, id, on, owner.userId, noon(now)));
    await expect(end('2026-11-30')).rejects.toMatchObject({ code: 'retainer_end_billed' });
    await expect(end('2026-10-01')).rejects.toMatchObject({ code: 'retainer_end_early' });
    await end('2026-12-15');
    expect(await due(id, '2027-03-01')).toEqual([]);
    await end(null);
    expect(await due(id, '2027-01-01')).toEqual(['2027-01-01']);
    await end('2026-12-31');
    await expect(end(null, '2027-01-01')).rejects.toMatchObject({ code: 'retainer_ended' });
    await expect(
      as(owner, (tx) => pauseRetainer(tx, ws, id, owner.userId, noon('2027-01-01'))),
    ).rejects.toMatchObject({ code: 'retainer_ended' });
  });

  it('is deleted only while nothing was invoiced', async () => {
    const id = await add();
    const invoiceId = await draft(id, '2026-11-01', '2026-11-02');
    const del = () => as(owner, (tx) => deleteRetainer(tx, ws, id, owner.userId));
    await expect(del()).rejects.toMatchObject({ code: 'retainer_billed' });
    await as(owner, (tx) => cancelInvoice(tx, invoiceId, owner.userId));
    await del();
    expect(await as(owner, (tx) => getRetainer(tx, ws, id))).toBeNull();
  });

  it('keeps what was agreed, and pauses that are over, whatever is sent to the database', async () => {
    const id = await add();
    await as(owner, (tx) => pauseRetainer(tx, ws, id, owner.userId, noon('2026-11-20')));
    await expect(
      as(owner, (tx) => pauseRetainer(tx, ws, id, owner.userId, noon('2026-11-20'))),
    ).rejects.toMatchObject({ code: 'retainer_paused' });
    await expect(
      as(owner, (tx) => tx.update(retainers).set({ pausedOn: null }).where(eq(retainers.id, id))),
    ).rejects.toMatchObject(pgError(/retainer_locked/));
    await as(owner, (tx) => resumeRetainer(tx, ws, id, owner.userId, noon('2027-01-05')));
    await expect(
      as(owner, (tx) => tx.update(retainers).set({ pauses: [] }).where(eq(retainers.id, id))),
    ).rejects.toMatchObject(pgError(/retainer_locked/));
    for (const set of [{ billingDay: 5 }, { clientId: usClientId }, { currency: 'USD' }]) {
      await expect(
        as(owner, (tx) => tx.update(retainers).set(set).where(eq(retainers.id, id))),
      ).rejects.toMatchObject(pgError(/permission denied/));
      await expect(
        job(ws, (tx) => tx.update(retainers).set(set).where(eq(retainers.id, id))),
      ).rejects.toMatchObject(pgError(/retainer_locked/));
    }
    const period = (startsOn: string, endsOn: string) =>
      job(ws, (tx) =>
        tx.insert(retainerPeriods).values({ workspaceId: ws, retainerId: id, startsOn, endsOn }),
      );
    await expect(period('2026-12-01', '2026-12-31')).rejects.toMatchObject(
      pgError(/retainer_period_paused/),
    );
    await expect(period('2027-02-02', '2027-02-28')).rejects.toMatchObject(
      pgError(/retainer_period_not_found/),
    );
  });

  it('keeps a price’s amount to what its lines come to', async () => {
    const id = await add({
      name: 'Example hours',
      lines: [{ ...line(33_335n), quantity: '1.5' }, line(100n)],
    });
    // 1.5 × 333.35 rounds half up.
    expect((await read(id)).prices[0]!.amountMinor).toBe(50_003n + 100n);
    await expect(
      as(owner, (tx) =>
        tx.execute(sql`update retainer_prices set amount_minor = 1 where retainer_id = ${id}`),
      ),
    ).rejects.toMatchObject(pgError(/retainer_lines_required/));
  });

  it('refuses a project of another client, and an empty price', async () => {
    const projectId = await as(owner, (tx) =>
      createProject(tx, ws, { clientId: usClientId, name: 'Example Other' }, owner.userId),
    );
    await expect(add({ projectId })).rejects.toMatchObject({ code: 'project_mismatch' });
    await expect(add({ lines: [] })).rejects.toMatchObject({ code: 'retainer_lines_required' });
    await expect(add({ lines: [line(0n)] })).rejects.toMatchObject({
      code: 'retainer_lines_required',
    });
  });
});

describe('who can do what', () => {
  it('lets owner, admin and finance run retainers; a lead reads their project’s; others see none', async () => {
    const projectId = await as(owner, (tx) =>
      createProject(
        tx,
        ws,
        { clientId, name: 'Example Lead’s', leadMemberId: lead.userId },
        owner.userId,
      ),
    );
    const onProject = await add({ projectId, name: 'Example on a project' });
    const without = await add({ name: 'Example without' });
    for (const s of [admin, finance]) {
      expect(await as(s, (tx) => recordVisible(tx, ws, 'retainer', without))).toBe(true);
      const id = await add({ name: `Example by ${s.email}` }, s);
      await draft(id, '2026-11-01', '2026-11-02', s);
      await as(s, (tx) => pauseRetainer(tx, ws, id, s.userId, noon('2026-11-05')));
    }
    expect((await as(lead, (tx) => listRetainers(tx, ws))).map((r) => r.id)).toEqual([onProject]);
    expect((await as(lead, (tx) => getRetainer(tx, ws, onProject)))!.prices).toHaveLength(1);
    expect(await as(lead, (tx) => recordVisible(tx, ws, 'retainer', without))).toBe(false);
    for (const s of [member, hr]) expect(await as(s, (tx) => listRetainers(tx, ws))).toEqual([]);
    for (const s of [lead, member, hr]) {
      await expect(add({}, s)).rejects.toBeTruthy();
      await expect(draft(onProject, '2026-11-01', '2026-11-02', s)).rejects.toMatchObject({
        code: 'retainer_not_found',
      });
      await expect(as(s, (tx) => pauseRetainer(tx, ws, onProject, s.userId))).rejects.toMatchObject(
        { code: 'retainer_not_found' },
      );
    }
  });

  it('gives visitors nothing, and members only what the app calls', async () => {
    const reach = await t.admin`select r.role, p.proname from pg_proc p,
      (values ('anon'), ('authenticated')) r(role)
      where p.pronamespace = 'public'::regnamespace and p.proname ~ 'retainer'
        and has_function_privilege(r.role, p.oid, 'execute')`;
    expect(reach.map((x) => `${x.role} ${x.proname}`)).toEqual(['authenticated portal_retainers']);
    const tables =
      await t.admin`select c.relname, g.privilege_type from pg_class c, aclexplode(c.relacl) g
      where c.relname ~ '^retainer' and c.relkind = 'r'
        and (g.grantee in (0, 'anon'::regrole)
          or (g.grantee = 'authenticated'::regrole and g.privilege_type not in ('SELECT', 'INSERT', 'DELETE')))`;
    expect(tables).toHaveLength(0);
  });

  it('keeps workspaces apart', async () => {
    const mine = await add({ name: 'Example private' });
    const theirs = await add({ clientId: theirClientId }, outsider, theirWs);
    expect((await as(outsider, (tx) => listRetainers(tx, ws))).length).toBe(0);
    expect(await as(outsider, (tx) => recordVisible(tx, ws, 'retainer', mine))).toBe(false);
    for (const table of ['retainers', 'retainer_prices', 'retainer_periods']) {
      const rows = await as(outsider, (tx) =>
        tx.execute<{ w: string }>(sql.raw(`select workspace_id as w from ${table}`)),
      );
      expect(rows.every((r) => r.w === theirWs)).toBe(true);
    }
    await expect(add({}, outsider, ws)).rejects.toBeTruthy();
    // Their own workspace, another workspace's client.
    await expect(add({ clientId }, outsider, theirWs)).rejects.toMatchObject({
      code: 'client_not_found',
    });
    await expect(
      as(outsider, (tx) => draftRetainerInvoice(tx, theirWs, `${mine}:2026-11-01`)),
    ).rejects.toMatchObject({ code: 'retainer_not_found' });
    // A job for one workspace can't bill another's.
    await expect(
      job(theirWs, (tx) => draftRetainerInvoice(tx, theirWs, `${mine}:2026-11-01`)),
    ).rejects.toMatchObject({ code: 'retainer_not_found' });
    const seen = await job(theirWs, (tx) => retainerPeriodsDue(tx, theirWs, '2026-11-02'));
    expect(seen.map((p) => p.retainerId)).toEqual([theirs]);
  });

  it('is in the export, search and the audit log', async () => {
    const id = await add({ name: 'Example searchable care' });
    await draft(id, '2026-11-01', '2026-11-02');
    const { tables: data } = (await as(owner, (tx) =>
      exportWorkspace(tx, ws, owner.userId),
    )) as unknown as { tables: Record<string, { id: string }[]> };
    expect(data.retainers!.map((r) => r.id)).toContain(id);
    expect(data.retainer_prices!.length).toBeGreaterThan(0);
    expect(data.retainer_periods!.length).toBeGreaterThan(0);
    const [hit] = await as(owner, (tx) => searchRecords(tx, ws, 'searchable care'));
    expect(hit).toMatchObject({ kind: 'retainer', id, amountMinor: 4_000_000n });
    const log =
      await t.admin`select action from audit_log where subject_id = ${id} order by created_at`;
    expect(log.map((r) => r.action)).toEqual(['retainer.created']);
  });

  it('gives the client their plan, with a later price only when they were told', async () => {
    await t.admin`update retainer_prices set tell_client = false`;
    const starts = '2026-01-01';
    const id = await add({ name: 'Example portal plan', startsOn: starts });
    const other = await add({ name: 'Example not theirs', clientId: usClientId });
    const change = (tellClient: boolean) =>
      as(owner, (tx) =>
        changeRetainerPrice(
          tx,
          ws,
          id,
          { fromOn: '2999-01-01', lines: [line(9_000_000n)], tellClient },
          owner.userId,
        ),
      );
    const mine = async () => {
      const list = await as(portal, (tx) => portalRetainers(tx));
      expect(list.map((r) => r.id)).not.toContain(other);
      return list.find((r) => r.id === id)!;
    };
    await change(false);
    expect((await mine()).prices).toEqual([{ fromOn: starts, amountMinor: 4_000_000n }]);
    await change(true);
    expect((await mine()).prices).toEqual([
      { fromOn: starts, amountMinor: 4_000_000n },
      { fromOn: '2999-01-01', amountMinor: 9_000_000n },
    ]);
    // Only through that function: the tables themselves show a contact nothing.
    expect(await as(portal, (tx) => tx.select().from(retainers))).toEqual([]);
    expect(await as(outsider, (tx) => portalRetainers(tx))).toEqual([]);
  });

  it('goes with its workspace', async () => {
    const id = await add({ clientId: theirClientId, name: 'Example last' }, outsider, theirWs);
    await as(outsider, (tx) =>
      draftRetainerInvoice(
        tx,
        theirWs,
        `${id}:2026-11-01`,
        { now: noon('2026-11-02') },
        outsider.userId,
      ),
    );
    // The guard on billed retainers steps aside for the whole workspace.
    await t.admin`delete from workspaces where id = ${theirWs}`;
    const left = await t.admin`select id from retainers where workspace_id = ${theirWs}`;
    expect(left).toHaveLength(0);
  });
});
