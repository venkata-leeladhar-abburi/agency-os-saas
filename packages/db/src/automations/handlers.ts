// What each automation reads and does. A handler does its step by calling the function a person's
// click calls, in a transaction that runs as that person (or, when set to Do it, as the person
// responsible), so row-level security, permissions and plan limits hold either way.
// To add one, see packages/core/src/automations/catalogue.ts.
import {
  AUTOMATIONS,
  zonedTime,
  type AutomationKey,
  type BillFacts,
  type FactsOf,
  type LeadFacts,
  type PhaseFacts,
  type PortalFacts,
  type ProposalFacts,
  type SignoffFacts,
  type StartFacts,
  type WaitingFacts,
} from '@agency-os/core';
import { and, asc, eq, isNotNull, isNull, ne, notInArray } from 'drizzle-orm';
import type { Tx } from '../client';
import { getClient, invitePortalContact } from '../clients';
import { queueEmails, type EmailToQueue } from '../email';
import { createInvoiceFromBillingItem, listBillingItems, localDate } from '../invoices';
import { getLead, listStages, setFollowUp } from '../leads';
import { notify } from '../platform';
import {
  createProject,
  deliverEvent,
  getProject,
  projectStart,
  requestGateApproval,
  startPhase,
} from '../projects';
import { getProposal } from '../sales-docs';
import {
  billingItems,
  gates,
  invoices,
  memberships,
  phases,
  profiles,
  projects,
} from '../schema';
import type { WorkspaceSettings } from '../settings';
import type { EventRow } from './events';

export type Subject = { type: 'lead' | 'client' | 'proposal' | 'project'; id: string };

/** What a handler reads, as the service role, right before the plan is made. */
export type Loaded<F, D> = {
  facts: F;
  /** The record whose activity says what happened. */
  subject: Subject;
  /** For people who only have access to their own projects. */
  projectId?: string | null;
  /** Who it runs as when nobody clicked, best first; an owner when none of them can. */
  actors: (string | null)[];
  /** People to tell when the step waits: the sender of a proposal, say. */
  tell?: string[];
  data: D;
};

export type RunContext = {
  workspaceId: string;
  now: Date;
  settings: WorkspaceSettings;
  event: EventRow;
};

/** Runs as the person: what they may not do by hand fails here too. */
export type PerformContext = RunContext & { actorId: string; message?: string };

export type Performed = {
  /** What it made, inside the workspace. */
  href?: string;
  /** Emails and notifications, which only the service role writes; same transaction. */
  after?: (tx: Tx) => Promise<unknown>;
};

export type Handler<F, D> = {
  load: (tx: Tx, ctx: RunContext) => Promise<Loaded<F, D> | null>;
  perform: (tx: Tx, loaded: Loaded<F, D>, ctx: PerformContext) => Promise<Performed>;
};

const handler = <F, D>(h: Handler<F, D>) => h;

/** How long a project started for you runs, as on the New project form. */
export const DEFAULT_PROJECT_DAYS = 56;

const addDays = (day: string, days: number) =>
  new Date(Date.parse(day) + days * 86_400_000).toISOString().slice(0, 10);

// ---- Shared reading ----

/** A live project with its client and who answers for them. */
async function projectWithClient(tx: Tx, projectId: string) {
  const project = await getProject(tx, projectId);
  if (!project || project.deletedAt) return null;
  const client = await getClient(tx, project.clientId);
  return client ? { project, client } : null;
}

type ProjectAndClient = NonNullable<Awaited<ReturnType<typeof projectWithClient>>>;

async function projectOfPhase(tx: Tx, phaseId: string) {
  const [row] = await tx
    .select({ projectId: phases.projectId })
    .from(phases)
    .where(eq(phases.id, phaseId));
  const found = row && (await projectWithClient(tx, row.projectId));
  const phase = found?.project.phases.find((p) => p.id === phaseId);
  return found && phase ? { ...found, phase } : null;
}

async function projectOfGate(tx: Tx, gateId: string) {
  const [gate] = await tx.select().from(gates).where(eq(gates.id, gateId));
  const found = gate && (await projectOfPhase(tx, gate.phaseId));
  return found ? { ...found, gate } : null;
}

type Gate = typeof gates.$inferSelect;

/** Who approves a gate, by name, and the client contact it goes to. */
async function approverOf(tx: Tx, client: ProjectAndClient['client'], gate: Gate) {
  if (gate.approverType === 'client') {
    const contact =
      client.contacts.find((c) => c.id === gate.approverContactId) ??
      client.contacts.find((c) => c.isPrimary);
    return { name: contact?.name ?? client.name, email: contact?.email ?? null };
  }
  const [person] = gate.approverUserId
    ? await tx
        .select({ name: profiles.fullName })
        .from(profiles)
        .where(eq(profiles.id, gate.approverUserId))
    : [];
  return { name: person?.name ?? 'the team', email: null };
}

async function activeOwners(tx: Tx, workspaceId: string) {
  const rows = await tx
    .select({ userId: memberships.userId })
    .from(memberships)
    .where(
      and(
        eq(memberships.workspaceId, workspaceId),
        eq(memberships.role, 'owner'),
        eq(memberships.status, 'active'),
      ),
    )
    .orderBy(asc(memberships.createdAt));
  return rows.map((r) => r.userId);
}

/** Queues an automatic email to a client. When it may go out is checked as it's sent. */
function queueClientMessage(
  tx: Tx,
  ctx: PerformContext,
  email: Pick<EmailToQueue, 'kind' | 'payload'> & { toEmail: string; timeZone: string },
) {
  return queueEmails(tx, ctx.workspaceId, [
    {
      kind: email.kind,
      toEmail: email.toEmail,
      audience: 'client',
      payload: { ...email.payload, message: ctx.message ?? null, timeZone: email.timeZone },
      dedupeKey: `${email.kind}:${ctx.event.id}`,
    },
  ]);
}

// ---- Proposals ----

const proposalMessage = (kind: 'proposal.nudge' | 'proposal.last_reminder') =>
  handler<ProposalFacts, { id: string; title: string; timeZone: string }>({
    async load(tx, { event, settings, now }) {
      const p = await getProposal(tx, event.subjectId);
      if (!p || p.deletedAt) return null;
      const client = p.clientId ? await getClient(tx, p.clientId) : null;
      const lead = !client && p.leadId ? await getLead(tx, p.leadId) : null;
      const expired = p.expiresAt !== null && p.expiresAt <= now;
      const open = p.status === 'sent' || p.status === 'viewed';
      const sender = p.sentBy ?? p.createdBy;
      return {
        facts: {
          title: p.title,
          client: client?.name ?? lead?.company ?? lead?.name ?? p.sentTo ?? 'the client',
          status: open && expired ? 'expired' : p.status,
          expiresOn: localDate(p.expiresAt ?? now, settings.timeZone),
          email: p.sentTo,
        },
        subject: { type: 'proposal', id: p.id },
        actors: [sender],
        tell: kind === 'proposal.last_reminder' && sender ? [sender] : [],
        data: { id: p.id, title: p.title, timeZone: client?.timeZone ?? settings.timeZone },
      };
    },
    async perform(_tx, { facts, data }, ctx) {
      return {
        href: `/sales/proposals/${data.id}`,
        after: (tx) =>
          queueClientMessage(tx, ctx, {
            kind,
            toEmail: facts.email!,
            timeZone: data.timeZone,
            payload: { proposalId: data.id, title: data.title, expiresOn: facts.expiresOn },
          }),
      };
    },
  });

// ---- Invoices from the billing plan ----

async function billFacts(
  tx: Tx,
  { project, client }: ProjectAndClient,
  because: string,
  due: (part: Awaited<ReturnType<typeof listBillingItems>>[number]) => boolean,
  baseCurrency: string,
): Promise<BillFacts> {
  const parts = (await listBillingItems(tx, [project.id])).filter(
    (p) => due(p) && (p.invoiceStatus === null || p.invoiceStatus === 'cancelled'),
  );
  // An invoice made from the quote itself, outside the plan, would be billed again.
  const [other] = project.quoteId
    ? await tx
        .select({ number: invoices.number })
        .from(invoices)
        .where(
          and(
            eq(invoices.quoteId, project.quoteId),
            ne(invoices.status, 'cancelled'),
            notInArray(
              invoices.id,
              tx
                .select({ id: billingItems.invoiceId })
                .from(billingItems)
                .where(
                  and(eq(billingItems.quoteId, project.quoteId), isNotNull(billingItems.invoiceId)),
                ),
            ),
          ),
        )
        .limit(1)
    : [];
  const currency = parts[0]?.currency ?? project.currency;
  return {
    project: project.name,
    client: client.name,
    because,
    parts: parts.map((p) => ({ id: p.id, label: p.label, amountMinor: p.amountMinor })),
    currency,
    foreign: currency !== baseCurrency,
    otherInvoice: other ? (other.number ?? 'draft') : null,
  };
}

async function draftInvoices(tx: Tx, facts: BillFacts, ctx: PerformContext): Promise<Performed> {
  const dueOn = addDays(
    localDate(ctx.now, ctx.settings.timeZone),
    ctx.settings.paymentTermsDays,
  );
  const made: string[] = [];
  for (const part of facts.parts)
    made.push(
      await createInvoiceFromBillingItem(
        tx,
        ctx.workspaceId,
        part.id,
        { dueOn },
        ctx.actorId,
        ctx.now,
      ),
    );
  return { href: `/invoices/${made[0]}` };
}

// ---- Phases ----

/**
 * The next phase to start: the first after `after` that isn't finished or skipped. `open` is an
 * earlier sign-off that is still needed; the database refuses to start a phase before it.
 */
function phaseAfter(project: ProjectAndClient['project'], after = -1) {
  const next = project.phases.find(
    (p) => p.position > after && p.status !== 'done' && p.status !== 'skipped',
  );
  const open = project.phases.find(
    (p) =>
      next &&
      p.position < next.position &&
      p.status !== 'skipped' &&
      p.gate &&
      p.gate.status !== 'approved' &&
      p.gate.status !== 'skipped',
  )?.gate;
  return { next: next ?? null, started: next ? next.status !== 'not_started' : false, open };
}

/** Why a phase doesn't start now, whatever set it off. */
function phaseHeld(
  project: ProjectAndClient['project'],
  { started, open }: ReturnType<typeof phaseAfter>,
) {
  if (project.status !== 'active') return 'The project isn’t active.';
  return open && !started ? `“${open.title}” still needs approval first.` : null;
}

/** Tells everyone on a project except whoever did it. */
function tellTeam(
  { project }: ProjectAndClient,
  ctx: PerformContext,
  update: { title: string; detail: string },
) {
  return (tx: Tx) =>
    notify(tx, {
      workspaceId: ctx.workspaceId,
      userIds: project.members.map((m) => m.userId),
      kind: 'automation.update',
      payload: { ...update, href: `/projects/${project.id}` },
    });
}

type PhaseData = ProjectAndClient & { phaseId: string | null; tell: boolean };

async function startNextPhase(
  tx: Tx,
  { facts, data }: Loaded<PhaseFacts, PhaseData>,
  ctx: PerformContext,
): Promise<Performed> {
  await startPhase(tx, data.phaseId!);
  return {
    href: `/projects/${data.project.id}`,
    after: data.tell
      ? tellTeam(data, ctx, {
          title: `${facts.phase} has started`,
          detail: `${facts.project} · ${facts.because}`,
        })
      : undefined,
  };
}

// ---- Sign-offs ----

async function loadWaiting(tx: Tx, gateId: string, days: number) {
  const found = await projectOfGate(tx, gateId);
  if (!found) return null;
  const { project, client, gate } = found;
  const approver = await approverOf(tx, client, gate);
  const facts: WaitingFacts = {
    projectId: project.id,
    project: project.name,
    gate: gate.title,
    waiting: gate.status === 'waiting',
    approver: approver.name,
    email: approver.email,
    days,
  };
  return {
    facts,
    subject: { type: 'project' as const, id: project.id },
    projectId: project.id,
    actors: [project.leadMemberId],
    data: { gateId: gate.id, leadId: project.leadMemberId, timeZone: client.timeZone },
  };
}

type WaitingData = { gateId: string; leadId: string | null; timeZone: string };

export const HANDLERS = {
  proposal_nudge: proposalMessage('proposal.nudge'),
  proposal_last_reminder: proposalMessage('proposal.last_reminder'),

  lead_follow_up: handler<LeadFacts, { id: string }>({
    async load(tx, { event, workspaceId }) {
      const lead = await getLead(tx, event.subjectId);
      if (!lead || lead.deletedAt) return null;
      const stage = (await listStages(tx, workspaceId)).find((s) => s.id === lead.stageId);
      return {
        facts: {
          name: lead.company ?? lead.name,
          open: stage?.kind === 'open',
          hasFollowUp: lead.nextFollowUpAt !== null,
        },
        subject: { type: 'lead', id: lead.id },
        actors: [lead.ownerId],
        data: { id: lead.id },
      };
    },
    async perform(tx, { data }, { now, settings, actorId }) {
      const [year, month, day] = localDate(now, settings.timeZone).split('-').map(Number);
      const at = zonedTime({ year: year!, month: month!, day: day!, hour: 11 }, settings.timeZone);
      await setFollowUp(tx, data.id, at, actorId);
      return { href: `/leads/${data.id}` };
    },
  }),

  project_from_proposal: handler<StartFacts, { clientId: string | null }>({
    async load(tx, { event }) {
      const p = await getProposal(tx, event.subjectId);
      if (!p || p.deletedAt) return null;
      const start = await projectStart(tx, { proposalId: p.id });
      const client = p.clientId ? await getClient(tx, p.clientId) : null;
      const [started] = await tx
        .select({ name: projects.name })
        .from(projects)
        .where(and(eq(projects.proposalId, p.id), isNull(projects.deletedAt)));
      return {
        facts: {
          proposalId: p.id,
          signed: p.status === 'signed',
          client: client?.name ?? null,
          name: start?.name ?? p.title.replace(/^Proposal for /, 'Project for '),
          budgetMinor: start?.budgetMinor ?? null,
          currency: start?.currency ?? client?.currency ?? 'INR',
          existing: start?.existing?.name ?? started?.name ?? null,
        },
        subject: { type: 'proposal', id: p.id },
        actors: [p.sentBy, p.createdBy],
        data: { clientId: p.clientId },
      };
    },
    async perform(tx, { facts, data }, { workspaceId, now, settings, actorId }) {
      const startOn = localDate(now, settings.timeZone);
      const id = await createProject(
        tx,
        workspaceId,
        {
          name: facts.name,
          proposalId: facts.proposalId,
          // Its quote's client, currency, budget and scope; without a quote, the proposal's client.
          clientId: data.clientId ?? undefined,
          startOn,
          dueOn: addDays(startOn, DEFAULT_PROJECT_DAYS),
        },
        actorId,
      );
      return { href: `/projects/${id}` };
    },
  }),

  advance_invoice: handler<BillFacts, null>({
    async load(tx, { event, settings }) {
      const found = await projectWithClient(tx, event.subjectId);
      // Only what a signature agreed; a project started by hand is billed by hand.
      if (!found?.project.proposalId) return null;
      return {
        facts: await billFacts(
          tx,
          found,
          `${found.client.name} signed the proposal`,
          (p) => p.dueKind === 'signing',
          settings.baseCurrency,
        ),
        subject: { type: 'project', id: found.project.id },
        projectId: found.project.id,
        actors: [found.project.createdBy],
        data: null,
      };
    },
    perform: (tx, { facts }, ctx) => draftInvoices(tx, facts, ctx),
  }),

  portal_invite: handler<PortalFacts, { contactId: string | null }>({
    async load(tx, { event }) {
      const p = await getProposal(tx, event.subjectId);
      const client = p?.clientId ? await getClient(tx, p.clientId) : null;
      if (!p || !client || client.deletedAt) return null;
      // The main contact, or the first one with somewhere to send the invite.
      const contact = client.contacts.find((c) => c.email) ?? client.contacts[0];
      return {
        facts: {
          clientId: client.id,
          client: client.name,
          contact: contact?.name ?? null,
          email: contact?.email ?? null,
          invited: client.contacts.some((c) => c.portalInvitedAt && !c.portalRevokedAt),
        },
        subject: { type: 'client', id: client.id },
        actors: [p.sentBy, p.createdBy],
        data: { contactId: contact?.id ?? null },
      };
    },
    async perform(tx, { facts, data }, { workspaceId, event, actorId }) {
      const { email } = await invitePortalContact(tx, data.contactId!, actorId);
      return {
        href: `/clients/${facts.clientId}`,
        after: (service) =>
          queueEmails(service, workspaceId, [
            {
              kind: 'portal.invited',
              toEmail: email,
              audience: 'client',
              payload: { contactName: facts.contact },
              dedupeKey: `portal.invited:${data.contactId}:${event.id}`,
            },
          ]),
      };
    },
  }),

  first_phase: handler<PhaseFacts, PhaseData>({
    async load(tx, { event }) {
      const [part] = await tx
        .select({ projectId: billingItems.projectId, dueKind: billingItems.dueKind })
        .from(billingItems)
        .where(eq(billingItems.invoiceId, event.subjectId));
      const found = part && (await projectWithClient(tx, part.projectId));
      // An invoice outside a billing plan starts nothing.
      if (!found) return null;
      const { project, client } = found;
      const after = phaseAfter(project);
      const { next, started } = after;
      return {
        facts: {
          projectId: project.id,
          project: project.name,
          because: `${client.name} paid the advance`,
          notDue:
            part.dueKind !== 'signing'
              ? 'This invoice isn’t the advance.'
              : phaseHeld(project, after),
          phase: next?.name ?? null,
          started,
        },
        subject: { type: 'project', id: project.id },
        projectId: project.id,
        actors: [project.leadMemberId],
        data: { ...found, phaseId: next?.id ?? null, tell: true },
      };
    },
    perform: startNextPhase,
  }),

  signoff_request: handler<SignoffFacts, { gateId: string | null }>({
    async load(tx, { event }) {
      const found = await projectOfPhase(tx, event.subjectId);
      if (!found) return null;
      const { project, client, phase } = found;
      const approver = phase.gate ? await approverOf(tx, client, phase.gate) : null;
      return {
        facts: {
          projectId: project.id,
          project: project.name,
          phase: phase.name,
          gate: phase.gate?.title ?? null,
          gateStatus: phase.gate?.status ?? null,
          approver: approver?.name ?? client.name,
          finished: phase.checklist.length > 0 && phase.checklist.every((i) => i.doneAt),
        },
        subject: { type: 'project', id: project.id },
        projectId: project.id,
        actors: [project.leadMemberId],
        data: { gateId: phase.gate?.id ?? null },
      };
    },
    async perform(tx, { facts, data }, { message }) {
      const request = await requestGateApproval(tx, data.gateId!, message);
      return {
        href: `/projects/${facts.projectId}`,
        after: (service) => deliverEvent(service, request),
      };
    },
  }),

  signoff_reminder: handler<WaitingFacts, WaitingData>({
    load: (tx, { event }) => loadWaiting(tx, event.subjectId, AUTOMATIONS.signoff_reminder.days!),
    async perform(_tx, { facts, data }, ctx) {
      return {
        href: `/projects/${facts.projectId}`,
        after: (tx) =>
          queueClientMessage(tx, ctx, {
            kind: 'gate.reminder',
            toEmail: facts.email!,
            timeZone: data.timeZone,
            payload: {
              gateId: data.gateId,
              gate: facts.gate,
              projectId: facts.projectId,
              project: facts.project,
            },
          }),
      };
    },
  }),

  signoff_overdue: handler<WaitingFacts, WaitingData>({
    load: (tx, { event }) => loadWaiting(tx, event.subjectId, AUTOMATIONS.signoff_overdue.days!),
    async perform(_tx, { facts, data }, { workspaceId }) {
      return {
        href: `/projects/${facts.projectId}`,
        after: async (tx) =>
          notify(tx, {
            workspaceId,
            userIds: data.leadId ? [data.leadId] : await activeOwners(tx, workspaceId),
            kind: 'automation.update',
            payload: {
              title: `${facts.approver} hasn’t answered “${facts.gate}”`,
              detail: `${facts.project} · waiting for ${facts.days} days`,
              href: `/projects/${facts.projectId}`,
            },
          }),
      };
    },
  }),

  next_phase: handler<PhaseFacts, PhaseData>({
    async load(tx, { event }) {
      const found = await projectOfGate(tx, event.subjectId);
      if (!found) return null;
      const { project, phase, gate, client } = found;
      const after = phaseAfter(project, phase.position);
      const { next, started } = after;
      return {
        facts: {
          projectId: project.id,
          project: project.name,
          because: `${(await approverOf(tx, client, gate)).name} approved ${phase.name}`,
          notDue:
            gate.status !== 'approved'
              ? 'The approval was reopened.'
              : phaseHeld(project, after),
          phase: next?.name ?? null,
          started,
        },
        subject: { type: 'project', id: project.id },
        projectId: project.id,
        actors: [project.leadMemberId],
        data: { ...found, phaseId: next?.id ?? null, tell: false },
      };
    },
    perform: startNextPhase,
  }),

  phase_invoice: handler<BillFacts, null>({
    async load(tx, { event, settings }) {
      const found = await projectOfGate(tx, event.subjectId);
      if (!found || found.gate.status !== 'approved') return null;
      const { project, phase, gate, client } = found;
      return {
        facts: await billFacts(
          tx,
          found,
          `${(await approverOf(tx, client, gate)).name} approved ${phase.name}`,
          (p) => p.phaseId === phase.id,
          settings.baseCurrency,
        ),
        subject: { type: 'project', id: project.id },
        projectId: project.id,
        actors: [project.createdBy],
        data: null,
      };
    },
    perform: (tx, { facts }, ctx) => draftInvoices(tx, facts, ctx),
  }),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- each handler's own data
} satisfies { [K in AutomationKey]: Handler<FactsOf<K>, any> };

/** The handler for an automation, for the runner: what it loads is only handed back to it. */
export function handlerOf<K extends AutomationKey>(key: K): Handler<FactsOf<K>, unknown> {
  return HANDLERS[key] as unknown as Handler<FactsOf<K>, unknown>;
}

