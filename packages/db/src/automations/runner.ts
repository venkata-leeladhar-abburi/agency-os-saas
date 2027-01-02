// Works through a workspace's events: runs the automations each one starts, records what each did
// once (unique on workspace, automation and event), and prepares the steps that wait for a person.
import {
  automation,
  AUTOMATIONS,
  automationsFor,
  plan,
  type AutomationKey,
  type AutomationMode,
  type FactsOf,
  type PreparedStep,
} from '@agency-os/core';
import { and, asc, eq, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { AccountError } from '../accounts';
import type { Db, Tx } from '../client';
import { withService } from '../client';
import { notify } from '../platform';
import { activities, auditLog, automationRuns, automationSettings, events } from '../schema';
import { workspaceSettings, type WorkspaceSettings } from '../settings';
import type { EventRow } from './events';
import { activeOwners, handlerOf, type Loaded, type RunContext } from './handlers';

/** The first try and three more; then it shows in Ready for you as "Couldn't do this". */
export const MAX_EVENT_ATTEMPTS = 4;
/** Minutes before each new try. */
const RETRY_AFTER = [1, 5, 30];

/** What a person is told when the error isn't one of ours with its own words. */
const UNKNOWN_ERROR = 'Something went wrong on our side. Try again, or do it by hand.';

export const reasonOf = (error: unknown) =>
  error instanceof AccountError ? error.message : UNKNOWN_ERROR;

/** Each automation's setting: the workspace's own, or the default. */
export async function automationModes(tx: Tx, workspaceId: string) {
  const rows = await tx
    .select({ automation: automationSettings.automation, mode: automationSettings.mode })
    .from(automationSettings)
    .where(eq(automationSettings.workspaceId, workspaceId));
  const saved = new Map(rows.map((r) => [r.automation, r.mode]));
  return (key: AutomationKey): AutomationMode => saved.get(key) ?? AUTOMATIONS[key].default;
}

// ---- Acting as a person, inside the service role's transaction ----

async function actAs(tx: Tx, userId: string) {
  const claims = JSON.stringify({ sub: userId, role: 'authenticated' });
  await tx.execute(sql`select set_config('request.jwt.claims', ${claims}, true)`);
  await tx.execute(sql`set local role authenticated`);
}

async function backToService(tx: Tx) {
  await tx.execute(sql`set local role service_role`);
  await tx.execute(sql`select set_config('request.jwt.claims', '', true)`);
}

/** Whether this person could do the step by hand: the permission, on its project for "own". */
export async function couldDo(
  tx: Tx,
  workspaceId: string,
  userId: string,
  needs: string,
  projectId: string | null,
) {
  await actAs(tx, userId);
  const [row] = await tx.execute<{ ok: boolean }>(
    sql`select can_project(${workspaceId}::uuid, ${projectId}::uuid, ${needs}) as ok`,
  );
  await backToService(tx);
  return Boolean(row?.ok);
}

/** Who it runs as when nobody clicked: the person responsible, else an owner. */
async function actorFor(
  tx: Tx,
  workspaceId: string,
  key: AutomationKey,
  loaded: Loaded<unknown, unknown>,
) {
  const people = [...loaded.actors, ...(await activeOwners(tx, workspaceId))];
  for (const id of new Set(people.flatMap((p) => (p ? [p] : []))))
    if (await couldDo(tx, workspaceId, id, AUTOMATIONS[key].needs, loaded.projectId ?? null))
      return id;
  throw new AccountError('no_access', 'Nobody in the workspace has access to do this.');
}

/**
 * Does the step as the person, then writes its emails and notifications as the service role, in
 * a savepoint: it all happens or none of it does.
 */
export async function performAs<K extends AutomationKey>(
  tx: Tx,
  key: K,
  loaded: Loaded<FactsOf<K>, unknown>,
  ctx: RunContext,
  actorId: string,
  message?: string,
) {
  return tx.transaction(async (step) => {
    await actAs(step, actorId);
    const done = await handlerOf(key).perform(step, loaded, { ...ctx, actorId, message });
    // Checks that wait for the commit would fail the whole run; here they fail this step.
    await step.execute(sql`set constraints all immediate`);
    await step.execute(sql`set constraints all deferred`);
    await backToService(step);
    await done.after?.(step);
    return { href: done.href };
  });
}

/** Puts an automatic step in its record's activity and in the audit log. */
export async function recordStep(
  tx: Tx,
  workspaceId: string,
  step: {
    runId: string;
    key: AutomationKey;
    subject: { type: string; id: string };
    did: string;
    href?: string;
    /** Who approved it; null when it was done by itself. */
    approvedBy: string | null;
    /** Who it ran as when nobody approved it. */
    ranAs?: string;
  },
) {
  if (step.ranAs)
    // What the step wrote for that person in this transaction: they didn't do it, so it
    // isn't shown as theirs.
    await tx
      .update(activities)
      .set({
        actorId: null,
        meta: sql`${activities.meta} || ${JSON.stringify({ automation: step.key })}::jsonb`,
      })
      .where(
        and(
          eq(activities.workspaceId, workspaceId),
          eq(activities.actorId, step.ranAs),
          sql`${activities.createdAt} = now()`,
        ),
      );
  await tx.insert(activities).values({
    workspaceId,
    subjectType: step.subject.type,
    subjectId: step.subject.id,
    kind: 'automation',
    actorId: step.approvedBy,
    meta: {
      automation: step.key,
      runId: step.runId,
      text: step.did,
      ...(step.href ? { href: step.href } : {}),
    },
  });
  const a = AUTOMATIONS[step.key];
  await tx.insert(auditLog).values({
    workspaceId,
    actorId: step.approvedBy,
    action: step.approvedBy ? 'automation.approved' : 'automation.ran',
    subjectType: step.subject.type,
    subjectId: step.subject.id,
    changes: { subject: a.then, detail: step.did, automation: step.key },
  });
}

// ---- One event ----

type Outcome = 'nothing' | 'done' | 'waiting';

/** A step that failed, with what it was, so Ready for you can show it. */
class StepFailed extends Error {
  constructor(
    readonly reason: unknown,
    readonly loaded: Loaded<unknown, unknown>,
    readonly step: PreparedStep,
  ) {
    super(reason instanceof Error ? reason.message : String(reason), { cause: reason });
  }
}

async function runOne<K extends AutomationKey>(
  tx: Tx,
  key: K,
  mode: AutomationMode,
  ctx: RunContext,
): Promise<Outcome> {
  const { workspaceId, event } = ctx;
  if (mode === 'off') return 'nothing';
  const loaded = await handlerOf(key).load(tx, ctx);
  if (!loaded) return 'nothing';
  const planned = plan(key, mode, loaded.facts);
  if (planned.act === 'nothing') return 'nothing';
  const needs = AUTOMATIONS[key].needs;
  const row = {
    workspaceId,
    automation: key,
    eventId: event.id,
    subjectType: loaded.subject.type,
    subjectId: loaded.subject.id,
    projectId: loaded.projectId ?? null,
    needs,
    prepared: planned.step,
  };

  let outcome: Outcome;
  if (planned.act === 'ask') {
    // The same thing can come round again (a checklist reopened and finished) while its step
    // still waits: one step is enough. One at a time, so two runners agree.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`${key}:${event.subjectId}`}, 18))`,
    );
    const [already] = await tx
      .select({ id: automationRuns.id })
      .from(automationRuns)
      .innerJoin(events, eq(events.id, automationRuns.eventId))
      .where(
        and(
          eq(automationRuns.workspaceId, workspaceId),
          eq(automationRuns.automation, key),
          inArray(automationRuns.status, ['waiting', 'failed']),
          eq(events.subjectId, event.subjectId),
        ),
      )
      .limit(1);
    if (already) return 'nothing';
    await tx.insert(automationRuns).values({ ...row, status: 'waiting' });
    outcome = 'waiting';
  } else {
    try {
      const ranAs = await actorFor(tx, workspaceId, key, loaded);
      const { href } = await performAs(tx, key, loaded, ctx, ranAs, planned.step.message);
      const [run] = await tx
        .insert(automationRuns)
        .values({ ...row, status: 'done', result: { text: planned.did, href } })
        .returning({ id: automationRuns.id });
      await recordStep(tx, workspaceId, {
        runId: run!.id,
        key,
        subject: loaded.subject,
        did: planned.did,
        href,
        approvedBy: null,
        ranAs,
      });
      outcome = 'done';
    } catch (error) {
      throw new StepFailed(error, loaded, planned.step);
    }
  }
  if (loaded.tell?.length)
    await notify(tx, {
      workspaceId,
      userIds: loaded.tell,
      kind: 'automation.update',
      payload: {
        title: planned.step.title,
        detail: planned.act === 'ask' ? 'Ready for you in Today' : planned.step.detail,
        href:
          planned.act === 'ask' ? '' : `/${RECORD_PATHS[loaded.subject.type]}/${loaded.subject.id}`,
      },
    });
  return outcome;
}

const RECORD_PATHS: Record<Loaded<unknown, unknown>['subject']['type'], string> = {
  lead: 'leads',
  client: 'clients',
  proposal: 'sales/proposals',
  project: 'projects',
};

/** What failed, kept for a person: with the step when it got that far. */
async function giveUp(tx: Tx, event: EventRow, key: AutomationKey, error: unknown) {
  const a = automation(key);
  const known = error instanceof StepFailed ? error : null;
  await tx
    .insert(automationRuns)
    .values({
      workspaceId: event.workspaceId,
      automation: key,
      eventId: event.id,
      status: 'failed',
      subjectType: known?.loaded.subject.type ?? event.subjectType,
      subjectId: known?.loaded.subject.id ?? event.subjectId,
      projectId: known?.loaded.projectId ?? null,
      needs: a.needs,
      prepared: known?.step ?? { title: a.then, detail: `${a.when}.`, approve: 'Try again' },
      result: { reason: reasonOf(known ? known.reason : error) },
    })
    .onConflictDoNothing();
}

const tooOften = (event: EventRow) => event.attempts + 1 >= MAX_EVENT_ATTEMPTS;

/** Counts a failed try: again in a few minutes, or for good. */
async function tryLater(tx: Tx, event: EventRow, error: unknown, now: Date) {
  const attempts = event.attempts + 1;
  const wait = RETRY_AFTER[Math.min(attempts, RETRY_AFTER.length) - 1]!;
  const text = error instanceof Error ? error.message : String(error);
  await tx
    .update(events)
    .set({
      attempts,
      lastError: text.slice(0, 500),
      nextAttemptAt: new Date(now.getTime() + wait * 60_000),
      processedAt: tooOften(event) ? now : null,
    })
    .where(eq(events.id, event.id));
}

export type RunTotals = { events: number; done: number; waiting: number; failed: number };

/**
 * Runs up to `limit` of a workspace's events, oldest first, each in its own transaction with its
 * row locked: a second runner takes the next one. An event that starts another (a signature, its
 * project) is followed in the same go.
 */
export async function runEvents(
  db: Db,
  workspaceId: string,
  { now = new Date(), limit = 100 }: { now?: Date; limit?: number } = {},
): Promise<RunTotals> {
  const totals: RunTotals = { events: 0, done: 0, waiting: 0, failed: 0 };
  while (totals.events < limit) {
    const ran = await withService(db, workspaceId, (tx, ws) => runNext(tx, ws, now));
    if (!ran) break;
    totals.events++;
    for (const outcome of ran) if (outcome !== 'nothing') totals[outcome]++;
  }
  return totals;
}

async function runNext(tx: Tx, workspaceId: string, now: Date) {
  const [event] = await tx
    .select()
    .from(events)
    .where(
      and(
        eq(events.workspaceId, workspaceId),
        isNull(events.processedAt),
        or(eq(events.attempts, 0), lte(events.nextAttemptAt, now)),
      ),
    )
    .orderBy(asc(events.createdAt), asc(events.id))
    .limit(1)
    .for('update', { skipLocked: true });
  if (!event) return null;

  const keys = automationsFor(event.kind);
  const outcomes: (Outcome | 'failed')[] = [];
  const errors: [AutomationKey, unknown][] = [];
  if (keys.length) {
    const modeOf = await automationModes(tx, workspaceId);
    const settings: WorkspaceSettings = await workspaceSettings(tx, workspaceId);
    const ran = await tx
      .select({ key: automationRuns.automation })
      .from(automationRuns)
      .where(
        and(eq(automationRuns.workspaceId, workspaceId), eq(automationRuns.eventId, event.id)),
      );
    for (const key of keys) {
      // Done on an earlier try, when another automation of this event failed.
      if (ran.some((r) => r.key === key)) continue;
      try {
        outcomes.push(
          await tx.transaction((step) =>
            runOne(step, key, modeOf(key), { workspaceId, now, settings, event }),
          ),
        );
      } catch (error) {
        errors.push([key, error]);
      }
    }
  }
  if (!errors.length) {
    await tx.update(events).set({ processedAt: now }).where(eq(events.id, event.id));
    return outcomes;
  }
  if (tooOften(event))
    for (const [key, error] of errors) {
      await giveUp(tx, event, key, error);
      outcomes.push('failed');
    }
  await tryLater(tx, event, errors[0]![1], now);
  return outcomes;
}
