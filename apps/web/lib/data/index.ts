// Server only. The data the workspace screens read and write.
// For now every function works on the example workspace (example-store.ts), so the screens and
// forms can be built and used before the database is reachable. Each one is swapped for its
// query in packages/db (withUser + the matching function) as the screens are wired up; the
// shapes the screens receive stay the same.
import { randomBytes } from 'node:crypto';
import {
  can,
  formatDate,
  formatInvoiceNumber,
  formatMoney,
  LEAD_SOURCE_LABELS,
  PLAN_DETAILS,
  moneySummary,
  reminderSchedule,
  remindersPausedUntil,
  reminderStates,
  winRate,
} from '@agency-os/core';
import { AccountError } from '@agency-os/db';
import type {
  ClientInput,
  InvoiceInput,
  LeadInput,
  PaymentInput,
  ProjectInput,
  SettingsInput,
} from '../forms';
import {
  addExampleBilling,
  addExampleInvoice,
  checkInvoiceQuote,
  exampleProjectStart,
  takeInvoiceNumber,
} from './billing';
import { ctxFor } from './ctx';
import { addExamplePayment } from './example-money';
import * as dbInvoices from './db/invoices';
import * as dbPeople from './db/people';
import * as dbPortal from './db/portal';
import * as dbSnapshot from './db/snapshot';
import * as dbWork from './db/work';
import { limitInfo, needsUpgrade, type LimitInfo } from './plan';
import { sendMessage } from './portal';
import { activity, EXAMPLE_USER, newId, store } from './shared';
import type { Client, Invoice, Lead, Project, StageId, Task, WorkspaceSettings } from './types';
import type { LeadFilter } from './lead-filter';
import {
  budgetUsed,
  followUp,
  invoiceState,
  invoiceTotals,
  istDate,
  leadBoard,
  leadTitle,
  stageName,
  type InvoiceState,
} from './views';

export { exampleMode } from './ctx';

export type WorkspaceSummary = {
  id: string;
  name: string;
  slug: string;
  role: string;
  plan: string;
};

export const EXAMPLE_SLUG = 'one-stop';
export { EXAMPLE_USER } from './shared';
export { people } from './team';
export {
  billingPart,
  createInvoiceFromPart,
  invoiceRights,
  projectBilling,
  projectForQuote,
  projectStart,
  workspaceToday,
} from './billing';
export type { ProjectStart } from './billing';

export function exampleWorkspace(): WorkspaceSummary {
  return {
    id: 'example',
    name: store().settings.name,
    slug: EXAMPLE_SLUG,
    role: 'owner',
    plan: PLAN_DETAILS[store().settings.plan].name,
  };
}

// ---------- Leads ----------

export type LeadRow = {
  id: string;
  name: string;
  contact: string;
  stage: 'New' | 'Contacted' | 'Proposal' | 'Won' | 'Lost';
  valueMinor: bigint;
  source: string;
  owner: string;
  followUp: string;
  overdue?: boolean;
};

export async function leads(slug?: string, filter: LeadFilter = {}) {
  const now = new Date();
  const ctx = await ctxFor(slug);
  const today = istDate(now);
  const everyLead = ctx ? await dbPeople.leadList(ctx) : store().leads;
  const due = (l: Lead) =>
    l.followUpAt !== null &&
    istDate(l.followUpAt) <= today &&
    l.stage !== 'won' &&
    l.stage !== 'lost';
  const all = everyLead.filter(
    (l) =>
      (!filter.source || l.source === filter.source) &&
      (!filter.owner || l.owner === filter.owner) &&
      (!filter.due || due(l)),
  );
  const rows: LeadRow[] = all.map((l) => {
    const f = followUp(l.followUpAt, now);
    return {
      id: l.id,
      name: leadTitle(l),
      contact: l.company ? l.name : (l.email ?? l.phone ?? ''),
      stage: stageName(l.stage) as LeadRow['stage'],
      valueMinor: l.valueMinor,
      source: LEAD_SOURCE_LABELS[l.source],
      owner: l.owner,
      followUp: f?.text ?? '—',
      overdue: f?.overdue,
    };
  });
  return {
    rows,
    board: leadBoard(all, now),
    /** Every lead's count, before filters: an empty filtered list isn't an empty workspace. */
    total: everyLead.length,
    owners: [...new Set(everyLead.map((l) => l.owner).filter(Boolean))].sort(),
    sources: [...new Set(everyLead.map((l) => l.source))],
    dueCount: everyLead.filter(due).length,
  };
}

export async function getLead(id: string, slug?: string): Promise<Lead | null> {
  const ctx = await ctxFor(slug);
  if (ctx) return dbPeople.leadDetail(ctx, id);
  return store().leads.find((l) => l.id === id) ?? null;
}

function followUpAt(on: string | null): string | null {
  // Follow-ups are at 11:00 IST on the chosen day.
  return on ? new Date(`${on}T11:00:00+05:30`).toISOString() : null;
}

export async function createLead(input: LeadInput, slug?: string): Promise<string> {
  const ctx = await ctxFor(slug);
  if (ctx) return dbPeople.createLeadFor(ctx, input);
  const id = newId('lead');
  store().leads.unshift({
    id,
    name: input.name,
    company: input.company,
    email: input.email,
    phone: input.phone,
    stage: 'new',
    valueMinor: input.valueMinor,
    source: input.source,
    service: input.service,
    owner: EXAMPLE_USER.name,
    followUpAt: followUpAt(input.followUpOn),
    notes: input.notes,
    lostReason: null,
    clientId: null,
    createdAt: new Date().toISOString(),
    activities: [activity('created', 'added the lead')],
  });
  return id;
}

export async function moveLead(id: string, stage: StageId, slug?: string) {
  const ctx = await ctxFor(slug);
  if (ctx) return dbPeople.moveLeadFor(ctx, id, stage);
  const lead = await getLead(id);
  if (!lead || lead.stage === stage) return;
  lead.stage = stage;
  if (stage !== 'lost') lead.lostReason = null;
  lead.activities.unshift(activity('stage', `moved it to ${stageName(stage)}`));
}

export async function markLeadLost(
  id: string,
  reason: NonNullable<Lead['lostReason']>,
  note: string,
  slug?: string,
) {
  const ctx = await ctxFor(slug);
  if (ctx) return dbPeople.markLeadLostFor(ctx, id, reason, note);
  const lead = await getLead(id);
  if (!lead) return;
  lead.stage = 'lost';
  lead.lostReason = reason;
  lead.followUpAt = null;
  lead.activities.unshift(activity('lost', note ? `marked it lost: ${note}` : 'marked it lost'));
}

export async function addLeadNote(id: string, note: string, slug?: string) {
  const ctx = await ctxFor(slug);
  if (ctx) return dbPeople.addLeadNoteFor(ctx, id, note);
  const lead = await getLead(id);
  lead?.activities.unshift(activity('note', note));
}

export async function setLeadFollowUp(id: string, on: string | null, slug?: string) {
  const ctx = await ctxFor(slug);
  if (ctx) return dbPeople.setLeadFollowUpFor(ctx, id, on);
  const lead = await getLead(id);
  if (lead) lead.followUpAt = followUpAt(on);
}

/** Won: the lead becomes a client (or links to the one it already is). Returns the client id. */
export async function winLead(id: string, slug?: string): Promise<string | null> {
  const ctx = await ctxFor(slug);
  if (ctx) return dbPeople.winLeadFor(ctx, id);
  const lead = await getLead(id);
  if (!lead) return null;
  if (!lead.clientId) {
    const clientId = await createClient({
      name: leadTitle(lead),
      contactName: lead.name,
      email: lead.email,
      phone: lead.phone,
      city: null,
      country: 'IN',
      currency: 'INR',
      gstin: null,
      stateCode: null,
      notes: lead.notes,
    });
    lead.clientId = clientId;
  }
  lead.stage = 'won';
  lead.followUpAt = null;
  lead.activities.unshift(activity('won', 'marked it won and made it a client'));
  return lead.clientId;
}

// ---------- Clients ----------

export type ClientRow = {
  id: string;
  name: string;
  contact: string;
  city: string;
  projects: number;
  billedMinor: bigint;
  outstandingMinor: bigint;
  currency: string;
  portal: 'Active' | 'Invited' | 'Not invited';
};

const PORTAL_LABEL = { active: 'Active', invited: 'Invited', not_invited: 'Not invited' } as const;

function clientMoney(client: Client) {
  let billed = 0n;
  let outstanding = 0n;
  let quoted = 0n;
  for (const inv of store().invoices.filter((i) => i.clientId === client.id)) {
    if (inv.cancelled) continue;
    const totals = invoiceTotals(inv, client, store().settings);
    if (!inv.number) {
      quoted += totals.total.amountMinor;
      continue;
    }
    billed += totals.total.amountMinor;
    outstanding += invoiceState(inv, totals.total.amountMinor).dueMinor;
  }
  return { billed, outstanding, drafts: quoted };
}

export async function clients(slug?: string): Promise<ClientRow[]> {
  const ctx = await ctxFor(slug);
  if (ctx)
    return (await dbPeople.clientList(ctx)).map(({ client: c, money: m, projects }) => ({
      id: c.id,
      name: c.name,
      contact: c.contactName,
      city: c.city ?? '—',
      projects,
      billedMinor: m.billed,
      outstandingMinor: m.outstanding,
      currency: c.currency,
      portal: PORTAL_LABEL[c.portal],
    }));
  return store().clients.map((c) => {
    const m = clientMoney(c);
    return {
      id: c.id,
      name: c.name,
      contact: c.contactName,
      city: c.city ?? '—',
      projects: store().projects.filter((p) => p.clientId === c.id).length,
      billedMinor: m.billed,
      outstandingMinor: m.outstanding,
      currency: c.currency,
      portal: PORTAL_LABEL[c.portal],
    };
  });
}

async function exampleClientOptions() {
  return store().clients.map((c) => ({
    id: c.id,
    name: c.name,
    currency: c.currency,
    country: c.country,
    stateCode: c.stateCode,
  }));
}

export async function getClient(id: string, slug?: string) {
  const ctx = await ctxFor(slug);
  if (ctx) {
    const found = await dbPeople.clientDetail(ctx, id);
    if (!found) return null;
    return {
      ...found,
      projects: (await projects(slug)).filter((p) => p.clientId === id),
      invoices: (await dbInvoices.invoiceRows(ctx)).filter((i) => i.clientId === id),
    };
  }
  const client = store().clients.find((c) => c.id === id);
  if (!client) return null;
  const m = clientMoney(client);
  return {
    client,
    money: m,
    projects: (await projects()).filter((p) => p.clientId === id),
    invoices: (await invoices()).filter((i) => i.clientId === id),
  };
}

export async function createClient(input: ClientInput, slug?: string): Promise<string> {
  const ctx = await ctxFor(slug);
  if (ctx) return dbPeople.createClientFor(ctx, input);
  const id = newId('client');
  store().clients.unshift({
    id,
    ...input,
    portal: 'not_invited',
    portalVisitedAt: null,
    createdAt: new Date().toISOString(),
    activities: [activity('created', 'added the client')],
  });
  return id;
}

export async function inviteToPortal(id: string, slug?: string) {
  const ctx = await ctxFor(slug);
  if (ctx) return dbPeople.inviteToPortalFor(ctx, id);
  const client = store().clients.find((c) => c.id === id);
  if (client && client.portal === 'not_invited') client.portal = 'invited';
}

// ---------- Projects ----------

export type ProjectRow = {
  id: string;
  name: string;
  client: string;
  clientId: string;
  lead: string;
  phase: number;
  health: 'On track' | 'At risk' | 'Late';
  nextGate: string;
  due: string;
  progress: number;
};

/** Why a project needs attention (prd-mvp.md E1.9: overdue gates or tasks), most urgent first. */
export function projectRisks(p: Project, now = new Date(), lateTasks?: number): string[] {
  const todayOn = istDate(now);
  const reasons: string[] = [];
  if (todayOn > p.dueOn)
    reasons.push(`Past its due date (${formatDate(p.dueOn, { year: false })})`);
  if (p.gate?.status === 'waiting' && p.gate.sentAt) {
    const days = Math.floor((now.getTime() - new Date(p.gate.sentAt).getTime()) / 86_400_000);
    if (days >= 1) reasons.push(`${p.gate.title}: waiting ${days} ${days === 1 ? 'day' : 'days'}`);
  }
  const late =
    lateTasks ??
    store().tasks.filter(
      (t) => t.projectId === p.id && t.status !== 'done' && t.dueOn && t.dueOn < todayOn,
    ).length;
  if (late) reasons.push(`${late} ${late === 1 ? 'task' : 'tasks'} overdue`);
  const used = budgetUsed(p.usedMinor, p.budgetMinor);
  if (used >= 90) reasons.push(`Budget ${used}% used`);
  return reasons;
}

function projectHealth(p: Project, now = new Date(), lateTasks?: number) {
  if (istDate(now) > p.dueOn) return 'Late' as const;
  return projectRisks(p, now, lateTasks).length ? ('At risk' as const) : ('On track' as const);
}

function projectRow(p: Project, client: string, health: ProjectRow['health']): ProjectRow {
  const phases = p.template === 'seven_phases' ? 7 : 1;
  return {
    id: p.id,
    name: p.name,
    client,
    clientId: p.clientId,
    lead: p.lead,
    phase: p.phase,
    health,
    nextGate: p.gate ? p.gate.title : '—',
    due: formatDate(p.dueOn),
    progress: Math.round((p.phase / phases) * 100),
  };
}

export async function projects(slug?: string): Promise<ProjectRow[]> {
  const ctx = await ctxFor(slug);
  if (ctx) {
    const now = new Date();
    return (await dbWork.projectList(ctx, now)).map(({ project, client, late }) =>
      projectRow(project, client.name, projectHealth(project, now, late)),
    );
  }
  return store().projects.map((p) => {
    const client = store().clients.find((c) => c.id === p.clientId);
    return projectRow(p, client?.name ?? '—', projectHealth(p));
  });
}

export async function getProject(id: string, slug?: string) {
  const ctx = await ctxFor(slug);
  if (ctx) {
    const now = new Date();
    const found = await dbWork.projectDetail(ctx, id, now);
    return found
      ? {
          project: found.project,
          client: found.client,
          health: projectHealth(found.project, now, found.late),
        }
      : null;
  }
  const project = store().projects.find((p) => p.id === id);
  if (!project) return null;
  const client = store().clients.find((c) => c.id === project.clientId)!;
  return { project, client, health: projectHealth(project) };
}

export async function createProject(input: ProjectInput, slug?: string): Promise<string> {
  const ctx = await ctxFor(slug);
  if (ctx) return dbWork.createProjectFor(ctx, input);
  const start = input.quoteId || input.proposalId ? exampleProjectStart(input) : null;
  const id = newId('project');
  store().projects.unshift({
    id,
    name: input.name,
    clientId: start?.clientId ?? input.clientId,
    lead: input.lead,
    template: input.template,
    // A signed proposal is the first phase's sign-off, as in the database.
    phase: start?.proposalId && input.template === 'seven_phases' ? 1 : 0,
    currency: start?.currency ?? 'INR',
    quoteId: start?.quoteId ?? null,
    proposalId: start?.proposalId ?? null,
    scope: start?.scope ?? null,
    budgetMinor: input.budgetMinor,
    usedMinor: 0n,
    startOn: input.startOn,
    dueOn: input.dueOn,
    gate: null,
    gateHistory: [],
    activities: [activity('created', 'started the project')],
    createdAt: new Date().toISOString(),
  });
  if (start) addExampleBilling({ id, template: input.template }, start.quoteId);
  return id;
}

export async function requestGate(id: string, title: string, slug?: string) {
  const ctx = await ctxFor(slug);
  if (ctx) return dbWork.requestGateFor(ctx, id, title);
  const found = await getProject(id);
  if (!found) return;
  found.project.gate = {
    title,
    status: 'waiting',
    approver: found.client.contactName,
    sentAt: new Date().toISOString(),
  };
  found.project.activities.unshift(
    activity('stage', `asked ${found.client.contactName} to approve “${title}”`),
  );
}

// ---------- Invoices ----------

export type InvoiceRow = {
  id: string;
  number: string;
  client: string;
  clientId: string;
  amount: string;
  issued: string;
  due: string;
  status: 'draft' | 'due' | 'overdue' | 'paid' | 'partially_paid';
  statusText: string;
  /** A payment came in this calendar month (IST): the dashboard's "Received". */
  paidThisMonth: boolean;
};

function invoiceView(inv: Invoice) {
  const client = store().clients.find((c) => c.id === inv.clientId)!;
  const totals = invoiceTotals(inv, client, store().settings);
  const state = invoiceState(inv, totals.total.amountMinor);
  return { invoice: inv, client, totals, state };
}

async function exampleInvoices(): Promise<InvoiceRow[]> {
  return store().invoices.map((inv) => {
    const { client, totals, state } = invoiceView(inv);
    return {
      id: inv.id,
      number: inv.number ?? 'Draft',
      client: client.name,
      clientId: client.id,
      amount: formatMoney(totals.total.amountMinor, inv.currency),
      issued: inv.issuedOn ? formatDate(inv.issuedOn, { year: false }) : '—',
      due: formatDate(inv.dueOn, { year: false }),
      status: state.status,
      statusText: state.statusText,
      paidThisMonth: inv.payments.some(
        (p) => p.amountMinor > 0n && p.receivedOn.slice(0, 7) === istDate(new Date()).slice(0, 7),
      ),
    };
  });
}

async function exampleGetInvoice(id: string) {
  const inv = store().invoices.find((i) => i.id === id);
  if (!inv) return null;
  const view = invoiceView(inv);
  return {
    ...view,
    settings: store().settings,
    reminders: invoiceReminders(inv, view.state.status === 'paid'),
    ...exampleInvoiceSource(inv),
  };
}

/** The project an invoice belongs to and the part of its billing plan it bills. */
function exampleInvoiceSource(inv: Invoice): {
  project: { id: string; name: string } | null;
  part: { label: string; percentBp: number } | null;
} {
  const project = store().projects.find((p) => p.id === inv.projectId);
  const part = store().billingItems.find((b) => b.id === inv.billingItemId);
  return {
    project: project ? { id: project.id, name: project.name } : null,
    part: part ? { label: part.label, percentBp: part.percentBp } : null,
  };
}

/** The number the next issued invoice gets, for the editor's subtitle. */
async function exampleNextInvoiceNumber(): Promise<string> {
  const s = store();
  return formatInvoiceNumber(s.settings.invoicePrefix, new Date(), s.invoiceSequence + 1);
}

/**
 * Deletes a draft or cancels an issued invoice. Either way the part of the billing plan it was
 * for can be billed again.
 */
function exampleCancelInvoice(id: string): 'deleted' | 'cancelled' {
  const s = store();
  const inv = s.invoices.find((i) => i.id === id);
  if (!inv) throw new AccountError('invoice_not_found');
  if (inv.payments.length || inv.creditNotes?.length)
    throw new AccountError('invoice_has_payments');
  for (const part of s.billingItems) if (part.invoiceId === id) part.invoiceId = null;
  if (!inv.number) {
    s.invoices = s.invoices.filter((i) => i.id !== id);
    return 'deleted';
  }
  inv.cancelled = true;
  inv.claim = null;
  inv.billingItemId = null;
  return 'cancelled';
}

/** Where each reminder for an issued invoice stands today; null for drafts and cancelled ones. */
export function invoiceReminders(inv: Invoice, paid: boolean, now = new Date()) {
  if (!inv.issuedOn || inv.cancelled) return null;
  return reminderStates(
    reminderSchedule({ issuedOn: inv.issuedOn, dueOn: inv.dueOn }),
    inv.remindersSent,
    {
      today: istDate(now),
      paid,
      enabled: inv.reminders,
      pausedUntil: inv.claim
        ? remindersPausedUntil({ status: 'open', madeOn: istDate(inv.claim.madeAt) }, istDate(now))
        : null,
    },
  );
}

/** A new pay link: the old one stops working at once (for a link sent to the wrong person). */
async function exampleNewPayLink(id: string): Promise<string | null> {
  const inv = store().invoices.find((i) => i.id === id);
  if (!inv?.number || inv.cancelled) return null;
  inv.payToken = randomBytes(16).toString('base64url');
  return inv.number;
}

async function exampleSetInvoiceReminders(id: string, on: boolean) {
  const inv = store().invoices.find((i) => i.id === id);
  if (inv) inv.reminders = on;
}

async function exampleIssueInvoice(id: string) {
  const inv = store().invoices.find((i) => i.id === id);
  if (!inv || inv.number) return;
  inv.number = takeInvoiceNumber();
  inv.issuedOn = istDate(new Date());
}

async function exampleRecordPayment(id: string, input: PaymentInput) {
  const inv = store().invoices.find((i) => i.id === id);
  if (inv) addExamplePayment(inv, input);
}

// ---------- Workspace ----------

async function exampleSettings() {
  return store().settings;
}

export async function saveSettings(input: SettingsInput, slug?: string) {
  const ctx = await ctxFor(slug);
  if (ctx) await dbInvoices.saveSettingsFor(ctx, input);
  else Object.assign(store().settings, input);
}

export async function saveBrandColour(colour: string | null, slug?: string) {
  const ctx = await ctxFor(slug);
  if (ctx) await dbInvoices.saveBrandColourFor(ctx, colour);
  else store().settings.brandColour = colour;
}

export async function saveLogo(logo: WorkspaceSettings['logo']) {
  store().settings.logo = logo;
}

/** When a lead was won or lost: its won/lost activity, else its latest activity. */
function decidedAt(l: Lead): string {
  return (
    l.activities.find((a) => a.kind === 'won' || a.kind === 'lost')?.at ??
    l.activities[0]?.at ??
    l.createdAt
  );
}

/** What the dashboard and Today read, from the example store or the database. */
export type Overview = {
  invoices: { invoice: Invoice; client: Client; state: InvoiceState; cancelled?: boolean }[];
  leads: Lead[];
  quotes: number;
  projects: { project: Project; late?: number }[];
  clients: Client[];
  /** Ids link to that person's tasks. */
  members: { id: string; name: string }[];
  tasks: Task[];
  /** The signed-in member's name: whose tasks are "mine". */
  me: string;
  /** They record payments, so "I've paid" messages are theirs to check. */
  answersClaims?: boolean;
};

function exampleOverview(): Overview {
  const s = store();
  return {
    invoices: s.invoices.map((inv) => ({ ...invoiceView(inv), cancelled: inv.cancelled })),
    leads: s.leads,
    quotes: s.quotes.length,
    projects: s.projects.map((project) => ({ project })),
    clients: s.clients,
    members: s.members,
    tasks: s.tasks,
    me: EXAMPLE_USER.name,
    answersClaims: true,
  };
}

/** The database's snapshot as the dashboard reads it: people link by user id. */
export function overviewOf(snap: dbSnapshot.Snapshot): Overview {
  return {
    ...snap,
    quotes: snap.quotes.length,
    members: snap.members.map((m) => ({ id: m.userId, name: m.name })),
  };
}

async function overview(slug?: string): Promise<Overview> {
  const ctx = await ctxFor(slug);
  if (!ctx) return exampleOverview();
  return {
    ...overviewOf(await dbSnapshot.snapshot(ctx)),
    answersClaims: can(ctx.role, 'invoices.write'),
  };
}

export async function dashboard(slug?: string, now = new Date()) {
  return dashboardFrom(await overview(slug), now);
}

/** The dashboard's figures from what the member can see. */
export function dashboardFrom(s: Overview, now = new Date()) {
  const views = s.invoices.filter((v) => !v.cancelled);
  const month = istDate(now).slice(0, 7);
  const money = moneySummary(
    views.map((v) => ({
      currency: v.invoice.currency,
      exchangeRate: v.invoice.exchangeRate,
      status: v.state.status,
      dueMinor: v.state.dueMinor,
      payments: v.invoice.payments,
    })),
    { month, base: 'INR' },
  );
  const inr = (m: bigint) => formatMoney(m, 'INR', { decimals: 0 });
  const invoicesNote = (n: number) => `${n} ${n === 1 ? 'invoice' : 'invoices'}`;
  const open = s.leads.filter((l) => l.stage !== 'won' && l.stage !== 'lost');
  const rate = winRate(
    s.leads
      .filter((l) => l.stage === 'won' || l.stage === 'lost')
      .map((l) => ({ decidedAt: decidedAt(l), won: l.stage === 'won' })),
    { now },
  );
  const atRisk = s.projects
    .map(({ project: p, late }) => ({ p, reasons: projectRisks(p, now, late) }))
    .filter((x) => x.reasons.length);
  const hasMoney = views.some((v) => v.invoice.number) || s.quotes > 0;
  return {
    /** Nothing billed or quoted yet: the first-week empty state instead of zeros. */
    empty: !hasMoney && open.length === 0,
    metrics: {
      revenue: {
        label: `Received · ${new Intl.DateTimeFormat('en-IN', { month: 'long', timeZone: 'Asia/Kolkata' }).format(now)}`,
        value: inr(money.received.minor),
        note: `${money.received.count} ${money.received.count === 1 ? 'payment' : 'payments'}`,
      },
      pending: {
        label: 'Pending',
        value: inr(money.pending.minor),
        note: invoicesNote(money.pending.count),
      },
      overdue: {
        label: 'Overdue',
        value: inr(money.overdue.minor),
        note: invoicesNote(money.overdue.count),
      },
      pipeline: {
        label: 'Pipeline value',
        value: formatMoney(
          open.reduce((t, l) => t + l.valueMinor, 0n),
          'INR',
          { compact: true },
        ),
        note: rate ? `Win rate ${rate.percent}% (90 days)` : 'No leads won or lost in 90 days',
      },
    },
    /** Invoices in another currency without a rate, left out of the money figures. */
    unconverted: money.unconverted,
    atRisk: atRisk.map(({ p, reasons }) => ({
      id: p.id,
      client: s.clients.find((c) => c.id === p.clientId)?.name ?? '—',
      project: p.name,
      why: reasons.join(' · '),
      progress: Math.round((p.phase / (p.template === 'seven_phases' ? 7 : 1)) * 100),
      tone: istDate(now) > p.dueOn ? ('danger' as const) : ('default' as const),
    })),
    teamLoad: s.members.map(({ id, name }) => ({
      id,
      name,
      open: s.tasks.filter((t) => t.assignee === name && t.status !== 'done').length,
    })),
  };
}

export type TodayItem = {
  id: string;
  group: 'Payments to check' | 'Follow-ups' | 'Tasks' | 'Approvals waiting' | 'Invoices';
  title: string;
  meta: string;
  href: string;
  overdue: boolean;
};

/** What needs doing today: follow-ups, my tasks, approvals waiting on clients, invoices due or late. */
export async function today(slug: string): Promise<TodayItem[]> {
  return todayFrom(await overview(slug), slug);
}

export function todayFrom(s: Overview, slug: string, now = new Date()): TodayItem[] {
  const todayOn = istDate(now);
  const items: TodayItem[] = [];
  if (s.answersClaims)
    for (const { invoice, client, cancelled } of s.invoices) {
      if (!invoice.claim || cancelled) continue;
      items.push({
        id: `claim-${invoice.id}`,
        group: 'Payments to check',
        title: `${client.name} says they’ve paid ${formatMoney(invoice.claim.amountMinor, invoice.currency)}`,
        meta: `${invoice.number} · ${formatDate(invoice.claim.paidOn, { year: false })}`,
        href: `/w/${slug}/invoices/${invoice.id}`,
        overdue: false,
      });
    }
  for (const l of s.leads) {
    if (!l.followUpAt || istDate(l.followUpAt) > todayOn) continue;
    const f = followUp(l.followUpAt, now)!;
    items.push({
      id: `lead-${l.id}`,
      group: 'Follow-ups',
      title: `Follow up ${leadTitle(l)}`,
      meta: `${stageName(l.stage)} · ${f.text}`,
      href: `/w/${slug}/leads/${l.id}`,
      overdue: f.overdue,
    });
  }
  for (const t of s.tasks) {
    if (t.assignee !== s.me || t.status === 'done' || !t.dueOn || t.dueOn > todayOn) continue;
    const project = s.projects.find((p) => p.project.id === t.projectId)?.project;
    items.push({
      id: `task-${t.id}`,
      group: 'Tasks',
      title: t.title,
      meta: `${project?.name ?? ''} · ${t.dueOn < todayOn ? `was due ${formatDate(t.dueOn, { year: false })}` : 'due today'}`,
      href: `/w/${slug}/tasks/${t.id}`,
      overdue: t.dueOn < todayOn,
    });
  }
  for (const { project: p } of s.projects) {
    if (p.gate?.status !== 'waiting') continue;
    const client = s.clients.find((c) => c.id === p.clientId);
    items.push({
      id: `gate-${p.id}`,
      group: 'Approvals waiting',
      title: p.gate.title,
      meta: `${client?.name ?? ''} · sent ${p.gate.sentAt ? formatDate(p.gate.sentAt, { year: false }) : ''}`,
      href: `/w/${slug}/projects/${p.id}`,
      overdue: false,
    });
  }
  for (const v of s.invoices) {
    if (v.cancelled) continue;
    if (v.state.status !== 'overdue' && !(v.state.status === 'due' && v.invoice.dueOn <= todayOn))
      continue;
    items.push({
      id: `inv-${v.invoice.id}`,
      group: 'Invoices',
      title: `${v.invoice.number} · ${formatMoney(v.state.dueMinor, v.invoice.currency)}`,
      meta: `${v.client.name} · ${v.state.statusText}`,
      href: `/w/${slug}/invoices/${v.invoice.id}`,
      overdue: v.state.status === 'overdue',
    });
  }
  return items;
}

/** A project's thread with the client, oldest first. */
export async function projectMessages(projectId: string, slug?: string) {
  const ctx = await ctxFor(slug);
  if (ctx) return dbPortal.projectMessagesFor(ctx, projectId);
  return store()
    .messages.filter((m) => m.projectId === projectId)
    .sort((a, b) => a.at.localeCompare(b.at));
}

/** The team's reply in a project's thread; the client reads it in their portal. */
export async function teamMessage(projectId: string, text: string, slug?: string) {
  const ctx = await ctxFor(slug);
  if (ctx) return dbPortal.teamMessageFor(ctx, projectId, text);
  return sendMessage(projectId, { member: EXAMPLE_USER.name }, text);
}

// ---------- Example data or the database ----------
// Each function below serves the example store when EXAMPLE_MODE=true and the database
// otherwise, as the signed-in member of the workspace in the URL (RLS applies).

/** The workspace context for database mode; example mode needs none. */

export async function clientOptions(slug?: string) {
  const ctx = await ctxFor(slug);
  if (!ctx) return exampleClientOptions();
  return dbInvoices.clientChoices(ctx);
}

export async function invoices(slug?: string): Promise<InvoiceRow[]> {
  const ctx = await ctxFor(slug);
  return ctx ? dbInvoices.invoiceRows(ctx) : exampleInvoices();
}

export async function getInvoice(id: string, slug?: string) {
  const ctx = await ctxFor(slug);
  return ctx ? dbInvoices.invoiceDetail(ctx, id) : exampleGetInvoice(id);
}

export async function nextInvoiceNumber(slug?: string): Promise<string> {
  const ctx = await ctxFor(slug);
  return ctx ? dbInvoices.nextNumber(ctx) : exampleNextInvoiceNumber();
}

export async function createInvoice(input: InvoiceInput, slug?: string): Promise<string> {
  if (input.quoteId) await checkInvoiceQuote(input.quoteId, input.clientId, slug);
  const ctx = await ctxFor(slug);
  return ctx ? dbInvoices.createInvoiceFor(ctx, input) : addExampleInvoice(input);
}

/** Deletes a draft, or cancels an issued invoice that has no payments (its number stays used). */
export async function cancelInvoice(id: string, slug?: string): Promise<'deleted' | 'cancelled'> {
  const ctx = await ctxFor(slug);
  return ctx ? dbInvoices.cancelInvoiceFor(ctx, id) : exampleCancelInvoice(id);
}

export async function issueInvoice(id: string, slug?: string) {
  const ctx = await ctxFor(slug);
  if (ctx) await dbInvoices.issueInvoiceFor(ctx, id);
  else await exampleIssueInvoice(id);
}

export async function recordPayment(id: string, input: PaymentInput, slug?: string) {
  const ctx = await ctxFor(slug);
  if (ctx) await dbInvoices.recordPaymentFor(ctx, id, input);
  else await exampleRecordPayment(id, input);
}

export async function setInvoiceReminders(id: string, on: boolean, slug?: string) {
  const ctx = await ctxFor(slug);
  if (ctx) await dbInvoices.setRemindersFor(ctx, id, on);
  else await exampleSetInvoiceReminders(id, on);
}

/** A new pay link; returns the invoice number (example mode) for the audit line. */
export async function newPayLink(id: string, slug?: string): Promise<string | null> {
  const ctx = await ctxFor(slug);
  if (!ctx) return exampleNewPayLink(id);
  await dbInvoices.newPayLinkFor(ctx, id);
  // The database writes its own audit entry.
  return null;
}

export async function settings(slug?: string) {
  const ctx = await ctxFor(slug);
  return ctx ? dbInvoices.settingsFor(ctx) : exampleSettings();
}

/** Before adding: null when the plan has room, else what the limit dialog shows. */
export async function planLimit(
  slug: string,
  resource:
    | 'invoices_per_month'
    | 'open_leads'
    | 'portal_clients'
    | 'quotes_per_month'
    | 'proposals_per_month'
    | 'members',
): Promise<LimitInfo | null> {
  const ctx = await ctxFor(slug);
  if (!ctx) return needsUpgrade(resource);
  const check = await dbInvoices.planRoom(ctx, resource);
  return check.allowed ? null : limitInfo(resource, check, ctx.plan);
}
