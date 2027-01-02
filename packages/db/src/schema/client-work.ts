import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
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
import type { Answers, QuestionnaireContent } from '@agency-os/core';
import { v7 as uuidv7 } from 'uuid';
import { authUsers, workspaces } from './accounts';
import { clientContacts, clients } from './clients';
import { projects } from './projects';

const id = () =>
  uuid('id')
    .primaryKey()
    .$defaultFn(() => uuidv7());
const workspaceId = () =>
  uuid('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' });
const projectId = () =>
  uuid('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' });
const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
};

/** Questionnaire templates: the workspace's own, and its changed copies of the built-in ones. */
export const forms = pgTable(
  'forms',
  {
    id: id(),
    workspaceId: workspaceId(),
    /** The built-in questionnaire this is the workspace's copy of (packages/core); null: their own. */
    key: text('key'),
    name: text('name').notNull(),
    about: text('about'),
    content: jsonb('content').$type<QuestionnaireContent>().notNull(),
    /** Goes up by one each time it's saved. */
    version: integer('version').notNull().default(1),
    isExample: boolean('is_example').notNull().default(false),
    createdBy: uuid('created_by').references(() => authUsers.id, { onDelete: 'set null' }),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('forms_key_idx')
      .on(t.workspaceId, t.key)
      .where(sql`${t.key} is not null and ${t.deletedAt} is null`),
  ],
);

export const formRequestStatusEnum = pgEnum('form_request_status', [
  'sent',
  'in_progress',
  'submitted',
  'cancelled',
]);

/** A questionnaire sent on a project, with its own copy of the questions as they were then. */
export const formRequests = pgTable(
  'form_requests',
  {
    id: id(),
    workspaceId: workspaceId(),
    projectId: projectId(),
    formId: uuid('form_id').references(() => forms.id, { onDelete: 'set null' }),
    /** Who it was sent to; anyone with the client's portal can help answer. */
    contactId: uuid('contact_id').references(() => clientContacts.id, { onDelete: 'set null' }),
    title: text('title').notNull(),
    content: jsonb('content').$type<QuestionnaireContent>().notNull(),
    dueOn: date('due_on'),
    status: formRequestStatusEnum('status').notNull().default('sent'),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull().defaultNow(),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    /** When the client was reminded that it's late (once). */
    remindedAt: timestamp('reminded_at', { withTimezone: true }),
    isExample: boolean('is_example').notNull().default(false),
    createdBy: uuid('created_by').references(() => authUsers.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [
    index('form_requests_project_idx').on(t.projectId, t.createdAt),
    index('form_requests_due_idx').on(t.workspaceId, t.status, t.dueOn),
  ],
);

/** The client's answers: a draft only they see, and what they sent. */
export const formResponses = pgTable(
  'form_responses',
  {
    id: id(),
    workspaceId: workspaceId(),
    requestId: uuid('request_id')
      .notNull()
      .references(() => formRequests.id, { onDelete: 'cascade' }),
    /** Saved as the client types; not readable by the team. */
    draft: jsonb('draft')
      .$type<Answers>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    draftSavedAt: timestamp('draft_saved_at', { withTimezone: true }),
    /** As last sent to the team. */
    answers: jsonb('answers').$type<Answers>(),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    submittedBy: uuid('submitted_by').references(() => clientContacts.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [uniqueIndex('form_responses_request_idx').on(t.requestId)],
);

export const clientTodoKindEnum = pgEnum('client_todo_kind', ['upload', 'answer', 'approve', 'do']);

/** What a project is waiting for from its client: the to-do list in their portal. */
export const clientTodos = pgTable(
  'client_todos',
  {
    id: id(),
    workspaceId: workspaceId(),
    projectId: projectId(),
    kind: clientTodoKindEnum('kind').notNull(),
    title: text('title').notNull(),
    detail: text('detail'),
    dueOn: date('due_on'),
    /** For "answer": the questionnaire it's about. Done when that's sent back. */
    formRequestId: uuid('form_request_id').references(() => formRequests.id, {
      onDelete: 'cascade',
    }),
    doneAt: timestamp('done_at', { withTimezone: true }),
    /** One of these says who finished it: the client's contact, or a member for them. */
    doneByContact: uuid('done_by_contact').references(() => clientContacts.id, {
      onDelete: 'set null',
    }),
    doneBy: uuid('done_by').references(() => authUsers.id, { onDelete: 'set null' }),
    isExample: boolean('is_example').notNull().default(false),
    createdBy: uuid('created_by').references(() => authUsers.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [
    index('client_todos_project_idx').on(t.projectId, t.doneAt),
    uniqueIndex('client_todos_request_idx').on(t.formRequestId),
  ],
);

export const fileSubjectEnum = pgEnum('file_subject', ['client', 'project', 'task', 'invoice']);
export const fileVisibilityEnum = pgEnum('file_visibility', ['internal', 'client']);
export const fileStatusEnum = pgEnum('file_status', ['uploading', 'ready']);

/** A file kept in Storage, on a client, project, task or invoice. */
export const files = pgTable(
  'files',
  {
    id: id(),
    workspaceId: workspaceId(),
    subjectType: fileSubjectEnum('subject_type').notNull(),
    subjectId: uuid('subject_id').notNull(),
    /** Worked out from the subject by the database; access is checked against these. */
    clientId: uuid('client_id')
      .notNull()
      .references(() => clients.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id').references(() => projects.id, { onDelete: 'cascade' }),
    /** The client to-do it was sent for. */
    todoId: uuid('todo_id').references(() => clientTodos.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    mime: text('mime').notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    /** Starts with the workspace id; set by the database. */
    storagePath: text('storage_path').notNull(),
    visibility: fileVisibilityEnum('visibility').notNull().default('internal'),
    status: fileStatusEnum('status').notNull().default('uploading'),
    uploadedBy: uuid('uploaded_by').references(() => authUsers.id, { onDelete: 'set null' }),
    uploadedByContact: uuid('uploaded_by_contact').references(() => clientContacts.id, {
      onDelete: 'set null',
    }),
    isExample: boolean('is_example').notNull().default(false),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('files_storage_path_idx').on(t.storagePath),
    index('files_subject_idx').on(t.workspaceId, t.subjectType, t.subjectId),
    index('files_project_idx').on(t.projectId),
    index('files_client_idx').on(t.clientId),
  ],
);
