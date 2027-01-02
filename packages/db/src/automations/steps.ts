// The steps that wait for a person (Ready for you) and each workspace's settings. Reading runs as
// the member; deciding runs the same function as a person's click, as that person.
import { isDeepStrictEqual } from 'node:util';
import {
  automation,
  AUTOMATION_KEYS,
  AUTOMATIONS,
  APPROVALS_BEFORE_OFFER,
  MODE_LABELS,
  offersDoIt,
  plan,
  type AutomationKey,
  type AutomationMode,
} from '@agency-os/core';
import { and, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { AccountError, call } from '../accounts';
import type { Db, Session, Tx } from '../client';
import { withService } from '../client';
import { auditLog, automationRuns, automationSettings, events } from '../schema';
import { workspaceSettings } from '../settings';
import { handlerOf, type RunContext } from './handlers';
import { automationModes, couldDo, performAs, recordStep } from './runner';

export type AutomationRun = typeof automationRuns.$inferSelect;

/** Waiting for a person: prepared, or tried and failed. */
const OPEN = ['waiting', 'failed'] as const;

// ---- Ready for you ----

/** What waits for this member, newest first. RLS leaves out what they couldn't do by hand. */
export async function readySteps(tx: Tx, workspaceId: string, limit = 50) {
  return tx
    .select()
    .from(automationRuns)
    .where(
      and(eq(automationRuns.workspaceId, workspaceId), inArray(automationRuns.status, [...OPEN])),
    )
    .orderBy(desc(automationRuns.createdAt), desc(automationRuns.id))
    .limit(limit);
}

async function contextOf(tx: Tx, run: AutomationRun, now: Date): Promise<RunContext> {
  const [event] = await tx.select().from(events).where(eq(events.id, run.eventId));
  return {
    workspaceId: run.workspaceId,
    now,
    settings: await workspaceSettings(tx, run.workspaceId),
    event: event!,
  };
}

/** The step as it stands now: what there is to do, or why there is nothing left. */
async function replan(tx: Tx, run: AutomationRun, ctx: RunContext) {
  const key: AutomationKey = run.automation;
  const loaded = await handlerOf(key).load(tx, ctx);
  if (!loaded) return { act: 'nothing' as const, reason: 'This record is no longer there.' };
  const mode = (await automationModes(tx, run.workspaceId))(key);
  const planned = plan(key, mode, loaded.facts);
  return planned.act === 'nothing' ? planned : { ...planned, loaded };
}

async function close(tx: Tx, run: AutomationRun, reason: string, now: Date) {
  await tx
    .update(automationRuns)
    .set({ status: 'dismissed', result: { reason }, decidedBy: null, decidedAt: now })
    .where(eq(automationRuns.id, run.id));
}

/**
 * Brings the waiting steps up to date: one whose reason is gone (done by hand, signed, switched
 * off) closes itself and keeps why; one whose facts changed says the new ones.
 */
export async function refreshSteps(
  db: Db,
  workspaceId: string,
  { now = new Date(), limit = 20 }: { now?: Date; limit?: number } = {},
) {
  const ids = await withService(db, workspaceId, async (tx, ws) =>
    (await readySteps(tx, ws, limit)).map((r) => r.id),
  );
  let closed = 0;
  for (const id of ids)
    closed += await withService(db, workspaceId, async (tx, ws) => {
      const [run] = await tx
        .select()
        .from(automationRuns)
        .where(
          and(
            eq(automationRuns.workspaceId, ws),
            eq(automationRuns.id, id),
            inArray(automationRuns.status, [...OPEN]),
          ),
        )
        .for('update', { skipLocked: true });
      if (!run) return 0;
      const planned = await replan(tx, run, await contextOf(tx, run, now));
      if (planned.act === 'nothing') {
        await close(tx, run, planned.reason, now);
        return 1;
      }
      if (!isDeepStrictEqual(planned.step, run.prepared))
        await tx
          .update(automationRuns)
          .set({ prepared: planned.step })
          .where(eq(automationRuns.id, run.id));
      return 0;
    });
  return { closed };
}

/** Locks an open step for this person to decide, if they could do it by hand. */
async function openStep(tx: Tx, workspaceId: string, runId: string, userId: string) {
  const [run] = await tx
    .select()
    .from(automationRuns)
    .where(and(eq(automationRuns.workspaceId, workspaceId), eq(automationRuns.id, runId)))
    .for('update');
  if (!run || !(await couldDo(tx, workspaceId, userId, run.needs, run.projectId)))
    throw new AccountError('step_not_found');
  if (run.status !== 'waiting' && run.status !== 'failed') throw new AccountError('step_decided');
  return run;
}

export type Decided = { status: 'done'; href?: string } | { status: 'closed'; reason: string };

/**
 * Approves a step: does it as this person, with their access and the plan's limits. When the
 * record has changed since and there is nothing left to do, it closes and says why. An error
 * (a limit, a phase that can't start) is theirs to read, and the step stays.
 */
export async function approveStep(
  db: Db,
  session: Session,
  workspaceId: string,
  runId: string,
  { message, now = new Date() }: { message?: string; now?: Date } = {},
): Promise<Decided> {
  return withService(db, workspaceId, async (tx, ws) => {
    const run = await openStep(tx, ws, runId, session.userId);
    const ctx = await contextOf(tx, run, now);
    const planned = await replan(tx, run, ctx);
    if (planned.act === 'nothing') {
      await close(tx, run, planned.reason, now);
      return { status: 'closed', reason: planned.reason };
    }
    const { step } = planned;
    if (step.needsPerson) throw new AccountError('step_needs_person', step.needsPerson);
    const words = message?.trim();
    if (step.message && message !== undefined && !words)
      throw new AccountError('step_message_required');
    if (words && words.length > MAX_STEP_MESSAGE) throw new AccountError('step_message_too_long');
    const key: AutomationKey = run.automation;
    const { href } = await performAs(
      tx,
      key,
      planned.loaded,
      ctx,
      session.userId,
      step.message ? (words ?? step.message) : undefined,
    );
    await tx
      .update(automationRuns)
      .set({
        status: 'done',
        prepared: step,
        result: { text: planned.did, href },
        edited: Boolean(step.message && words && words !== step.message),
        decidedBy: session.userId,
        decidedAt: now,
      })
      .where(eq(automationRuns.id, run.id));
    await recordStep(tx, ws, {
      runId: run.id,
      key,
      subject: planned.loaded.subject,
      did: planned.did,
      href,
      approvedBy: session.userId,
    });
    return { status: 'done', href };
  });
}

export const MAX_STEP_MESSAGE = 2000;

/** Sets a step aside: nothing is done, and it won't come back for the same event. */
export async function dismissStep(
  db: Db,
  session: Session,
  workspaceId: string,
  runId: string,
  now = new Date(),
) {
  await withService(db, workspaceId, async (tx, ws) => {
    const run = await openStep(tx, ws, runId, session.userId);
    await tx
      .update(automationRuns)
      .set({ status: 'dismissed', decidedBy: session.userId, decidedAt: now })
      .where(eq(automationRuns.id, run.id));
    await tx.insert(auditLog).values({
      workspaceId: ws,
      actorId: session.userId,
      action: 'automation.dismissed',
      subjectType: run.subjectType,
      subjectId: run.subjectId,
      changes: {
        subject: AUTOMATIONS[run.automation].then,
        detail: run.prepared.title,
        automation: run.automation,
      },
    });
  });
}

// ---- Settings ----

export type AutomationSetting = {
  key: AutomationKey;
  mode: AutomationMode;
  /** When it last did something or prepared a step. Null for members who can't see runs. */
  lastRanAt: Date | null;
};

/** Every automation with its setting and when it last ran, in the catalogue's order. */
export async function listAutomationSettings(
  tx: Tx,
  workspaceId: string,
): Promise<AutomationSetting[]> {
  const modeOf = await automationModes(tx, workspaceId);
  const rows = await tx
    .select({
      automation: automationRuns.automation,
      at: sql<string>`max(${automationRuns.createdAt})`,
    })
    .from(automationRuns)
    .where(eq(automationRuns.workspaceId, workspaceId))
    .groupBy(automationRuns.automation);
  const last = new Map(rows.map((r) => [r.automation, new Date(r.at)]));
  return AUTOMATION_KEYS.map((key) => ({
    key,
    mode: modeOf(key),
    lastRanAt: last.get(key) ?? null,
  }));
}

async function save(
  tx: Tx,
  workspaceId: string,
  key: AutomationKey,
  actorId: string,
  change: { mode: AutomationMode } | { keepAskingSince: string },
) {
  const current = (await automationModes(tx, workspaceId))(key);
  const mode = 'mode' in change ? change.mode : current;
  const options = 'keepAskingSince' in change ? change : {};
  const [row] = await call(() =>
    tx
      .insert(automationSettings)
      .values({ workspaceId, automation: key, mode, options, changedBy: actorId })
      .onConflictDoUpdate({
        target: [automationSettings.workspaceId, automationSettings.automation],
        set: { mode, options, changedBy: actorId, updatedAt: new Date() },
      })
      .returning({ mode: automationSettings.mode }),
  );
  if (!row) throw new AccountError('no_access');
  return current;
}

/** Owners and admins only (workspace.manage), checked here and by row-level security. */
async function canManage(tx: Tx, workspaceId: string) {
  const [row] = await tx.execute<{ ok: boolean }>(
    sql`select has_permission(${workspaceId}::uuid, 'workspace.manage') as ok`,
  );
  if (!row?.ok) throw new AccountError('no_access');
}

/** Switches an automation. Steps already waiting close on their own when it's switched off. */
export async function setAutomationMode(
  tx: Tx,
  workspaceId: string,
  key: AutomationKey,
  mode: AutomationMode,
  actorId: string,
) {
  await canManage(tx, workspaceId);
  const before = await save(tx, workspaceId, key, actorId, { mode });
  if (before === mode) return;
  await tx.insert(auditLog).values({
    workspaceId,
    actorId,
    action: 'automation.changed',
    subjectType: 'workspace',
    subjectId: workspaceId,
    changes: {
      subject: automation(key).then,
      detail: `${MODE_LABELS[before]} to ${MODE_LABELS[mode]}`,
      automation: key,
    },
  });
}

/** They'd rather keep approving: the offer waits for five more approvals. */
export async function keepAsking(
  tx: Tx,
  workspaceId: string,
  key: AutomationKey,
  actorId: string,
  now = new Date(),
) {
  await canManage(tx, workspaceId);
  await save(tx, workspaceId, key, actorId, { keepAskingSince: now.toISOString() });
}

/**
 * The automations to offer "Do it" for: the last five steps people decided, since it was last
 * switched or declined, were all approved as prepared. Reads runs, so it's for those who manage
 * the workspace; for anyone else it finds nothing to offer.
 */
export async function automationOffers(tx: Tx, workspaceId: string): Promise<AutomationKey[]> {
  const settings = await tx
    .select()
    .from(automationSettings)
    .where(eq(automationSettings.workspaceId, workspaceId));
  const ranked = tx
    .select({
      automation: automationRuns.automation,
      status: automationRuns.status,
      edited: automationRuns.edited,
      decidedAt: automationRuns.decidedAt,
      n: sql<number>`row_number() over (partition by ${automationRuns.automation} order by ${automationRuns.decidedAt} desc)::int`.as(
        'n',
      ),
    })
    .from(automationRuns)
    .where(and(eq(automationRuns.workspaceId, workspaceId), isNotNull(automationRuns.decidedBy)))
    .as('ranked');
  const rows = await tx
    .select()
    .from(ranked)
    .where(sql`${ranked.n} <= ${APPROVALS_BEFORE_OFFER}`)
    .orderBy(ranked.n);
  return AUTOMATION_KEYS.filter((key) => {
    const setting = settings.find((s) => s.automation === key);
    const since = setting?.options.keepAskingSince
      ? new Date(setting.options.keepAskingSince)
      : setting?.updatedAt;
    return offersDoIt(
      setting?.mode ?? AUTOMATIONS[key].default,
      rows
        .filter((r) => r.automation === key && (!since || r.decidedAt! > since))
        .map((r) => ({ approved: r.status === 'done', edited: r.edited })),
    );
  });
}
