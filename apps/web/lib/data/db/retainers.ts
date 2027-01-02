// Server only. Retainers on the database, in the shapes the screens use (see ../retainers.ts for
// the example-mode versions). Every query runs as the member, so RLS decides what they see.
import { formatPeriod } from '@agency-os/core';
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
  type RetainerRecord as DbRetainer,
  type Tx,
} from '@agency-os/db';
import { asContact, type PortalCtx } from '../../server/portal';
import { asMember, type WorkspaceCtx } from '../../server/workspace';
import type { PriceChange } from '../retainers';
import type { RetainerInput, RetainerRecord } from '../retainer-types';
import { planOf, type PortalPlan } from '../retainer-views';

export { todayFor } from './billing';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fromDb(r: DbRetainer): RetainerRecord {
  return {
    id: r.id,
    clientId: r.clientId,
    clientName: r.clientName,
    projectId: r.projectId,
    projectName: r.projectName,
    name: r.name,
    currency: r.currency,
    terms: r.terms,
    prices: r.prices,
    billed: r.billed,
    createdAt: r.createdAt.toISOString(),
    example: r.isExample || undefined,
  };
}

export async function retainersFor(
  ctx: WorkspaceCtx,
  filter: { clientId?: string } = {},
): Promise<RetainerRecord[]> {
  return (await asMember(ctx, (tx) => listRetainers(tx, ctx.workspaceId, filter))).map(fromDb);
}

export async function retainerFor(ctx: WorkspaceCtx, id: string): Promise<RetainerRecord | null> {
  const r = await asMember(ctx, (tx) => getRetainer(tx, ctx.workspaceId, id));
  return r && fromDb(r);
}

export async function retainerOfInvoiceFor(ctx: WorkspaceCtx, invoiceId: string) {
  if (!UUID.test(invoiceId)) return null;
  const r = await asMember(ctx, (tx) => retainerOfInvoice(tx, invoiceId));
  return r && { id: r.retainerId, name: r.name, period: formatPeriod(r) };
}

export const ratesFor = (ctx: WorkspaceCtx) =>
  asMember(ctx, (tx) => latestExchangeRates(tx, ctx.workspaceId));

export async function createRetainerFor(ctx: WorkspaceCtx, input: RetainerInput) {
  const { terms, ...rest } = input;
  return asMember(ctx, (tx) =>
    createRetainer(tx, ctx.workspaceId, { ...rest, ...terms }, ctx.session.userId),
  );
}

/** One change to a retainer, as the member; the database refuses what isn't allowed. */
type Change = (tx: Tx, workspaceId: string, actorId: string) => Promise<void>;
const change = (ctx: WorkspaceCtx, run: Change) =>
  asMember(ctx, (tx) => run(tx, ctx.workspaceId, ctx.session.userId));

export const changePriceFor = (ctx: WorkspaceCtx, id: string, price: PriceChange) =>
  change(ctx, (tx, ws, me) => changeRetainerPrice(tx, ws, id, price, me));
export const removePriceFor = (ctx: WorkspaceCtx, id: string, fromOn: string) =>
  change(ctx, (tx, ws, me) => removeRetainerPrice(tx, ws, id, fromOn, me));
export const pauseFor = (ctx: WorkspaceCtx, id: string) =>
  change(ctx, (tx, ws, me) => pauseRetainer(tx, ws, id, me));
export const resumeFor = (ctx: WorkspaceCtx, id: string) =>
  change(ctx, (tx, ws, me) => resumeRetainer(tx, ws, id, me));
export const endFor = (ctx: WorkspaceCtx, id: string, endsOn: string | null) =>
  change(ctx, (tx, ws, me) => endRetainer(tx, ws, id, endsOn, me));
export const deleteFor = (ctx: WorkspaceCtx, id: string) =>
  change(ctx, (tx, ws, me) => deleteRetainer(tx, ws, id, me));

export async function billPeriodFor(
  ctx: WorkspaceCtx,
  periodId: string,
  exchangeRate: string | null,
): Promise<string> {
  return asMember(ctx, (tx) =>
    draftRetainerInvoice(tx, ctx.workspaceId, periodId, { exchangeRate }, ctx.session.userId),
  );
}

/** The plans of the client the contact is looking at. */
export async function portalPlansFor(pc: PortalCtx): Promise<PortalPlan[]> {
  const all = await asContact(pc, (tx) => portalRetainers(tx));
  return all.filter((r) => r.clientId === pc.clientId).map((r) => planOf(r, r.today));
}
