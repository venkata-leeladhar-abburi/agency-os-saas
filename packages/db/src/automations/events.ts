// Events: what happened, for the automations to act on. Changes members make are written by
// triggers (migration automations_rls), so an event exists exactly when the change did.
import { AUTOMATIONS, type EventKind } from '@agency-os/core';
import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../client';
import { withService } from '../client';
import { localDate } from '../invoices';
import { expireProposals } from '../sales-docs';
import { events } from '../schema';
import { workspaceSettings } from '../settings';

export type EventRow = typeof events.$inferSelect;

export type NewEvent = {
  workspaceId: string;
  kind: EventKind;
  subjectType: string;
  subjectId: string;
  payload?: Record<string, unknown>;
  /** The same key is written once. Leave it out when the change itself can only happen once. */
  key?: string;
};

/**
 * Writes an event in the caller's transaction, beside the change it is about. Service role only
 * (jobs, webhooks, public links): for a change members make, add a trigger that calls the SQL
 * function emit_event(), so nobody can make an event up.
 */
export async function emitEvent(tx: Tx, event: NewEvent) {
  await tx
    .insert(events)
    .values({
      workspaceId: event.workspaceId,
      kind: event.kind,
      subjectType: event.subjectType,
      subjectId: event.subjectId,
      payload: event.payload ?? {},
      dedupeKey: event.key ?? null,
    })
    .onConflictDoNothing();
}

/**
 * The timed ones, each morning (and with the day's first Today): what has now waited long enough,
 * once each. Days are counted on the workspace's own calendar: sent on Monday, "3 days" is
 * Thursday morning. Example records are left alone. Proposals past their date expire first, so
 * nobody is reminded about one that is closed.
 */
export async function emitTimedEvents(db: Db, workspaceId: string, now = new Date()) {
  const at = now.toISOString();
  return withService(db, workspaceId, async (tx, ws) => {
    await expireProposals(tx, ws, now);
    const { timeZone } = await workspaceSettings(tx, ws);
    const today = localDate(now, timeZone);
    /** The calendar date of a moment, where the workspace is. */
    const day = (moment: string) => sql`(${sql.raw(moment)} at time zone ${timeZone})::date`;
    /** That many days before today (after it, when negative). */
    const ago = (days: number) => sql`(${today}::date - ${days}::int)`;
    const rows = await tx.execute<{ id: string }>(sql`
      insert into events (workspace_id, kind, subject_type, subject_id, dedupe_key)
      select ${ws}::uuid, d.kind, d.type, d.id, d.key from (
        select 'proposal.unsigned' as kind, 'proposal' as type, p.id, 'proposal.unsigned:' || p.id as key
          from proposals p
          where p.workspace_id = ${ws} and p.status = 'viewed' and p.deleted_at is null and not p.is_example
            and ${day('p.first_viewed_at')} <= ${ago(AUTOMATIONS.proposal_nudge.days!)}
        union all
        select 'proposal.expiring', 'proposal', p.id, 'proposal.expiring:' || p.id || ':' || p.expires_at::text
          from proposals p
          where p.workspace_id = ${ws} and p.status in ('sent', 'viewed') and p.deleted_at is null and not p.is_example
            and p.expires_at > ${at}::timestamptz
            and ${day('p.expires_at')} <= ${ago(-AUTOMATIONS.proposal_last_reminder.days!)}
        union all
        select 'lead.idle', 'lead', l.id, 'lead.idle:' || l.id || ':' || l.last_at::text
          from (
            select l.id, greatest(l.created_at, max(a.created_at)) as last_at
              from leads l
              join pipeline_stages s on s.id = l.stage_id and s.kind = 'open'
              left join activities a on a.workspace_id = l.workspace_id
                and a.subject_type = 'lead' and a.subject_id = l.id
              where l.workspace_id = ${ws} and l.deleted_at is null and l.next_follow_up_at is null and not l.is_example
              group by l.id
          ) l
          where ${day('l.last_at')} <= ${ago(AUTOMATIONS.lead_follow_up.days!)}
        union all
        select t.kind, 'gate', g.id, t.kind || ':' || g.id || ':' || g.requested_at::text
          from gates g
          join phases ph on ph.id = g.phase_id
          join projects p on p.id = ph.project_id and p.deleted_at is null and p.status = 'active'
          join (values
            ('gate.waiting', ${ago(AUTOMATIONS.signoff_reminder.days!)}),
            ('gate.overdue', ${ago(AUTOMATIONS.signoff_overdue.days!)})
          ) t (kind, since) on ${day('g.requested_at')} <= t.since
          where g.workspace_id = ${ws} and g.status = 'waiting' and g.approver_type = 'client' and not g.is_example
      ) d
      on conflict (workspace_id, dedupe_key) do nothing
      returning id`);
    return rows.length;
  });
}

/** When the morning job adds the timed events, on each workspace's own clock. */
const MORNING_HOUR = 8;

/**
 * emitTimedEvents for one workspace, when it's its morning (08:00 to 08:59 there): the job runs
 * every half hour, so a run that is missed is made up for, and a key is only written once.
 */
export async function emitMorningEvents(db: Db, workspaceId: string, now = new Date()) {
  const { timeZone } = await withService(db, workspaceId, workspaceSettings);
  const hour = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hourCycle: 'h23' });
  return Number(hour.format(now)) === MORNING_HOUR ? emitTimedEvents(db, workspaceId, now) : 0;
}

/** Workspaces with events to run now, for the job to work through one at a time. */
export async function workspacesWithEvents(db: Db, now = new Date()): Promise<string[]> {
  const rows = await db.transaction(async (tx) => {
    await tx.execute(sql`set local role service_role`);
    return tx.execute<{ workspace_id: string }>(
      sql`select * from workspaces_with_events(${now.toISOString()}::timestamptz)`,
    );
  });
  return rows.map((r) => r.workspace_id);
}
