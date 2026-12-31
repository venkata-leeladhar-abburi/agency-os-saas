import type { RetainerPause, StoredRetainerLine } from '@agency-os/core';
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { v7 as uuidv7 } from 'uuid';
import { authUsers, workspaces } from './accounts';
import { clients } from './clients';
import { invoices } from './money';
import { projects } from './projects';

const id = () =>
  uuid('id')
    .primaryKey()
    .$defaultFn(() => uuidv7());
const workspaceId = () =>
  uuid('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' });
const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
};

export const retainerEveryEnum = pgEnum('retainer_every', ['month', 'quarter', 'year']);
/** Billed on a period's first day, or on the day after its last. */
export const retainerTimingEnum = pgEnum('retainer_timing', ['advance', 'after']);
/** The days before the first billing day: a month's price, a share by days, or free. */
export const retainerFirstEnum = pgEnum('retainer_first', ['full', 'days', 'free']);

/**
 * Work billed every month, quarter or year (M19). Whether it is active, paused or ended is worked
 * out from its dates (core's retainerStatus), never stored. Dates are calendar dates in the
 * workspace's time zone.
 */
export const retainers = pgTable(
  'retainers',
  {
    id: id(),
    workspaceId: workspaceId(),
    clientId: uuid('client_id')
      .notNull()
      .references(() => clients.id, { onDelete: 'restrict' }),
    projectId: uuid('project_id').references(() => projects.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    currency: char('currency', { length: 3 }).notNull(),
    /** 1 to 31; in a shorter month, its last day. */
    billingDay: integer('billing_day').notNull(),
    every: retainerEveryEnum('every').notNull().default('month'),
    timing: retainerTimingEnum('timing').notNull().default('advance'),
    firstPart: retainerFirstEnum('first_part').notNull().default('days'),
    startsOn: date('starts_on').notNull(),
    /** The last day it covers. */
    endsOn: date('ends_on'),
    /** The day the pause that is on now began. */
    pausedOn: date('paused_on'),
    /** Pauses that are over. */
    pauses: jsonb('pauses')
      .$type<RetainerPause[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    isExample: boolean('is_example').notNull().default(false),
    createdBy: uuid('created_by').references(() => authUsers.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [
    index('retainers_workspace_idx').on(t.workspaceId),
    index('retainers_client_idx').on(t.clientId),
    index('retainers_project_idx').on(t.projectId),
  ],
);

/** What a full period costs from a date on. The first one starts with the retainer. */
export const retainerPrices = pgTable(
  'retainer_prices',
  {
    id: id(),
    workspaceId: workspaceId(),
    retainerId: uuid('retainer_id')
      .notNull()
      .references(() => retainers.id, { onDelete: 'cascade' }),
    fromOn: date('from_on').notNull(),
    lines: jsonb('lines').$type<StoredRetainerLine[]>().notNull(),
    /** Before GST. */
    amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
    /** Whether the client is told, and sees it in their portal before it starts. */
    tellClient: boolean('tell_client').notNull().default(false),
    createdBy: uuid('created_by').references(() => authUsers.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('retainer_prices_from_key').on(t.retainerId, t.fromOn),
    index('retainer_prices_workspace_idx').on(t.workspaceId),
  ],
);

/** A period that was billed, one row and so one live invoice each. */
export const retainerPeriods = pgTable(
  'retainer_periods',
  {
    id: id(),
    workspaceId: workspaceId(),
    retainerId: uuid('retainer_id')
      .notNull()
      .references(() => retainers.id, { onDelete: 'cascade' }),
    startsOn: date('starts_on').notNull(),
    endsOn: date('ends_on').notNull(),
    /** The last invoice made for it. A cancelled one leaves the period free to bill again. */
    invoiceId: uuid('invoice_id').references(() => invoices.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('retainer_periods_start_key').on(t.retainerId, t.startsOn),
    uniqueIndex('retainer_periods_invoice_key')
      .on(t.invoiceId)
      .where(sql`${t.invoiceId} is not null`),
    index('retainer_periods_workspace_idx').on(t.workspaceId),
  ],
);
