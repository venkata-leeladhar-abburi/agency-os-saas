import { randomBytes } from 'node:crypto';
import { gstExport } from '@agency-os/core';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvitation, createWorkspace, inviteMember } from '../src/accounts';
import { withService, withUser, type Session } from '../src/client';
import { addContact, claimPortalAccess, createClient, invitePortalContact } from '../src/clients';
import {
  claimAsContact,
  claimByPayLink,
  claimNotified,
  confirmClaim,
  dismissClaim,
  draftCreditNote,
  gstMonth,
  issueCreditNote,
  listOpenClaims,
  listTdsCertificates,
  receiptFor,
  setTdsCertificates,
  totalsOfCredit,
} from '../src/india-money';
import {
  cancelInvoice,
  createInvoice,
  getInvoice,
  issueInvoice,
  portalInvoiceList,
  recordOnlinePayment,
  recordPayment,
  remindersDue,
  type InvoiceItemInput,
  type PaymentInput,
} from '../src/invoices';
import { exportWorkspace, listNotifications } from '../src/platform';
import { portalWorkspace } from '../src/portal';
import { createProject } from '../src/projects';
import {
  creditNoteItems,
  creditNotes,
  invoices,
  paymentClaims,
  payments,
  receipts,
  tdsCertificates,
} from '../src/schema';
import { updateWorkspaceSettings, workspaceSettings } from '../src/settings';
import { createTestDb, type TestDb } from './db';

let t: TestDb;
let owner: Session;
let finance: Session;
let lead: Session;
let member: Session;
let outsider: Session;
let contact: Session;
let ws: string;
let otherWs: string;
let client: string; // Karnataka: IGST
let local: string; // Telangana: CGST and SGST
let abroad: string;

const SECRET = randomBytes(32).toString('hex');
const as = <T>(s: Session, fn: Parameters<typeof withUser<T>>[2]) => withUser(t.db, s, fn);
const now = new Date('2026-10-26T09:30:00Z');

// ₹1,00,000 before GST, ₹1,18,000 with it.
const website: InvoiceItemInput[] = [
  {
    description: 'Website design',
    sacCode: '998314',
    quantity: 1,
    rateMinor: 6_000_000n,
    taxRateBp: 1800,
  },
  {
    description: 'Content',
    sacCode: '998365',
    quantity: 1,
    rateMinor: 4_000_000n,
    taxRateBp: 1800,
  },
];

async function join(email: string, role: 'finance' | 'project_lead' | 'member') {
  const s = { userId: await t.createUser(email), email };
  const { token } = await as(owner, (tx) =>
    inviteMember(tx, { workspaceId: ws, email, role, invitedBy: owner.userId }),
  );
  await as(s, (tx) => acceptInvitation(tx, token));
  return s;
}

const draft = (clientId = client, extra: Record<string, unknown> = {}) =>
  as(owner, (tx) =>
    createInvoice(
      tx,
      ws,
      { clientId, dueOn: '2026-11-02', items: website, ...extra },
      owner.userId,
      now,
    ),
  );
async function issued(clientId = client, extra: Record<string, unknown> = {}, at = now) {
  const id = await draft(clientId, extra);
  const { token, number } = await as(owner, (tx) =>
    issueInvoice(tx, id, owner.userId, { secret: SECRET, now: at }),
  );
  return { id, token, number };
}
const pay = (id: string, input: Partial<PaymentInput> & { amountMinor: bigint }, s = finance) =>
  as(s, (tx) =>
    recordPayment(
      tx,
      id,
      { receivedOn: '2026-10-27', method: 'bank_transfer', ...input },
      s.userId,
      now,
    ),
  );
const withTds = { tdsMinor: 1_000_000n, tdsSection: '393(1), Sl. 6(iii)(a)' };
const read = async (id: string) => (await as(owner, (tx) => getInvoice(tx, id, { now })))!;
const credit = (id: string, taxable: bigint[], s = finance, at = now, reason = 'Scope reduced') =>
  as(s, (tx) => issueCreditNote(tx, id, { taxable, reason }, s.userId, at));
const today = () => new Date().toISOString().slice(0, 10);
const say = (token: string, input: Record<string, unknown> = {}) =>
  claimByPayLink(t.db, token, {
    amountMinor: 10_800_000n,
    paidOn: today(),
    method: 'upi',
    reference: '429900112233',
    ...input,
  });

beforeAll(async () => {
  t = await createTestDb();
  owner = { userId: await t.createUser('kiran@onestop.in'), email: 'kiran@onestop.in' };
  outsider = {
    userId: await t.createUser('sarah@northwind.example'),
    email: 'sarah@northwind.example',
  };
  contact = {
    userId: await t.createUser('srinivas@acme.example'),
    email: 'srinivas@acme.example',
  };
  ws = await as(owner, (tx) => createWorkspace(tx, { name: 'One Stop Solutions' }));
  otherWs = await as(outsider, (tx) => createWorkspace(tx, { name: 'Northwind Studio' }));
  await t.admin`update workspaces set plan = 'growth', gstin = '36AAACO1234A1Z5', state_code = '36',
    invoice_prefix = 'OSS', lut_arn = 'AD3609260012345', lut_valid_from = '2026-04-01',
    lut_valid_to = '2027-03-31', upi_id = 'onestop@okbank' where id = ${ws}`;
  finance = await join('meera@onestop.in', 'finance');
  lead = await join('ananya@onestop.in', 'project_lead');
  member = await join('arjun@onestop.in', 'member');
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
  local = await as(owner, (tx) =>
    createClient(tx, ws, { name: 'Example Hyderabad Foods', stateCode: '36' }, owner.userId),
  );
  abroad = await as(owner, (tx) =>
    createClient(tx, ws, { name: 'Example Northwind', country: 'US' }, owner.userId),
  );
  const portal = await as(owner, (tx) =>
    addContact(tx, client, { name: 'Example Srinivas Portal', email: contact.email! }),
  );
  await as(owner, (tx) => invitePortalContact(tx, portal, owner.userId));
  await as(contact, (tx) => claimPortalAccess(tx));
}, 60_000);

afterAll(async () => {
  await t?.drop();
});

describe('TDS', () => {
  it('settles the invoice with what was received and what was deducted', async () => {
    const { id } = await issued();
    await pay(id, { amountMinor: 10_800_000n, ...withTds });
    const got = await read(id);
    expect(got.invoice).toMatchObject({
      status: 'paid',
      amountPaidMinor: 10_800_000n,
      tdsMinor: 1_000_000n,
      dueMinor: 0n,
    });
    expect(got.settled.certificates).toMatchObject([
      {
        clientId: client,
        financialYear: '26-27',
        quarter: 3,
        amountMinor: 1_000_000n,
        status: 'waiting',
        receivedOn: null,
      },
    ]);
  });

  it('takes a deduction noticed later on its own, without a receipt', async () => {
    const { id } = await issued();
    await pay(id, { amountMinor: 10_800_000n });
    expect((await read(id)).invoice).toMatchObject({
      status: 'partially_paid',
      dueMinor: 1_000_000n,
    });
    await pay(id, { amountMinor: 0n, ...withTds });
    const got = await read(id);
    expect(got.invoice.status).toBe('paid');
    expect(got.settled.receipts).toHaveLength(1);
  });

  it('refuses a paisa too much, more than the value before GST, and no section', async () => {
    const { id } = await issued();
    await expect(pay(id, { amountMinor: 10_800_001n, ...withTds })).rejects.toMatchObject({
      code: 'overpayment',
    });
    await expect(
      pay(id, { amountMinor: 1n, ...withTds, tdsMinor: 10_000_001n }),
    ).rejects.toMatchObject({ code: 'tds_too_much' });
    await expect(
      pay(id, { amountMinor: 1n, tdsMinor: 100n, tdsSection: '  ' }),
    ).rejects.toMatchObject({ code: 'tds_section_required' });
    await expect(pay(id, { amountMinor: 0n })).rejects.toMatchObject({ code: 'payment_amount' });
    await expect(pay(id, { amountMinor: 1n, ...withTds, tdsMinor: -1n })).rejects.toMatchObject({
      code: 'payment_amount',
    });
    expect((await read(id)).invoice).toMatchObject({ status: 'issued', dueMinor: 11_800_000n });
  });

  it('is only for rupee invoices to clients in India', async () => {
    const { id } = await issued(abroad, { exchangeRate: '84.20' });
    await expect(pay(id, { amountMinor: 100n, ...withTds })).rejects.toMatchObject({
      code: 'tds_not_applicable',
    });
  });

  it('follows a certificate until it arrives, by client and quarter', async () => {
    const { id } = await issued();
    await pay(id, { amountMinor: 10_800_000n, ...withTds });
    const mine = (await as(finance, (tx) => listTdsCertificates(tx, ws))).find(
      (c) => c.invoiceId === id,
    )!;
    expect(mine).toMatchObject({ clientName: 'Example Acme Labs', deductedOn: '2026-10-27' });
    const set = (s: Session, on: string | null) =>
      as(s, (tx) => setTdsCertificates(tx, ws, [mine.id], on, s.userId));
    await expect(set(finance, '2026-10-26')).rejects.toMatchObject({
      code: 'tds_certificate_date',
    });
    await expect(set(finance, '2999-01-01')).rejects.toMatchObject({
      code: 'tds_certificate_date',
    });
    await set(finance, today());
    const status = async () =>
      (await read(id)).settled.certificates.map((c) => [c.status, c.receivedOn]);
    expect(await status()).toEqual([['received', today()]]);
    await set(finance, null);
    expect(await status()).toEqual([['waiting', null]]);
    for (const s of [member, lead, outsider])
      await expect(set(s, today())).rejects.toMatchObject({ code: 'tds_certificate_not_found' });
    // Not by hand either, even for someone who writes invoices, and not by calling the function.
    await expect(
      as(finance, (tx) =>
        tx
          .update(tdsCertificates)
          .set({ status: 'received', receivedOn: today() })
          .where(eq(tdsCertificates.id, mine.id)),
      ),
    ).rejects.toThrow();
    await expect(
      as(outsider, (tx) => tx.execute(sql`select set_tds_certificate(${mine.id}::uuid, null)`)),
    ).rejects.toThrow();
    await expect(
      t.admin`update tds_certificates set amount_minor = 1 where id = ${mine.id}`,
    ).rejects.toThrow('tds_certificate_locked');
  });

  it('puts January to March in the fourth quarter of the year before', async () => {
    const { id } = await issued();
    await pay(id, {
      amountMinor: 1_000_000n,
      tdsMinor: 100n,
      tdsSection: 'x',
      receivedOn: '2027-03-31',
    });
    await pay(id, {
      amountMinor: 1_000_000n,
      tdsMinor: 100n,
      tdsSection: 'x',
      receivedOn: '2027-04-01',
    });
    expect(
      (await read(id)).settled.certificates.map((c) => [c.financialYear, c.quarter]).sort(),
    ).toEqual([
      ['26-27', 4],
      ['27-28', 1],
    ]);
  });
});

describe('receipts', () => {
  const numbers = async () =>
    (await t.admin`select number from receipts where workspace_id = ${ws} order by number`).map(
      (r) => r.number as string,
    );
  const gapless = (list: string[], prefix: string) =>
    expect(list.filter((n) => n.startsWith(prefix))).toEqual(
      list
        .filter((n) => n.startsWith(prefix))
        .map((_, i) => `${prefix}${String(i + 1).padStart(3, '0')}`),
    );

  it('number themselves without gaps, also when payments fail or arrive together', async () => {
    const made = await Promise.all([issued(), issued(), issued(), issued()]);
    const results = await Promise.allSettled(
      made.flatMap(({ id }) => [
        pay(id, { amountMinor: 1_000_000n }),
        pay(id, { amountMinor: 99_999_999n }),
      ]),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(4);
    gapless(await numbers(), 'R/26-27/');
  });

  it('never change, and can’t be numbered by hand', async () => {
    const { id } = await issued();
    const paymentId = await pay(id, { amountMinor: 1_000_000n });
    const [r] = (await read(id)).settled.receipts;
    expect(r).toMatchObject({ paymentId, invoiceId: id, createdBy: finance.userId });
    await expect(
      as(owner, (tx) => tx.update(receipts).set({ number: 'R/1' }).where(eq(receipts.id, r!.id))),
    ).rejects.toThrow();
    await expect(
      as(owner, (tx) => tx.delete(receipts).where(eq(receipts.id, r!.id))),
    ).rejects.toThrow();
    await expect(t.admin`delete from receipts where id = ${r!.id}`).rejects.toThrow(
      'receipt_locked',
    );
    // Asking again gives the same one; a second can't be added, and the series can't be moved.
    expect((await as(finance, (tx) => receiptFor(tx, paymentId, finance.userId))).id).toBe(r!.id);
    const again = { workspaceId: ws, invoiceId: id, paymentId, number: 'R/9', financialYear: 'x' };
    await expect(
      as(finance, (tx) => tx.insert(receipts).values({ ...again, issueOn: '2026-10-28' })),
    ).rejects.toMatchObject({ cause: { message: 'receipt_exists' } });
    await expect(
      as(finance, (tx) =>
        tx.execute(sql`select take_document_number(${ws}::uuid, 'receipt', '26-27')`),
      ),
    ).rejects.toMatchObject({ cause: { message: 'series_locked' } });
    await expect(
      as(finance, (tx) =>
        tx.execute(sql`select next_series_number(${ws}::uuid, 'receipt', '26-27')`),
      ),
    ).rejects.toThrow();
  });

  it('can be made for a payment from before receipts, and for online payments', async () => {
    const { id } = await issued();
    const paymentId = await pay(id, { amountMinor: 1_000_000n });
    // As the payments recorded before this feature are.
    await t.admin`alter table receipts disable trigger receipts_locked`;
    await t.admin`delete from receipts where payment_id = ${paymentId}`;
    await t.admin`alter table receipts enable trigger receipts_locked`;
    for (const s of [member, outsider])
      await expect(as(s, (tx) => receiptFor(tx, paymentId, s.userId))).rejects.toMatchObject({
        code: 'payment_not_found',
      });
    const two = await Promise.allSettled([
      as(finance, (tx) => receiptFor(tx, paymentId, finance.userId, now)),
      as(owner, (tx) => receiptFor(tx, paymentId, owner.userId, now)),
    ]);
    expect(two.some((r) => r.status === 'fulfilled')).toBe(true);
    expect((await read(id)).settled.receipts).toHaveLength(1);

    const online = await issued();
    await recordOnlinePayment(t.db, ws, {
      invoiceId: online.id,
      amountMinor: 11_800_000n,
      method: 'upi',
      provider: 'razorpay',
      providerPaymentId: 'pay_M20',
      receivedOn: '2026-10-28',
    });
    expect((await read(online.id)).settled.receipts).toMatchObject([{ createdBy: null }]);
  });
});

describe('the status follows the money', () => {
  it('can’t be set by hand, nor the amounts', async () => {
    const { id } = await issued();
    await pay(id, { amountMinor: 1_000_000n });
    for (const set of [
      { status: 'paid' as const },
      { status: 'issued' as const },
      { status: 'draft' as const },
      { status: 'cancelled' as const },
      { amountPaidMinor: 11_800_000n },
      { tdsMinor: 10_800_000n, status: 'paid' as const },
      { creditedMinor: 10_800_000n, status: 'paid' as const },
      { amountPaidMinor: 0n, status: 'issued' as const },
    ])
      await expect(
        as(owner, (tx) => tx.update(invoices).set(set).where(eq(invoices.id, id))),
      ).rejects.toThrow();
    await expect(as(owner, (tx) => cancelInvoice(tx, id, owner.userId))).rejects.toMatchObject({
      code: 'invoice_has_payments',
    });
    expect((await read(id)).invoice).toMatchObject({
      status: 'partially_paid',
      dueMinor: 10_800_000n,
    });
  });

  it('starts as a draft with nothing settled', async () => {
    const [row] = await t.admin`select * from invoices where id = ${(await issued()).id}`;
    const values = {
      workspaceId: ws,
      clientId: client,
      type: 'tax_invoice' as const,
      currency: 'INR',
      baseCurrency: 'INR',
      dueOn: '2026-11-02',
      createdBy: owner.userId,
      totalMinor: BigInt(row!.total_minor as string),
    };
    for (const extra of [
      { status: 'paid' as const, number: 'OSS/1' },
      { status: 'issued' as const, number: 'OSS/1' },
      { tdsMinor: 1n },
      { creditedMinor: 1n },
    ])
      await expect(
        as(owner, (tx) => tx.insert(invoices).values({ ...values, ...extra })),
      ).rejects.toMatchObject({ cause: { message: 'invoice_locked' } });
  });
});

describe('credit notes', () => {
  it('take the invoice’s own tax and settle it to the paisa', async () => {
    const { id, number } = await issued();
    const first = await credit(id, [1_000_000n, 0n]);
    expect(first.number).toMatch(/^CN\/26-27\/\d{3}$/);
    let got = await read(id);
    expect(got.invoice).toMatchObject({
      status: 'partially_paid',
      creditedMinor: 1_180_000n,
      dueMinor: 10_620_000n,
    });
    expect(got.settled.creditNotes).toMatchObject([
      {
        clientId: client,
        type: 'tax_invoice',
        placeOfSupplyCode: '29',
        igstMinor: 180_000n,
        cgstMinor: 0n,
        createdBy: finance.userId,
        items: [{ description: 'Website design', sacCode: '998314', taxRateBp: 1800 }],
      },
    ]);
    await pay(id, { amountMinor: 5_000_000n });
    const left = await as(finance, (tx) => draftCreditNote(tx, id));
    expect(left.unpaidMinor).toBe(5_620_000n);
    expect(totalsOfCredit(left, left.allTaxable).totalMinor).toBe(5_620_000n);
    await credit(id, left.allTaxable);
    got = await read(id);
    expect(got.invoice).toMatchObject({ status: 'paid', dueMinor: 0n });
    await expect(credit(id, [1n, 0n])).rejects.toMatchObject({ code: 'credit_note_over' });
    await expect(pay(id, { amountMinor: 1n })).rejects.toMatchObject({
      code: 'invoice_not_payable',
    });
    expect(number).toBe(got.invoice.number);
  });

  it('split CGST and SGST as the invoice did', async () => {
    const { id } = await issued(local);
    await credit(id, [0n, 333_333n]);
    expect((await read(id)).settled.creditNotes[0]).toMatchObject({
      subtotalMinor: 333_333n,
      cgstMinor: 30_000n,
      sgstMinor: 30_000n,
      igstMinor: 0n,
    });
  });

  it('stop at what a line holds and what’s unpaid', async () => {
    const { id } = await issued();
    await expect(credit(id, [6_000_001n, 0n])).rejects.toMatchObject({ code: 'credit_note_line' });
    await expect(credit(id, [0n, 0n])).rejects.toMatchObject({ code: 'credit_note_empty' });
    await expect(credit(id, [1n, 0n], finance, now, '  ')).rejects.toMatchObject({
      code: 'credit_note_reason',
    });
    await pay(id, { amountMinor: 11_000_000n });
    await expect(credit(id, [6_000_000n, 0n])).rejects.toMatchObject({ code: 'credit_note_over' });
    await expect(credit(await draft(), [1n, 0n])).rejects.toMatchObject({
      code: 'credit_note_not_issued',
    });
    await expect(
      credit(id, [1_000n, 0n], finance, new Date('2026-10-01T06:00:00Z')),
    ).rejects.toMatchObject({ code: 'credit_note_date' });
  });

  it('two at once never credit the same money, and leave no gap in the series', async () => {
    const { id } = await issued();
    const results = await Promise.allSettled(
      [0, 1, 2].map(() => credit(id, [6_000_000n, 1_000_000n])),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect((await read(id)).invoice.creditedMinor).toBe(8_260_000n);
    const list = await t.admin`select number from credit_notes where workspace_id = ${ws}
      and financial_year = '26-27' order by number`;
    expect(list.map((r) => r.number)).toEqual(
      list.map((_, i) => `CN/26-27/${String(i + 1).padStart(3, '0')}`),
    );
  });

  it('a credit note and a payment at once settle no more than the invoice', async () => {
    const { id } = await issued();
    const results = await Promise.allSettled([
      credit(id, [6_000_000n, 4_000_000n]),
      pay(id, { amountMinor: 11_800_000n }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect((await read(id)).invoice).toMatchObject({ status: 'paid', dueMinor: 0n });
  });

  it('start again from 001 in April', async () => {
    const { id } = await issued();
    const april = new Date('2027-04-02T06:00:00Z');
    expect((await credit(id, [1_000n, 0n], finance, april)).number).toBe('CN/27-28/001');
  });

  it('never change once issued, and have to add up', async () => {
    const { id } = await issued();
    const note = await credit(id, [1_000_000n, 0n]);
    await expect(
      as(owner, (tx) =>
        tx.update(creditNotes).set({ totalMinor: 1n }).where(eq(creditNotes.id, note.id)),
      ),
    ).rejects.toThrow();
    for (const table of ['credit_notes', 'credit_note_items'] as const) {
      const key = table === 'credit_notes' ? 'id' : 'credit_note_id';
      await expect(
        t.admin`delete from ${t.admin(table)} where ${t.admin(key)} = ${note.id}`,
      ).rejects.toThrow('credit_note_locked');
    }
    const { items } = await read(id);
    // A line added afterwards, and a note whose lines don't make its total.
    const line = {
      workspaceId: ws,
      invoiceItemId: items[1]!.id,
      position: 0,
      description: 'x',
      taxRateBp: 0,
      taxableMinor: 1_000n,
      igstMinor: 180n,
      amountMinor: 1_180n,
    };
    await expect(
      as(finance, (tx) => tx.insert(creditNoteItems).values({ ...line, creditNoteId: note.id })),
    ).rejects.toThrow('credit_note_invalid');
    const head = {
      workspaceId: ws,
      invoiceId: id,
      clientId: client,
      number: '',
      financialYear: '',
      type: 'tax_invoice' as const,
      currency: 'INR',
      baseCurrency: 'INR',
      issueOn: '2026-10-27',
      reason: 'x',
      subtotalMinor: 2_000n,
      igstMinor: 360n,
      totalMinor: 2_360n,
    };
    await expect(
      as(finance, async (tx) => {
        const [n] = await tx.insert(creditNotes).values(head).returning({ id: creditNotes.id });
        await tx.insert(creditNoteItems).values({ ...line, creditNoteId: n!.id });
      }),
    ).rejects.toThrow('credit_note_invalid');
    // Another invoice's line, and tax that isn't the line's.
    const other = await read((await issued()).id);
    for (const bad of [
      { invoiceItemId: other.items[0]!.id },
      { igstMinor: 0n, amountMinor: 1_000n },
      { cgstMinor: 180n, igstMinor: 0n },
    ])
      await expect(
        as(finance, async (tx) => {
          const [n] = await tx.insert(creditNotes).values(head).returning({ id: creditNotes.id });
          await tx.insert(creditNoteItems).values({ ...line, ...bad, creditNoteId: n!.id });
        }),
      ).rejects.toThrow();
    expect((await read(id)).settled.creditNotes).toHaveLength(1);
  });
});

describe('“I’ve paid”', () => {
  it('from the pay link waits for finance and settles nothing', async () => {
    const { id, token, number } = await issued();
    const made = await say(token);
    expect(made.workspaceId).toBe(ws);
    const got = await read(id);
    expect(got.invoice).toMatchObject({ status: 'issued', dueMinor: 11_800_000n });
    expect(got.settled.claim).toMatchObject({
      amountMinor: 10_800_000n,
      source: 'pay_link',
      submittedBy: null,
      reference: '429900112233',
    });
    expect(await as(finance, (tx) => listOpenClaims(tx, ws))).toMatchObject([
      { id: made.id, invoiceNumber: number, clientName: 'Example Acme Labs' },
    ]);
    const notes = await as(finance, (tx) => listNotifications(tx, ws));
    expect(notes.some((n) => n.kind === 'payment.claimed')).toBe(true);
    const mail = await t.admin`select to_email from email_outbox where kind = 'payment.claimed'
      and payload->>'invoiceId' = ${id} order by to_email`;
    expect(mail.map((m) => m.to_email)).toEqual(['kiran@onestop.in', 'meera@onestop.in']);
    await expect(say(token)).rejects.toMatchObject({ code: 'claim_open' });
    await expect(say('not-a-token')).rejects.toMatchObject({ code: 'invoice_link_invalid' });
  });

  it('checks the amount, the day and the invoice', async () => {
    const { id, token } = await issued();
    for (const amountMinor of [0n, -1n, 11_800_001n])
      await expect(say(token, { amountMinor })).rejects.toMatchObject({ code: 'claim_amount' });
    for (const paidOn of ['2999-01-01', '2020-01-01'])
      await expect(say(token, { paidOn })).rejects.toMatchObject({ code: 'claim_date' });
    await expect(say(token, { reference: 'x'.repeat(61) })).rejects.toMatchObject({
      code: 'claim_reference',
    });
    await pay(id, { amountMinor: 11_800_000n });
    await expect(say(token)).rejects.toMatchObject({ code: 'claim_settled' });
  });

  it('two at once leave one', async () => {
    const { id, token } = await issued();
    const results = await Promise.allSettled([say(token), say(token), say(token)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await t.admin`select 1 from payment_claims where invoice_id = ${id}`).toHaveLength(1);
  });

  it('holds reminders for three days, then they go out again', async () => {
    const made = new Date();
    const day = (n: number) => new Date(made.getTime() + n * 86_400_000);
    // Due the day after tomorrow: "on the due date" falls inside the pause.
    const due = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(day(2));
    const { id, token } = await issued(client, { dueOn: due }, day(-1));
    const goesOut = async (at: Date) =>
      (await remindersDue(t.db, ws, at)).some((r) => r.invoiceId === id);
    expect(await goesOut(day(2))).toBe(true);
    await say(token);
    expect(await goesOut(day(2))).toBe(false);
    expect(await goesOut(day(3))).toBe(true);
    const view = (await as(owner, (tx) => getInvoice(tx, id, { now: day(2) })))!;
    expect(view.reminders!.some((r) => r.state === 'paused')).toBe(true);
    await as(finance, async (tx) => {
      const c = (await listOpenClaims(tx, ws)).find((x) => x.invoiceId === id)!;
      await dismissClaim(tx, c.id, finance.userId);
    });
    expect(await goesOut(day(2))).toBe(true);
  });

  it('becomes a payment only when someone who writes invoices confirms it', async () => {
    const { id, token } = await issued();
    const { id: claimId } = await say(token);
    const input = { amountMinor: 10_800_000n, receivedOn: '2026-10-27', method: 'upi' as const };
    for (const s of [member, lead, outsider, contact]) {
      await expect(
        as(s, (tx) => confirmClaim(tx, claimId, input, s.userId, now)),
      ).rejects.toMatchObject({ code: 'claim_not_found' });
      await expect(
        as(s, (tx) => tx.execute(sql`select decide_payment_claim(${claimId}::uuid, null)`)),
      ).rejects.toThrow();
    }
    // Not by hand, and not with another invoice's payment.
    await expect(
      as(finance, (tx) =>
        tx.update(paymentClaims).set({ status: 'dismissed' }).where(eq(paymentClaims.id, claimId)),
      ),
    ).rejects.toThrow();
    const elsewhere = await pay((await issued()).id, { amountMinor: 1_000n });
    await expect(
      as(finance, (tx) =>
        tx.execute(sql`select decide_payment_claim(${claimId}::uuid, ${elsewhere}::uuid)`),
      ),
    ).rejects.toMatchObject({ cause: { message: 'payment_not_found' } });
    const both = await Promise.allSettled([
      as(finance, (tx) => confirmClaim(tx, claimId, { ...input, ...withTds }, finance.userId, now)),
      as(owner, (tx) => confirmClaim(tx, claimId, { ...input, ...withTds }, owner.userId, now)),
    ]);
    expect(both.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const got = await read(id);
    expect(got.invoice).toMatchObject({ status: 'paid', dueMinor: 0n });
    expect(got.payments).toHaveLength(1);
    const [c] = await t.admin`select status, payment_id, decided_by from payment_claims
      where id = ${claimId}`;
    expect(c).toMatchObject({ status: 'confirmed', payment_id: got.payments[0]!.id });
    await expect(
      as(finance, (tx) => dismissClaim(tx, claimId, finance.userId)),
    ).rejects.toMatchObject({ code: 'claim_decided' });
    await expect(
      t.admin`update payment_claims set status = 'dismissed', payment_id = null where id = ${claimId}`,
    ).rejects.toThrow('claim_decided');
  });

  it('closes by itself when the invoice is settled another way or cancelled', async () => {
    const paid = await issued();
    const { id: a } = await say(paid.token);
    await pay(paid.id, { amountMinor: 11_800_000n });
    const gone = await issued();
    const { id: b } = await say(gone.token);
    await as(owner, (tx) => cancelInvoice(tx, gone.id, owner.userId));
    const rows =
      await t.admin`select status, decided_by from payment_claims where id in (${a}, ${b})`;
    expect(rows).toEqual([
      { status: 'dismissed', decided_by: null },
      { status: 'dismissed', decided_by: null },
    ]);
  });

  it('comes from the client’s own contact in the portal, for their invoices only', async () => {
    const { id } = await issued();
    const other = await issued(local);
    const input = { amountMinor: 11_800_000n, paidOn: today(), method: 'bank_transfer' as const };
    for (const [s, invoiceId] of [
      [contact, other.id],
      [outsider, id],
      [member, id],
      [contact, await draft()],
    ] as const)
      await expect(as(s, (tx) => claimAsContact(tx, invoiceId, input))).rejects.toMatchObject({
        code: 'invoice_not_found',
      });
    const claimId = await as(contact, (tx) => claimAsContact(tx, id, input));
    await claimNotified(t.db, ws, claimId);
    expect((await read(id)).settled.claim).toMatchObject({
      source: 'portal',
      submittedBy: contact.userId,
    });
    const mine = (await as(contact, (tx) => portalInvoiceList(tx))).find((i) => i.id === id)!;
    expect(mine.claim).toMatchObject({ amountMinor: 11_800_000n });
  });
});

describe('who sees what', () => {
  it('shows a contact what settles their invoices, and the UPI ID', async () => {
    const { id } = await issued();
    await pay(id, { amountMinor: 1_000_000n, tdsMinor: 100_000n, tdsSection: 'x' });
    await credit(id, [0n, 1_000_000n]);
    const list = await as(contact, (tx) => portalInvoiceList(tx));
    expect(list.find((i) => i.id === id)).toMatchObject({
      payments: [{ amountMinor: 1_000_000n, tdsMinor: 100_000n, receipt: {} }],
      creditNotes: [
        {
          totalMinor: 1_180_000n,
          reason: 'Scope reduced',
          items: [{ taxableMinor: 1_000_000n }],
        },
      ],
      claim: null,
    });
    expect((await as(contact, (tx) => portalWorkspace(tx, ws)))?.upiId).toBe('onestop@okbank');
    const [row] = await as(outsider, (tx) =>
      tx.execute<{ id: string | null }>(sql`select portal_upi_id(${ws}::uuid) as id`),
    );
    expect(row!.id).toBeNull();
    expect(await as(outsider, (tx) => portalInvoiceList(tx))).toEqual([]);
  });

  it('keeps every record inside its workspace and the roles that read money', async () => {
    const project = await as(owner, (tx) =>
      createProject(
        tx,
        ws,
        { clientId: client, name: 'Example Menu app', leadMemberId: lead.userId },
        owner.userId,
      ),
    );
    const { id, token } = await issued(client, { projectId: project });
    await pay(id, { amountMinor: 1_000_000n, tdsMinor: 100_000n, tdsSection: 'x' });
    await credit(id, [0n, 1_000_000n]);
    await say(token, { amountMinor: 1_000n });
    const tables = [receipts, tdsCertificates, paymentClaims, creditNotes, creditNoteItems];
    for (const table of tables) {
      for (const s of [outsider, member, contact])
        expect(await as(s, (tx) => tx.select().from(table))).toEqual([]);
      expect((await as(finance, (tx) => tx.select().from(table))).length).toBeGreaterThan(0);
      // A project lead sees their own project's, and no one else's.
      const seen = await as(lead, (tx) => tx.select().from(table));
      expect(seen).toHaveLength(1);
    }
    const forged = { workspaceId: otherWs, invoiceId: id, issueOn: '2026-10-28' };
    const [p] = await as(owner, (tx) =>
      tx.select().from(payments).where(eq(payments.invoiceId, id)),
    );
    await expect(
      as(outsider, (tx) =>
        tx
          .insert(receipts)
          .values({ ...forged, paymentId: p!.id, number: 'x', financialYear: 'x' }),
      ),
    ).rejects.toMatchObject({ cause: { message: 'payment_not_found' } });
    await expect(
      as(outsider, (tx) =>
        tx.insert(creditNotes).values({
          ...forged,
          clientId: client,
          number: 'x',
          financialYear: 'x',
          type: 'tax_invoice',
          currency: 'INR',
          baseCurrency: 'INR',
          reason: 'x',
          subtotalMinor: 100n,
          totalMinor: 100n,
        }),
      ),
    ).rejects.toMatchObject({ cause: { message: 'invoice_not_found' } });
    for (const s of [lead, member]) await expect(credit(id, [0n, 1_000n], s)).rejects.toThrow();
    await expect(
      as(outsider, (tx) =>
        issueCreditNote(tx, id, { taxable: [1n], reason: 'x' }, outsider.userId),
      ),
    ).rejects.toMatchObject({ code: 'invoice_not_found' });
  });

  it('gives no one without a role the functions behind it', async () => {
    const calls = [
      sql`select claim_payment(${ws}::uuid, 1, current_date, 'upi', null)`,
      sql`select portal_settlements()`,
      sql`select portal_upi_id(${ws}::uuid)`,
      sql`select decide_payment_claim(${ws}::uuid, null)`,
      sql`select set_tds_certificate(${ws}::uuid, null)`,
      sql`select next_series_number(${ws}::uuid, 'receipt', '26-27')`,
    ];
    for (const q of calls)
      await expect(
        t.db.transaction(async (tx) => {
          await tx.execute(sql`set local role anon`);
          await tx.execute(q);
        }),
      ).rejects.toMatchObject({ cause: { code: '42501' } });
    await expect(
      withService(t.db, ws, (tx) => tx.update(paymentClaims).set({ status: 'dismissed' })),
    ).rejects.toMatchObject({ cause: { code: '42501' } });
  });

  it('exports every new table with the workspace’s data', async () => {
    const all = await as(owner, (tx) => exportWorkspace(tx, ws, owner.userId));
    for (const name of [
      'receipts',
      'tds_certificates',
      'payment_claims',
      'credit_notes',
      'credit_note_items',
    ])
      expect(all.tables[name]!.length).toBeGreaterThan(0);
  });
});

describe('the GST month', () => {
  it('adds up to the invoices and credit notes to the paisa', async () => {
    const at = new Date('2026-08-12T06:00:00Z');
    const odd = [
      { ...website[0]!, rateMinor: 33_333n, quantity: 3 },
      { ...website[1]!, rateMinor: 123_457n, quantity: '1.5', taxRateBp: 1200 },
    ];
    const a = await issued(client, {}, at);
    const b = await issued(local, { items: odd, roundOff: true }, at);
    const c = await issued(abroad, { exchangeRate: '84.20', items: odd }, at);
    const gone = await issued(local, {}, at);
    await as(owner, (tx) => cancelInvoice(tx, gone.id, owner.userId));
    await draft();
    await credit(b.id, [10_001n, 7n], finance, at);
    const month = await as(finance, (tx) => gstMonth(tx, ws, '2026-08'));
    expect(month.invoices.map((i) => i.number).sort()).toEqual(
      [a.number, b.number, c.number, gone.number].sort(),
    );
    const out = gstExport(month.invoices, month.creditNotes);
    const paise = (v: string) => BigInt(v.replace('.', ''));
    const sum = (rows: Record<string, string>[], col: string) =>
      rows.reduce((n, r) => n + paise(r[col]!), 0n);
    const [stored] = await t.admin`select
        sum(case when currency = 'INR' then total_minor else round(total_minor * exchange_rate) end)
          ::bigint::text as total
      from invoices where id in (${a.id}, ${b.id}, ${c.id})`;
    expect(sum(out.invoices, 'Total')).toBe(BigInt(stored!.total as string));
    expect(out.totals.invoicedMinor).toBe(BigInt(stored!.total as string));
    const [noted] = await t.admin`select total_minor from credit_notes where invoice_id = ${b.id}`;
    expect(sum(out.creditNotes, 'Total')).toBe(BigInt(noted!.total_minor as string));
    expect(sum(out.sacSummary, 'Taxable value')).toBe(
      sum(out.invoices, 'Taxable value') - sum(out.creditNotes, 'Taxable value'),
    );
    expect(out.totals.cancelledCount).toBe(1);
  });

  it('is for people who see every invoice', async () => {
    for (const s of [lead, member, outsider])
      await expect(as(s, (tx) => gstMonth(tx, ws, '2026-08'))).rejects.toMatchObject({
        code: 'no_access',
      });
    await expect(as(owner, (tx) => gstMonth(tx, ws, '2026-13'))).rejects.toMatchObject({
      code: 'month_invalid',
    });
  });
});

describe('the UPI ID', () => {
  it('is checked and saved with the settings', async () => {
    const save = (upiId: string | null | undefined, s = owner) =>
      as(s, async (tx) => {
        const w = await workspaceSettings(tx, ws);
        await updateWorkspaceSettings(tx, ws, { ...w, gstin: null, upiId }, s.userId);
      });
    await expect(save('not a upi id')).rejects.toMatchObject({ code: 'upi_id_invalid' });
    await save(' agency.pay@okbank ');
    await save(undefined);
    expect((await as(owner, (tx) => workspaceSettings(tx, ws))).upiId).toBe('agency.pay@okbank');
    await expect(save('mine@okbank', finance)).rejects.toMatchObject({ code: 'no_access' });
    await expect(t.admin`update workspaces set upi_id = 'x y' where id = ${ws}`).rejects.toThrow();
    await save(null);
    expect((await as(owner, (tx) => workspaceSettings(tx, ws))).upiId).toBeNull();
  });
});
