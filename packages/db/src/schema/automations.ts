import type { AutomationKey, PreparedStep } from '@agency-os/core';
import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { v7 as uuidv7 } from 'uuid';
import { authUsers, workspaces } from './accounts';
import { projects } from './projects';

const id = () =>
  uuid('id')
    .primaryKey()
    .$defaultFn(() => uuidv7());
const workspaceId = () =>
  uuid('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' });

export const automationModeEnum = pgEnum('automation_mode', ['do', 'ask', 'off']);
export const automationRunStatusEnum = pgEnum('automation_run_status', [
  'done',
  'waiting',
  'dismissed',
  'failed',
]);

/**
 * What happened, written in the same transaction as the change itself (by triggers, or
 * emitEvent), so an event exists exactly when the change did. The runner works through them.
 */
export const events = pgTable(
  'events',
  {
    // Triggers insert these too, so the database makes the id.
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: workspaceId(),
    /** One of core's EVENT_KINDS. */
    kind: text('kind').notNull(),
    subjectType: text('subject_type').notNull(),
    subjectId: uuid('subject_id').notNull(),
    payload: jsonb('payload')
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    /** For the timed ones: the same key is written once, however often the job runs. */
    dedupeKey: text('dedupe_key'),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp('processed_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('events_dedupe_key').on(t.workspaceId, t.dedupeKey),
    index('events_waiting_idx')
      .on(t.workspaceId, t.nextAttemptAt)
      .where(sql`${t.processedAt} is null`),
  ],
);

/** A workspace's change from an automation's default; no row means the default. */
export const automationSettings = pgTable(
  'automation_settings',
  {
    workspaceId: workspaceId(),
    automation: text('automation').$type<AutomationKey>().notNull(),
    mode: automationModeEnum('mode').notNull(),
    /** `keepAskingSince`: they declined the offer to stop asking, at this time. */
    options: jsonb('options')
      .$type<{ keepAskingSince?: string }>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    changedBy: uuid('changed_by').references(() => authUsers.id, { onDelete: 'set null' }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.automation] })],
);

export type AutomationResult = {
  /** What was done, after the name: "created the project …". */
  text?: string;
  /** What it made, inside the workspace. */
  href?: string;
  /** Why it closed without being done, or why it failed. */
  reason?: string;
};

/** What each automation did about an event, or has ready: one row per automation and event. */
export const automationRuns = pgTable(
  'automation_runs',
  {
    id: id(),
    workspaceId: workspaceId(),
    automation: text('automation').$type<AutomationKey>().notNull(),
    eventId: uuid('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    status: automationRunStatusEnum('status').notNull(),
    subjectType: text('subject_type').notNull(),
    subjectId: uuid('subject_id').notNull(),
    /** With `needs`, who sees it: whoever could do it by hand, on this project for "own" scopes. */
    projectId: uuid('project_id').references(() => projects.id, { onDelete: 'cascade' }),
    needs: text('needs').notNull(),
    /** The step as prepared; Ready for you shows it. */
    prepared: jsonb('prepared').$type<PreparedStep>().notNull(),
    result: jsonb('result')
      .$type<AutomationResult>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    /** Approved with changes. */
    edited: boolean('edited').notNull().default(false),
    /** Who approved or dismissed it; null when it was done, or closed, by itself. */
    decidedBy: uuid('decided_by').references(() => authUsers.id, { onDelete: 'set null' }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // One trigger causes one result, even if the job runs again.
    uniqueIndex('automation_runs_once').on(t.workspaceId, t.automation, t.eventId),
    index('automation_runs_status_idx').on(t.workspaceId, t.status, t.createdAt),
    index('automation_runs_subject_idx').on(t.workspaceId, t.automation, t.subjectId),
  ],
);
