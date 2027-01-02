// India money (M20): TDS certificates, receipts for earlier payments, "I've paid" claims, credit
// notes and the month's GST figures. Amounts come from packages/core; what can't change and the
// two number series are kept by the database (migrations/0033_india_money_rls.sql).
import {
  calculateCreditNote,
  creditAllUnpaid,
  type CreditableLine,
  type CreditNoteTotals,
  type GstCreditNote,
  type GstDocument,
  type GstInvoice,
} from '@agency-os/core';
import { and, asc, desc, eq, gte, inArray, isNull, lt, ne, sql } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import { AccountError, call } from './accounts';
import { withService, type Db, type Tx } from './client';
import { queueEventEmails } from './email';
import { isUuid } from './exists';
import { localDate, recordPayment, type PaymentInput, type PaymentMethod } from './invoices';
import { addAuditEntry, notify } from './platform';
import {
  clients,
  creditNoteItems,
  creditNotes,
  invoiceItems,
  invoices,
  memberships,
  paymentClaims,
  payments,
  receipts,
  tdsCertificates,
  workspaces,
} from './schema';
import { addReceipt, dueOf, settlementRecords, type Receipt } from './settlement';
import { hashToken } from './tokens';

async function zoneOf(tx: Tx, workspaceId: string) {
  const [w] = await tx
    .select({ timeZone: workspaces.timeZone, baseCurrency: workspaces.baseCurrency })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId));
  if (!w) throw new AccountError('no_access');
  return w;
}

// ---- TDS to collect ----

export type TdsRow = typeof tdsCertificates.$inferSelect & {
  clientName: string;
  invoiceNumber: string;
  deductedOn: string;
};

/** Certificates to collect and collected, newest quarter first, then by client. */
export async function listTdsCertificates(tx: Tx, workspaceId: string): Promise<TdsRow[]> {
  const rows = await tx
    .select({
      c: tdsCertificates,
      clientName: clients.name,
      invoiceNumber: invoices.number,
      deductedOn: payments.receivedOn,
    })
    .from(tdsCertificates)
    .innerJoin(clients, eq(clients.id, tdsCertificates.clientId))
    .innerJoin(invoices, eq(invoices.id, tdsCertificates.invoiceId))
    .innerJoin(payments, eq(payments.id, tdsCertificates.paymentId))
    .where(eq(tdsCertificates.workspaceId, workspaceId))
    .orderBy(
      desc(tdsCertificates.financialYear),
      desc(tdsCertificates.quarter),
      asc(clients.name),
      asc(payments.receivedOn),
    );
  return rows.map(({ c, ...r }) => ({ ...c, ...r, invoiceNumber: r.invoiceNumber ?? '' }));
}

/** Marks certificates received on a day (one file usually covers a quarter), or waiting again. */
export async function setTdsCertificates(
  tx: Tx,
  workspaceId: string,
  ids: string[],
  receivedOn: string | null,
  actorId: string,
) {
  const wanted = [...new Set(ids)];
  const found = wanted.every(isUuid)
    ? (await listTdsCertificates(tx, workspaceId)).filter((c) => wanted.includes(c.id))
    : [];
  if (!found.length || found.length !== wanted.length)
    throw new AccountError('tds_certificate_not_found');
  for (const c of found)
    await call(() =>
      tx.execute(sql`select set_tds_certificate(${c.id}::uuid, ${receivedOn}::date)`),
    );
  await addAuditEntry(tx, {
    workspaceId,
    actorId,
    action: receivedOn ? 'tds.certificate_received' : 'tds.certificate_waiting',
    subjectType: 'client',
    subjectId: found[0]!.clientId,
    changes: {
      subject: [...new Set(found.map((c) => c.clientName))].join(', '),
      detail: found.map((c) => c.invoiceNumber).join(', '),
    },
  });
}

// ---- Receipts ----

/** The receipt of a payment recorded before receipts were made, or the one it already has. */
export async function receiptFor(
  tx: Tx,
  paymentId: string,
  actorId: string,
  now = new Date(),
): Promise<Receipt> {
  if (!isUuid(paymentId)) throw new AccountError('payment_not_found');
  const [p] = await tx.select().from(payments).where(eq(payments.id, paymentId));
  if (!p) throw new AccountError('payment_not_found');
  const [made] = await tx.select().from(receipts).where(eq(receipts.paymentId, p.id));
  if (made) return made;
  const { timeZone } = await zoneOf(tx, p.workspaceId);
  const receipt = await addReceipt(tx, p, localDate(now, timeZone), actorId);
  await addAuditEntry(tx, {
    workspaceId: p.workspaceId,
    actorId,
    action: 'receipt.made',
    subjectType: 'invoice',
    subjectId: p.invoiceId,
    changes: { number: receipt.number },
  });
  return receipt;
}

// ---- "I've paid" ----

export type ClaimInput = {
  amountMinor: bigint;
  paidOn: string;
  method: PaymentMethod;
  reference?: string | null;
};

async function claim(tx: Tx, invoiceId: string, input: ClaimInput): Promise<string> {
  if (!isUuid(invoiceId)) throw new AccountError('invoice_not_found');
  const [row] = await call(() =>
    tx.execute<{ id: string }>(sql`select claim_payment(${invoiceId}::uuid,
      ${input.amountMinor.toString()}::bigint, ${input.paidOn}::date,
      ${input.method}::payment_method, ${input.reference ?? null}) as id`),
  );
  return row!.id;
}

/** Tells owners and finance that a client says they've paid. Service role. */
async function claimMadeNotice(tx: Tx, workspaceId: string, claimId: string) {
  const [c] = await tx
    .select({ claim: paymentClaims, number: invoices.number, client: clients.name })
    .from(paymentClaims)
    .innerJoin(invoices, eq(invoices.id, paymentClaims.invoiceId))
    .innerJoin(clients, eq(clients.id, invoices.clientId))
    .where(and(eq(paymentClaims.id, claimId), eq(paymentClaims.workspaceId, workspaceId)));
  if (!c) return;
  const people = await tx
    .select({ userId: memberships.userId })
    .from(memberships)
    .where(
      and(
        eq(memberships.workspaceId, workspaceId),
        inArray(memberships.role, ['owner', 'finance']),
        eq(memberships.status, 'active'),
      ),
    );
  const event = {
    kind: 'payment.claimed' as const,
    key: claimId,
    workspaceId,
    userIds: people.map((p) => p.userId),
    contactEmails: [],
    payload: {
      invoiceId: c.claim.invoiceId,
      number: c.number,
      client: c.client,
      amountMinor: c.claim.amountMinor.toString(),
      currency: c.claim.currency,
    },
  };
  const sent = await notify(tx, event);
  await queueEventEmails(tx, event, sent.email);
}

/** From the pay page: the link is the key, as it is for reading the invoice. */
export async function claimByPayLink(db: Db, token: string, input: ClaimInput) {
  const workspaceId = await db.transaction(async (tx) => {
    await tx.execute(sql`set local role anon`);
    const [row] = await tx.execute<{ ws: string | null }>(
      sql`select invoice_link_workspace(${hashToken(token)}) as ws`,
    );
    return row?.ws ?? null;
  });
  if (!workspaceId) throw new AccountError('invoice_link_invalid');
  return withService(db, workspaceId, async (tx, ws) => {
    const [inv] = await tx
      .select({ id: invoices.id })
      .from(invoices)
      .where(and(eq(invoices.workspaceId, ws), eq(invoices.publicTokenHash, hashToken(token))));
    if (!inv) throw new AccountError('invoice_link_invalid');
    const id = await claim(tx, inv.id, input);
    await claimMadeNotice(tx, ws, id);
    return { id, workspaceId: ws };
  });
}

/** From the portal, as the client's own contact. Then claimNotified() tells the agency. */
export async function claimAsContact(tx: Tx, invoiceId: string, input: ClaimInput) {
  return claim(tx, invoiceId, input);
}

export async function claimNotified(db: Db, workspaceId: string, claimId: string) {
  await withService(db, workspaceId, (tx, ws) => claimMadeNotice(tx, ws, claimId));
}

export type ClaimRow = typeof paymentClaims.$inferSelect & {
  invoiceNumber: string;
  clientName: string;
};

/** Claims waiting for an answer, oldest first. */
export async function listOpenClaims(tx: Tx, workspaceId: string): Promise<ClaimRow[]> {
  const rows = await tx
    .select({ c: paymentClaims, invoiceNumber: invoices.number, clientName: clients.name })
    .from(paymentClaims)
    .innerJoin(invoices, eq(invoices.id, paymentClaims.invoiceId))
    .innerJoin(clients, eq(clients.id, invoices.clientId))
    .where(and(eq(paymentClaims.workspaceId, workspaceId), eq(paymentClaims.status, 'open')))
    .orderBy(asc(paymentClaims.createdAt));
  return rows.map(({ c, ...r }) => ({ ...c, ...r, invoiceNumber: r.invoiceNumber ?? '' }));
}

async function openClaim(tx: Tx, claimId: string) {
  const [c] = isUuid(claimId)
    ? await tx.select().from(paymentClaims).where(eq(paymentClaims.id, claimId)).limit(1)
    : [];
  if (!c) throw new AccountError('claim_not_found');
  if (c.status !== 'open') throw new AccountError('claim_decided');
  return c;
}

const decide = (tx: Tx, claimId: string, paymentId: string | null) =>
  call(() => tx.execute(sql`select decide_payment_claim(${claimId}::uuid, ${paymentId}::uuid)`));

/**
 * The money is there: records the payment as it arrived (the amount, date and TDS can differ from
 * what the client wrote) and answers the claim with it, together or not at all.
 */
export async function confirmClaim(
  tx: Tx,
  claimId: string,
  input: PaymentInput,
  actorId: string,
  now = new Date(),
) {
  const c = await openClaim(tx, claimId);
  const paymentId = await recordPayment(tx, c.invoiceId, input, actorId, now);
  await decide(tx, claimId, paymentId);
  return { paymentId, invoiceId: c.invoiceId };
}

/** The money isn't there: reminders go out again. Nothing else changes on the invoice. */
export async function dismissClaim(tx: Tx, claimId: string, actorId: string) {
  const c = await openClaim(tx, claimId);
  await decide(tx, claimId, null);
  const [inv] = await tx
    .select({ number: invoices.number })
    .from(invoices)
    .where(eq(invoices.id, c.invoiceId));
  await addAuditEntry(tx, {
    workspaceId: c.workspaceId,
    actorId,
    action: 'claim.dismissed',
    subjectType: 'invoice',
    subjectId: c.invoiceId,
    changes: { number: inv?.number, amountMinor: c.amountMinor.toString() },
  });
  return c.invoiceId;
}

// ---- Credit notes ----

export type CreditNoteDraft = {
  lines: (CreditableLine & { invoiceItemId: string; description: string })[];
  /** Still unpaid, which is the most a credit note can be for. */
  unpaidMinor: bigint;
  /** What would credit all of it, line by line, before GST. */
  allTaxable: bigint[];
};

const ITEM_AMOUNTS = ['taxableMinor', 'cgstMinor', 'sgstMinor', 'igstMinor'] as const;

/** What can still be credited on an issued invoice: nothing is saved until it's issued. */
export async function draftCreditNote(tx: Tx, invoiceId: string): Promise<CreditNoteDraft> {
  const [inv] = isUuid(invoiceId)
    ? await tx.select().from(invoices).where(eq(invoices.id, invoiceId))
    : [];
  if (!inv) throw new AccountError('invoice_not_found');
  if (inv.status === 'draft' || inv.status === 'cancelled')
    throw new AccountError('credit_note_not_issued');
  const [items, records] = await Promise.all([
    tx
      .select()
      .from(invoiceItems)
      .where(eq(invoiceItems.invoiceId, inv.id))
      .orderBy(asc(invoiceItems.position)),
    settlementRecords(tx, [inv.id]),
  ]);
  const earlier = records(inv.id).creditNotes.flatMap((n) => n.items);
  const lines = items.map((i) => {
    const credited = { taxableMinor: 0n, cgstMinor: 0n, sgstMinor: 0n, igstMinor: 0n };
    for (const e of earlier)
      if (e.invoiceItemId === i.id) for (const k of ITEM_AMOUNTS) credited[k] += e[k];
    return {
      invoiceItemId: i.id,
      description: i.description,
      taxRateBp: i.taxRateBp,
      taxableMinor: i.taxableMinor,
      cgstMinor: i.cgstMinor,
      sgstMinor: i.sgstMinor,
      igstMinor: i.igstMinor,
      credited,
    };
  });
  const unpaidMinor = dueOf(inv);
  return { lines, unpaidMinor, allTaxable: creditAllUnpaid(lines, unpaidMinor) };
}

const CREDIT_ERRORS = {
  empty: 'credit_note_empty',
  line: 'credit_note_line',
  unpaid: 'credit_note_over',
} as const;

/** The credit note these amounts make, as it would be issued. */
export function totalsOfCredit(draft: CreditNoteDraft, taxable: bigint[]): CreditNoteTotals {
  const made = calculateCreditNote(draft.lines, taxable, draft.unpaidMinor);
  if (!made.ok) throw new AccountError(CREDIT_ERRORS[made.error]);
  return made.note;
}

/**
 * Issues a credit note for an amount before GST on each of the invoice's lines, in order. The
 * database checks it against the invoice again, numbers it and settles the invoice with it.
 */
export async function issueCreditNote(
  tx: Tx,
  invoiceId: string,
  input: { taxable: bigint[]; reason: string },
  actorId: string,
  now = new Date(),
) {
  const draft = await draftCreditNote(tx, invoiceId);
  const note = totalsOfCredit(draft, input.taxable);
  const [inv] = await tx.select().from(invoices).where(eq(invoices.id, invoiceId));
  const { timeZone } = await zoneOf(tx, inv!.workspaceId);
  const id = uuidv7();
  const [made] = await call(() =>
    tx
      .insert(creditNotes)
      .values({
        id,
        workspaceId: inv!.workspaceId,
        invoiceId,
        issueOn: localDate(now, timeZone),
        reason: input.reason.trim(),
        subtotalMinor: note.subtotalMinor,
        cgstMinor: note.cgstMinor,
        sgstMinor: note.sgstMinor,
        igstMinor: note.igstMinor,
        roundOffMinor: note.roundOffMinor,
        totalMinor: note.totalMinor,
        createdBy: actorId,
        // The database takes these from the invoice and the series.
        clientId: inv!.clientId,
        number: '',
        financialYear: '',
        type: inv!.type,
        currency: inv!.currency,
        baseCurrency: inv!.baseCurrency,
      })
      .returning({ number: creditNotes.number }),
  );
  await call(() =>
    tx.insert(creditNoteItems).values(
      note.lines.flatMap((l, n) =>
        l.taxableMinor > 0n
          ? [
              {
                workspaceId: inv!.workspaceId,
                creditNoteId: id,
                invoiceItemId: draft.lines[n]!.invoiceItemId,
                position: n,
                description: draft.lines[n]!.description,
                taxRateBp: draft.lines[n]!.taxRateBp,
                ...l,
              },
            ]
          : [],
      ),
    ),
  );
  await addAuditEntry(tx, {
    workspaceId: inv!.workspaceId,
    actorId,
    action: 'credit_note.issued',
    subjectType: 'invoice',
    subjectId: invoiceId,
    changes: {
      number: made!.number,
      invoice: inv!.number,
      totalMinor: note.totalMinor.toString(),
      currency: inv!.currency,
    },
  });
  return { id, number: made!.number };
}

/** The invoice a credit note is for; null when it doesn't exist or the person can't see it. */
export async function creditNoteInvoice(tx: Tx, id: string): Promise<string | null> {
  if (!isUuid(id)) return null;
  const [n] = await tx
    .select({ invoiceId: creditNotes.invoiceId })
    .from(creditNotes)
    .where(eq(creditNotes.id, id));
  return n?.invoiceId ?? null;
}

// ---- The month's GST figures ----

/** A month's issued invoices (cancelled ones keep their number) and credit notes, for gstExport(). */
export async function gstMonth(
  tx: Tx,
  workspaceId: string,
  month: string,
): Promise<{ invoices: GstInvoice[]; creditNotes: GstCreditNote[] }> {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new AccountError('month_invalid');
  // Everyone's invoices or none: a list with some missing would look complete.
  const [scope] = await tx.execute<{ ok: boolean }>(
    sql`select permission_scope(${workspaceId}::uuid, 'invoices.read') = 'all' as ok`,
  );
  if (!scope?.ok) throw new AccountError('no_access');
  const first = `${month}-01`;
  const next = sql`(${first}::date + interval '1 month')::date`;
  const issued = await tx
    .select({ inv: invoices, client: clients.name, gstin: clients.gstin })
    .from(invoices)
    .innerJoin(clients, eq(clients.id, invoices.clientId))
    .where(
      and(
        eq(invoices.workspaceId, workspaceId),
        ne(invoices.status, 'draft'),
        isNull(invoices.deletedAt),
        gte(invoices.issueOn, first),
        lt(invoices.issueOn, next),
      ),
    );
  const notes = await tx
    .select({
      note: creditNotes,
      client: clients.name,
      gstin: clients.gstin,
      invoiceNumber: invoices.number,
    })
    .from(creditNotes)
    .innerJoin(clients, eq(clients.id, creditNotes.clientId))
    .innerJoin(invoices, eq(invoices.id, creditNotes.invoiceId))
    .where(
      and(
        eq(creditNotes.workspaceId, workspaceId),
        gte(creditNotes.issueOn, first),
        lt(creditNotes.issueOn, next),
      ),
    );
  const ids = issued.map((r) => r.inv.id);
  const items = ids.length
    ? await tx.select().from(invoiceItems).where(inArray(invoiceItems.invoiceId, ids))
    : [];
  const noteIds = notes.map((r) => r.note.id);
  const noteItems = noteIds.length
    ? await tx.select().from(creditNoteItems).where(inArray(creditNoteItems.creditNoteId, noteIds))
    : [];
  type Head = Pick<
    typeof creditNotes.$inferSelect,
    | 'type'
    | 'hasLut'
    | 'placeOfSupplyCode'
    | 'exportCountry'
    | 'currency'
    | 'baseCurrency'
    | 'exchangeRate'
    | 'roundOffMinor'
    | 'totalMinor'
  >;
  const document = (
    d: Head & { number: string | null; issueOn: string | null },
    party: { client: string; gstin: string | null },
    lines: (Omit<GstDocument['lines'][number], 'sac'> & { sacCode: string | null })[],
  ): GstDocument => ({
    number: d.number ?? '',
    issuedOn: d.issueOn ?? '',
    type: d.type,
    hasLut: d.hasLut,
    client: party.client,
    clientGstin: party.gstin,
    placeOfSupply: d.placeOfSupplyCode ?? d.exportCountry ?? '',
    currency: d.currency,
    rateToInr: d.currency !== 'INR' && d.baseCurrency === 'INR' ? d.exchangeRate : null,
    roundOffMinor: d.roundOffMinor,
    totalMinor: d.totalMinor,
    lines: lines.map((l) => ({
      sac: l.sacCode,
      taxRateBp: l.taxRateBp,
      taxableMinor: l.taxableMinor,
      cgstMinor: l.cgstMinor,
      sgstMinor: l.sgstMinor,
      igstMinor: l.igstMinor,
    })),
  });
  return {
    invoices: issued.map(({ inv, ...party }) => ({
      ...document(
        inv,
        party,
        items.filter((i) => i.invoiceId === inv.id),
      ),
      cancelled: inv.status === 'cancelled',
    })),
    creditNotes: notes.map(({ note, invoiceNumber, ...party }) => ({
      ...document(
        note,
        party,
        noteItems.filter((i) => i.creditNoteId === note.id),
      ),
      invoiceNumber: invoiceNumber ?? '',
      reason: note.reason,
    })),
  };
}
