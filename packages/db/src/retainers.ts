// Retainers (M19): work billed every month, quarter or year. Billing days, periods and amounts come
// from packages/core (retainers.ts); what can't change, and one live invoice for each period, is
// enforced by the database (the retainers_rls migration). Invoices are only ever made as drafts,
// through createInvoice, so tax, currency and numbering work as for any other.
import {
  addDays,
  formatPeriod,
  parseRetainerPeriodId,
  periodIsBilled,
  priceOn,
  readPauses,
  readRetainerLines,
  retainerAmount,
  retainerInvoiceLines,
  retainerPeriodId,
  retainerPeriods as periodsOf,
  retainerStatus,
  startsPaused,
  storeRetainerLines,
  type RetainerLine,
  type RetainerPause,
  type RetainerPeriod,
  type RetainerTerms,
} from '@agency-os/core';
import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import { AccountError, call } from './accounts';
import type { Tx } from './client';
import { isUuid } from './exists';
import { createInvoice, localDate } from './invoices';
import {
  auditLog,
  clients,
  invoices,
  projects,
  retainerPeriods,
  retainerPrices,
  retainers,
  workspaces,
} from './schema';

export type RetainerRow = typeof retainers.$inferSelect;

export type RetainerInput = {
  clientId: string;
  projectId?: string | null;
  name: string;
  /** Defaults to the client's currency. */
  currency?: string;
  billingDay: number;
  every: RetainerTerms['every'];
  timing: RetainerTerms['timing'];
  first: RetainerTerms['first'];
  startsOn: string;
  endsOn?: string | null;
  lines: RetainerLine[];
  isExample?: boolean;
};

export type RetainerPriceView = {
  fromOn: string;
  lines: RetainerLine[];
  amountMinor: bigint;
  tellClient: boolean;
};

export type RetainerInvoiceView = {
  id: string;
  number: string | null;
  status: (typeof invoices.$inferSelect)['status'];
  currency: string;
  totalMinor: bigint;
  dueOn: string;
};

/** A retainer with its prices (earliest first) and the periods that have been invoiced. */
export type RetainerRecord = {
  id: string;
  workspaceId: string;
  clientId: string;
  clientName: string;
  projectId: string | null;
  projectName: string | null;
  name: string;
  currency: string;
  terms: RetainerTerms;
  prices: RetainerPriceView[];
  billed: { startsOn: string; endsOn: string; invoice: RetainerInvoiceView | null }[];
  isExample: boolean;
  createdAt: Date;
};

const termsOf = (r: RetainerRow): RetainerTerms => ({
  startsOn: r.startsOn,
  endsOn: r.endsOn,
  billingDay: r.billingDay,
  every: r.every,
  timing: r.timing,
  first: r.firstPart,
  pausedOn: r.pausedOn,
  pauses: readPauses(r.pauses),
});

const live = (invoice: { status: string } | null) =>
  invoice !== null && invoice.status !== 'cancelled';

async function todayIn(tx: Tx, workspaceId: string, now: Date) {
  const [ws] = await tx
    .select({ timeZone: workspaces.timeZone, terms: workspaces.paymentTermsDays })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId));
  if (!ws) throw new AccountError('no_access');
  return { today: localDate(now, ws.timeZone), paymentTermsDays: ws.terms };
}

/** The workspace's retainers, newest first; those of deleted clients are left out. */
export async function listRetainers(
  tx: Tx,
  workspaceId: string,
  filter: { id?: string; clientId?: string } = {},
): Promise<RetainerRecord[]> {
  if ((filter.id && !isUuid(filter.id)) || (filter.clientId && !isUuid(filter.clientId))) return [];
  // The client by the retainer's own rule: a project lead may read one without its client record.
  const rows = await tx
    .select({
      r: retainers,
      clientName: clients.name,
      clientDeletedAt: clients.deletedAt,
      projectName: projects.name,
    })
    .from(retainers)
    .leftJoin(clients, eq(clients.id, retainers.clientId))
    .leftJoin(projects, and(eq(projects.id, retainers.projectId), isNull(projects.deletedAt)))
    .where(
      and(
        eq(retainers.workspaceId, workspaceId),
        filter.id ? eq(retainers.id, filter.id) : undefined,
        filter.clientId ? eq(retainers.clientId, filter.clientId) : undefined,
      ),
    )
    .orderBy(desc(retainers.createdAt), desc(retainers.id));
  const found = rows.filter((r) => !r.clientDeletedAt);
  if (found.length === 0) return [];
  const ids = found.map((x) => x.r.id);
  const prices = await tx
    .select()
    .from(retainerPrices)
    .where(inArray(retainerPrices.retainerId, ids))
    .orderBy(asc(retainerPrices.fromOn));
  const billed = await tx
    .select({
      p: retainerPeriods,
      invoice: {
        id: invoices.id,
        number: invoices.number,
        status: invoices.status,
        currency: invoices.currency,
        totalMinor: invoices.totalMinor,
        dueOn: invoices.dueOn,
      },
    })
    .from(retainerPeriods)
    .leftJoin(invoices, eq(invoices.id, retainerPeriods.invoiceId))
    .where(inArray(retainerPeriods.retainerId, ids))
    .orderBy(asc(retainerPeriods.startsOn));
  return found.map(({ r, clientName, projectName }) => ({
    id: r.id,
    workspaceId: r.workspaceId,
    clientId: r.clientId,
    clientName: clientName ?? 'Client',
    projectId: r.projectId,
    projectName,
    name: r.name,
    currency: r.currency,
    terms: termsOf(r),
    prices: prices
      .filter((p) => p.retainerId === r.id)
      .map((p) => ({
        fromOn: p.fromOn,
        lines: readRetainerLines(p.lines),
        amountMinor: p.amountMinor,
        tellClient: p.tellClient,
      })),
    billed: billed
      .filter((b) => b.p.retainerId === r.id)
      .map((b) => ({ startsOn: b.p.startsOn, endsOn: b.p.endsOn, invoice: b.invoice })),
    isExample: r.isExample,
    createdAt: r.createdAt,
  }));
}

export async function getRetainer(
  tx: Tx,
  workspaceId: string,
  id: string,
): Promise<RetainerRecord | null> {
  return (await listRetainers(tx, workspaceId, { id }))[0] ?? null;
}

async function audit(
  tx: Tx,
  r: Pick<RetainerRow, 'id' | 'workspaceId'>,
  action: string,
  actorId: string | null,
  changes: Record<string, unknown>,
) {
  await tx.insert(auditLog).values({
    workspaceId: r.workspaceId,
    actorId,
    action,
    subjectType: 'retainer',
    subjectId: r.id,
    changes,
  });
}

function priceValues(lines: RetainerLine[]) {
  if (lines.length === 0) throw new AccountError('retainer_lines_required');
  const amountMinor = retainerAmount(lines);
  if (amountMinor <= 0n) throw new AccountError('retainer_lines_required');
  return { lines: storeRetainerLines(lines), amountMinor };
}

/** A new retainer with its first price. Nothing is invoiced until its billing day. */
export async function createRetainer(
  tx: Tx,
  workspaceId: string,
  input: RetainerInput,
  actorId: string,
): Promise<string> {
  const name = input.name.trim();
  if (!name) throw new AccountError('retainer_name_required');
  const price = priceValues(input.lines);
  const [client] = isUuid(input.clientId)
    ? await tx
        .select({ currency: clients.currency })
        .from(clients)
        .where(
          and(
            eq(clients.id, input.clientId),
            eq(clients.workspaceId, workspaceId),
            isNull(clients.deletedAt),
          ),
        )
    : [];
  if (!client) throw new AccountError('client_not_found');
  const id = uuidv7();
  const currency = (input.currency ?? client.currency).toUpperCase();
  await call(() =>
    tx.insert(retainers).values({
      id,
      workspaceId,
      clientId: input.clientId,
      projectId: input.projectId ?? null,
      name,
      currency,
      billingDay: input.billingDay,
      every: input.every,
      timing: input.timing,
      firstPart: input.first,
      startsOn: input.startsOn,
      endsOn: input.endsOn ?? null,
      isExample: input.isExample ?? false,
      createdBy: actorId,
    }),
  );
  await call(() =>
    tx.insert(retainerPrices).values({
      workspaceId,
      retainerId: id,
      fromOn: input.startsOn,
      ...price,
      createdBy: actorId,
    }),
  );
  await audit(tx, { id, workspaceId }, 'retainer.created', actorId, {
    subject: name,
    detail: `From ${input.startsOn}`,
    amountMinor: price.amountMinor.toString(),
    currency,
  });
  return id;
}

/** Holds a retainer while it changes. Only people who write invoices can, so for others there is none. */
async function locked(tx: Tx, workspaceId: string, id: string): Promise<RetainerRow> {
  const [r] = isUuid(id)
    ? await tx
        .select()
        .from(retainers)
        .where(and(eq(retainers.id, id), eq(retainers.workspaceId, workspaceId)))
        .for('update')
    : [];
  if (!r) throw new AccountError('retainer_not_found');
  return r;
}

async function changing(tx: Tx, workspaceId: string, id: string, now: Date) {
  const r = await locked(tx, workspaceId, id);
  const { today } = await todayIn(tx, workspaceId, now);
  const status = retainerStatus(termsOf(r), today);
  if (status === 'ended') throw new AccountError('retainer_ended');
  return { r, today, status };
}

/**
 * A price from a date on, for the periods that start then or later. One already set for that date
 * is replaced. Refused for a date some invoice already covers.
 */
export async function changeRetainerPrice(
  tx: Tx,
  workspaceId: string,
  id: string,
  input: { fromOn: string; lines: RetainerLine[]; tellClient: boolean },
  actorId: string,
  now = new Date(),
) {
  const { r } = await changing(tx, workspaceId, id, now);
  const price = priceValues(input.lines);
  if (r.endsOn && input.fromOn > r.endsOn) throw new AccountError('retainer_price_date');
  await call(() =>
    tx
      .insert(retainerPrices)
      .values({
        workspaceId,
        retainerId: r.id,
        fromOn: input.fromOn,
        ...price,
        tellClient: input.tellClient,
        createdBy: actorId,
      })
      .onConflictDoUpdate({
        target: [retainerPrices.retainerId, retainerPrices.fromOn],
        set: { ...price, tellClient: input.tellClient, createdBy: actorId },
      }),
  );
  await audit(tx, r, 'retainer.price_changed', actorId, {
    subject: r.name,
    detail: `From ${input.fromOn}`,
    amountMinor: price.amountMinor.toString(),
    currency: r.currency,
  });
}

/** Takes back a price change that nothing was billed with. The first price stays. */
export async function removeRetainerPrice(
  tx: Tx,
  workspaceId: string,
  id: string,
  fromOn: string,
  actorId: string,
  now = new Date(),
) {
  const { r } = await changing(tx, workspaceId, id, now);
  const [gone] = await call(() =>
    tx
      .delete(retainerPrices)
      .where(and(eq(retainerPrices.retainerId, r.id), eq(retainerPrices.fromOn, fromOn)))
      .returning({ id: retainerPrices.id }),
  );
  if (!gone) throw new AccountError('retainer_price_date');
  await audit(tx, r, 'retainer.price_change_removed', actorId, {
    subject: r.name,
    detail: `The change from ${fromOn}`,
  });
}

/** From today, periods that start aren't billed, now or later. */
export async function pauseRetainer(
  tx: Tx,
  workspaceId: string,
  id: string,
  actorId: string,
  now = new Date(),
) {
  const { r, today, status } = await changing(tx, workspaceId, id, now);
  if (status === 'paused') throw new AccountError('retainer_paused');
  await call(() => tx.update(retainers).set({ pausedOn: today }).where(eq(retainers.id, r.id)));
  await audit(tx, r, 'retainer.paused', actorId, { subject: r.name, detail: `From ${today}` });
}

/** From today, periods that start are billed again. What started in the pause stays unbilled. */
export async function resumeRetainer(
  tx: Tx,
  workspaceId: string,
  id: string,
  actorId: string,
  now = new Date(),
) {
  const { r, today } = await changing(tx, workspaceId, id, now);
  if (!r.pausedOn) throw new AccountError('retainer_not_paused');
  const pauses: RetainerPause[] = [...readPauses(r.pauses), { from: r.pausedOn, to: today }];
  await call(() =>
    tx.update(retainers).set({ pausedOn: null, pauses }).where(eq(retainers.id, r.id)),
  );
  await audit(tx, r, 'retainer.resumed', actorId, { subject: r.name, detail: `From ${today}` });
}

/** Sets the last day it covers, or takes the end date away while it hasn't passed. */
export async function endRetainer(
  tx: Tx,
  workspaceId: string,
  id: string,
  endsOn: string | null,
  actorId: string,
  now = new Date(),
) {
  const { r } = await changing(tx, workspaceId, id, now);
  if (endsOn && endsOn < r.startsOn) throw new AccountError('retainer_end_early');
  await call(() => tx.update(retainers).set({ endsOn }).where(eq(retainers.id, r.id)));
  await audit(tx, r, endsOn ? 'retainer.ended' : 'retainer.end_removed', actorId, {
    subject: r.name,
    detail: endsOn ? `On ${endsOn}` : '',
  });
}

/** Deletes a retainer nothing was invoiced for. */
export async function deleteRetainer(tx: Tx, workspaceId: string, id: string, actorId: string) {
  const r = await locked(tx, workspaceId, id);
  await call(() => tx.delete(retainers).where(eq(retainers.id, r.id)));
  await audit(tx, r, 'retainer.deleted', actorId, { subject: r.name });
}

// ---- Billing ----

export type DueRetainerPeriod = RetainerPeriod & {
  /** The same every time it is worked out, so it can key a job: the retainer and the first day. */
  id: string;
  retainerId: string;
  retainerName: string;
  clientId: string;
  clientName: string;
  currency: string;
  /** Before GST. */
  amountMinor: bigint;
  /** The invoice is in another currency, so someone has to give the rate on its date. */
  needsExchangeRate: boolean;
};

/**
 * Periods whose billing day has come and that have no invoice, oldest first, however late: a day
 * the job missed is found the next time. Example retainers are left out. Works as a member (RLS
 * decides) or as the service role.
 */
export async function retainerPeriodsDue(
  tx: Tx,
  workspaceId: string,
  today: string,
): Promise<DueRetainerPeriod[]> {
  const [ws] = await tx
    .select({ baseCurrency: workspaces.baseCurrency })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId));
  if (!ws) return [];
  const all = (await listRetainers(tx, workspaceId)).filter((r) => !r.isExample);
  return all
    .flatMap((r) => {
      const billed = new Set(r.billed.filter((b) => live(b.invoice)).map((b) => b.startsOn));
      return periodsOf(r.terms, today)
        .filter((p) => p.billOn <= today && !billed.has(p.startsOn) && periodIsBilled(r.terms, p))
        .map((p) => ({
          ...p,
          id: retainerPeriodId(r.id, p.startsOn),
          retainerId: r.id,
          retainerName: r.name,
          clientId: r.clientId,
          clientName: r.clientName,
          currency: r.currency,
          amountMinor: retainerAmount(
            retainerInvoiceLines(r.terms, p, priceOn(r.prices, p.startsOn)?.lines ?? []),
          ),
          needsExchangeRate: r.currency !== ws.baseCurrency,
        }));
    })
    .sort((a, b) => (a.billOn < b.billOn ? -1 : a.billOn > b.billOn ? 1 : 0));
}

/**
 * A draft invoice for one period (an id from retainerPeriodsDue). The client, currency, price and
 * dates are read here, never passed in. The retainer is held while this runs, so two people or two
 * jobs can't bill a period twice: the second gets `retainer_period_billed`. `actorId` is null when
 * a job makes it. Throws `exchange_rate_required` for another currency without a rate.
 */
export async function draftRetainerInvoice(
  tx: Tx,
  workspaceId: string,
  periodId: string,
  options: { exchangeRate?: string | null; dueOn?: string; now?: Date } = {},
  actorId: string | null = null,
): Promise<string> {
  const now = options.now ?? new Date();
  const key = parseRetainerPeriodId(periodId);
  if (!key) throw new AccountError('retainer_period_not_found');
  const r = await locked(tx, workspaceId, key.retainerId);
  const { today, paymentTermsDays } = await todayIn(tx, workspaceId, now);
  const terms = termsOf(r);
  const found = periodsOf(terms, key.startsOn).find((p) => p.startsOn === key.startsOn);
  if (!found) throw new AccountError('retainer_period_not_found');

  const [row] = await tx
    .select({ id: retainerPeriods.id, status: invoices.status })
    .from(retainerPeriods)
    .leftJoin(invoices, eq(invoices.id, retainerPeriods.invoiceId))
    .where(and(eq(retainerPeriods.retainerId, r.id), eq(retainerPeriods.startsOn, found.startsOn)));
  if (row?.status && row.status !== 'cancelled') throw new AccountError('retainer_period_billed');
  if (startsPaused(terms, found.startsOn)) throw new AccountError('retainer_period_paused');
  if (!periodIsBilled(terms, found)) throw new AccountError('retainer_period_not_found');
  if (found.billOn > today) throw new AccountError('retainer_period_not_ready');

  const prices = await tx.select().from(retainerPrices).where(eq(retainerPrices.retainerId, r.id));
  const price = priceOn(prices, found.startsOn);
  if (!price) throw new AccountError('retainer_period_not_found');
  const lines = retainerInvoiceLines(terms, found, readRetainerLines(price.lines));
  const invoiceId = await createInvoice(
    tx,
    workspaceId,
    {
      clientId: r.clientId,
      projectId: r.projectId,
      currency: r.currency,
      exchangeRate: options.exchangeRate ?? undefined,
      dueOn: options.dueOn ?? addDays(today, paymentTermsDays),
      items: lines.map(({ sac, ...l }) => ({ ...l, sacCode: sac ?? null })),
      isExample: r.isExample,
    },
    actorId,
    now,
  );
  await call(() =>
    row
      ? tx
          .update(retainerPeriods)
          .set({ endsOn: found.endsOn, invoiceId })
          .where(eq(retainerPeriods.id, row.id))
      : tx.insert(retainerPeriods).values({
          workspaceId,
          retainerId: r.id,
          startsOn: found.startsOn,
          endsOn: found.endsOn,
          invoiceId,
        }),
  );
  await tx.insert(auditLog).values({
    workspaceId,
    actorId,
    action: 'invoice.drafted',
    subjectType: 'invoice',
    subjectId: invoiceId,
    changes: {
      subject: `${r.name}, ${formatPeriod(found)}`,
      retainerPeriodId: periodId,
      amountMinor: retainerAmount(lines).toString(),
      currency: r.currency,
    },
  });
  return invoiceId;
}

/** The retainer and period an invoice bills; null when it bills none. */
export async function retainerOfInvoice(tx: Tx, invoiceId: string) {
  const [row] = await tx
    .select({
      retainerId: retainers.id,
      name: retainers.name,
      startsOn: retainerPeriods.startsOn,
      endsOn: retainerPeriods.endsOn,
    })
    .from(retainerPeriods)
    .innerJoin(retainers, eq(retainers.id, retainerPeriods.retainerId))
    .where(eq(retainerPeriods.invoiceId, invoiceId));
  return row ?? null;
}

/**
 * The latest rate each foreign currency was invoiced at, to turn a figure into the base currency.
 * These are the only rates the app stores; a currency never invoiced has none.
 */
export async function latestExchangeRates(
  tx: Tx,
  workspaceId: string,
): Promise<Record<string, { rate: string; on: string }>> {
  const rows = await tx
    .selectDistinctOn([invoices.currency], {
      currency: invoices.currency,
      rate: invoices.exchangeRate,
      on: invoices.issueOn,
    })
    .from(invoices)
    .where(
      and(
        eq(invoices.workspaceId, workspaceId),
        isNotNull(invoices.exchangeRate),
        isNotNull(invoices.issueOn),
        isNull(invoices.deletedAt),
        sql`${invoices.status} <> 'cancelled'`,
      ),
    )
    .orderBy(invoices.currency, desc(invoices.issueOn), desc(invoices.createdAt));
  return Object.fromEntries(rows.map((r) => [r.currency, { rate: r.rate!, on: r.on! }]));
}

// ---- The client portal ----

export type PortalRetainer = {
  id: string;
  clientId: string;
  workspaceId: string;
  name: string;
  currency: string;
  terms: RetainerTerms;
  /** The workspace's date. */
  today: string;
  /** The price in force, and later ones the agency chose to tell the client about. */
  prices: { fromOn: string; amountMinor: bigint }[];
};

/** The signed-in contact's plans that haven't ended. */
export async function portalRetainers(tx: Tx): Promise<PortalRetainer[]> {
  const [row] = await tx.execute<{ list: Record<string, unknown>[] }>(
    sql`select portal_retainers() as list`,
  );
  return (row?.list ?? []).map((x) => ({
    id: x.id as string,
    clientId: x.clientId as string,
    workspaceId: x.workspaceId as string,
    name: x.name as string,
    currency: x.currency as string,
    terms: {
      startsOn: x.startsOn as string,
      endsOn: x.endsOn as string | null,
      billingDay: x.billingDay as number,
      every: x.every as RetainerTerms['every'],
      timing: x.timing as RetainerTerms['timing'],
      first: x.first as RetainerTerms['first'],
      pausedOn: x.pausedOn as string | null,
      pauses: readPauses(x.pauses),
    },
    today: x.today as string,
    prices: (x.prices as { fromOn: string; amountMinor: string }[]).map((p) => ({
      fromOn: p.fromOn,
      amountMinor: BigInt(p.amountMinor),
    })),
  }));
}
