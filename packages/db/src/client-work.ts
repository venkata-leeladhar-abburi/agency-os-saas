// Questionnaires and client to-dos (M21). The database decides who may send, answer and finish
// them; rules about the questions themselves are in packages/core/src/questionnaires.ts.
import {
  answerProblems,
  builtInQuestionnaire,
  BUILT_IN_QUESTIONNAIRES,
  checkQuestionnaire,
  cleanAnswers,
  questionnaireForService,
  QUESTIONNAIRE_REMINDER_DAYS,
  readQuestionnaire,
  type Answers,
  type Question,
  type QuestionnaireContent,
  type QuestionnaireStatus,
  type TodoKind,
} from '@agency-os/core';
import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import { AccountError, call } from './accounts';
import type { Tx } from './client';
import { isUuid } from './exists';
import type { NotificationEvent } from './projects';
import {
  clientContacts,
  clients,
  clientTodos,
  formRequests,
  formResponses,
  forms,
  profiles,
  projects,
} from './schema';

// ---- Templates ----

export type FormRow = {
  /** The template's id, or the built-in one's key while the workspace hasn't changed it. */
  id: string;
  key: string | null;
  name: string;
  about: string | null;
  content: QuestionnaireContent;
  version: number;
  /** The workspace has its own copy; false: still the built-in one. */
  saved: boolean;
  isExample: boolean;
  updatedAt: Date | null;
};

const formRow = (f: typeof forms.$inferSelect): FormRow => ({
  id: f.id,
  key: f.key,
  name: f.name,
  about: f.about,
  content: readQuestionnaire(f.content),
  version: f.version,
  saved: true,
  isExample: f.isExample,
  updatedAt: f.updatedAt,
});
const builtInRow = (b: (typeof BUILT_IN_QUESTIONNAIRES)[number]): FormRow => ({
  id: b.key,
  key: b.key,
  name: b.name,
  about: b.about,
  content: b.content,
  version: 1,
  saved: false,
  isExample: false,
  updatedAt: null,
});

/** The built-in questionnaires (the workspace's copy where it has one), then its own by name. */
export async function listForms(tx: Tx, workspaceId: string): Promise<FormRow[]> {
  const rows = await tx
    .select()
    .from(forms)
    .where(and(eq(forms.workspaceId, workspaceId), isNull(forms.deletedAt)))
    .orderBy(asc(forms.name));
  return [
    ...BUILT_IN_QUESTIONNAIRES.map((b) => {
      const own = rows.find((r) => r.key === b.key);
      return own ? formRow(own) : builtInRow(b);
    }),
    ...rows.filter((r) => !r.key || !builtInQuestionnaire(r.key)).map(formRow),
  ];
}

/** One template by its id, or a built-in one by its key. */
export async function getForm(tx: Tx, workspaceId: string, id: string): Promise<FormRow | null> {
  return (await listForms(tx, workspaceId)).find((f) => f.id === id || f.key === id) ?? null;
}

export type FormInput = { name: string; about?: string | null; content: QuestionnaireContent };

/**
 * Saves a template: a new one (no id), one of the workspace's own, or the first change to a
 * built-in one, which makes the workspace's copy. Questionnaires already sent keep their questions.
 */
export async function saveForm(
  tx: Tx,
  workspaceId: string,
  userId: string,
  input: FormInput,
  id?: string,
  isExample = false,
): Promise<string> {
  const content = readQuestionnaire(input.content);
  const name = input.name.trim().replace(/\s+/g, ' ');
  if (checkQuestionnaire(name, content)) throw new AccountError('form_invalid');
  const values = { name, about: input.about?.trim() || null, content };
  const existing = id ? await getForm(tx, workspaceId, id) : null;
  if (id && !existing) throw new AccountError('form_not_found');
  if (existing?.saved) {
    const done = await call(() =>
      tx.update(forms).set(values).where(eq(forms.id, existing.id)).returning({ id: forms.id }),
    );
    if (!done.length) throw new AccountError('no_access');
    return existing.id;
  }
  const newId = uuidv7();
  await call(() =>
    tx.insert(forms).values({
      id: newId,
      workspaceId,
      key: existing?.key ?? null,
      ...values,
      isExample,
      createdBy: userId,
    }),
  );
  return newId;
}

/** Deletes a template; a built-in one goes back to how it came. Sent questionnaires stay. */
export async function deleteForm(tx: Tx, workspaceId: string, id: string) {
  if (!isUuid(id)) throw new AccountError('form_not_found');
  const done = await call(() =>
    tx
      .update(forms)
      .set({ deletedAt: new Date() })
      .where(and(eq(forms.id, id), eq(forms.workspaceId, workspaceId), isNull(forms.deletedAt)))
      .returning({ id: forms.id }),
  );
  if (!done.length) throw new AccountError('form_not_found');
}

// ---- Sending, and what the team sees ----

export type SendInput = {
  projectId: string;
  /** A template's id or a built-in one's key; its questions are copied as they are now. */
  formId: string;
  contactId?: string | null;
  dueOn?: string | null;
  /** The other things to ask for with it; all of the template's when left out. */
  askIds?: string[];
  isExample?: boolean;
};

/** Sends a questionnaire on a project, as a member who may change it or as a job. */
export async function sendQuestionnaire(
  tx: Tx,
  workspaceId: string,
  input: SendInput,
): Promise<string> {
  const form = await getForm(tx, workspaceId, input.formId);
  if (!form) throw new AccountError('form_not_found');
  const content: QuestionnaireContent = {
    ...form.content,
    asks: input.askIds
      ? form.content.asks.filter((a) => input.askIds!.includes(a.id))
      : form.content.asks,
  };
  const [row] = await call(() =>
    tx.execute<{ id: string }>(
      sql`select send_questionnaire(${input.projectId}::uuid, ${form.saved ? form.id : null}::uuid,
        ${input.contactId ?? null}::uuid, ${form.name}, ${JSON.stringify(content)}::jsonb,
        ${input.dueOn ?? null}::date, ${input.isExample ?? false}) as id`,
    ),
  );
  return row!.id;
}

/**
 * The template for a service ("Website", "Brand identity"), for starting a project: the
 * workspace's copy when it has one. Null when no built-in questionnaire fits the service.
 */
export async function formForService(
  tx: Tx,
  workspaceId: string,
  service: string,
): Promise<FormRow | null> {
  const key = questionnaireForService(service);
  return key ? getForm(tx, workspaceId, key) : null;
}

export type QuestionnaireRow = {
  id: string;
  projectId: string;
  title: string;
  status: QuestionnaireStatus;
  dueOn: string | null;
  sentAt: Date;
  submittedAt: Date | null;
  remindedAt: Date | null;
  contactName: string | null;
  questions: Question[];
  /** What the client sent, or last sent when it's open again; null before that. */
  answers: Answers | null;
  answeredBy: string | null;
  isExample: boolean;
};

const requestColumns = {
  id: formRequests.id,
  projectId: formRequests.projectId,
  title: formRequests.title,
  status: formRequests.status,
  dueOn: formRequests.dueOn,
  sentAt: formRequests.sentAt,
  submittedAt: formRequests.submittedAt,
  remindedAt: formRequests.remindedAt,
  content: formRequests.content,
  contactId: formRequests.contactId,
  answers: formResponses.answers,
  submittedBy: formResponses.submittedBy,
  isExample: formRequests.isExample,
};

/** A project's questionnaires, newest first, without cancelled ones. */
export async function projectQuestionnaires(
  tx: Tx,
  projectId: string,
): Promise<QuestionnaireRow[]> {
  const rows = await tx
    .select(requestColumns)
    .from(formRequests)
    .leftJoin(formResponses, eq(formResponses.requestId, formRequests.id))
    .where(and(eq(formRequests.projectId, projectId), sql`${formRequests.status} <> 'cancelled'`))
    .orderBy(desc(formRequests.createdAt));
  const ids = [...new Set(rows.flatMap((r) => [r.contactId, r.submittedBy]))].filter(
    (x): x is string => x !== null,
  );
  const names = new Map(
    (ids.length
      ? await tx
          .select({ id: clientContacts.id, name: clientContacts.name })
          .from(clientContacts)
          .where(inArray(clientContacts.id, ids))
      : []
    ).map((c) => [c.id, c.name]),
  );
  return rows.map(({ content, contactId, submittedBy, ...r }) => ({
    ...r,
    questions: readQuestionnaire(content).questions,
    contactName: contactId ? (names.get(contactId) ?? null) : null,
    answeredBy: submittedBy ? (names.get(submittedBy) ?? null) : null,
  }));
}

export async function questionnaireById(tx: Tx, id: string): Promise<QuestionnaireRow | null> {
  if (!isUuid(id)) return null;
  const [r] = await tx
    .select({ projectId: formRequests.projectId })
    .from(formRequests)
    .where(eq(formRequests.id, id));
  if (!r) return null;
  return (await projectQuestionnaires(tx, r.projectId)).find((q) => q.id === id) ?? null;
}

/** Opens it again for the client, cancels it, or moves its date. */
export async function changeQuestionnaire(
  tx: Tx,
  id: string,
  change: 'reopen' | 'cancel' | { dueOn: string | null },
) {
  if (!isUuid(id)) throw new AccountError('questionnaire_not_found');
  const [what, due] = typeof change === 'string' ? [change, null] : ['due', change.dueOn];
  await call(() =>
    tx.execute(sql`select change_questionnaire(${id}::uuid, ${what}, ${due}::date)`),
  );
}

export type ClientTodoRow = {
  id: string;
  projectId: string;
  kind: TodoKind;
  title: string;
  detail: string | null;
  dueOn: string | null;
  formRequestId: string | null;
  doneAt: Date | null;
  /** The contact or member who finished it. */
  doneBy: string | null;
  doneByClient: boolean;
  createdAt: Date;
  isExample: boolean;
};

/** What a project is waiting for from its client, and what they've finished. */
export async function projectTodos(tx: Tx, projectId: string): Promise<ClientTodoRow[]> {
  const rows = await tx
    .select({ todo: clientTodos, contact: clientContacts.name, member: profiles.fullName })
    .from(clientTodos)
    .leftJoin(clientContacts, eq(clientContacts.id, clientTodos.doneByContact))
    .leftJoin(profiles, eq(profiles.id, clientTodos.doneBy))
    .where(eq(clientTodos.projectId, projectId))
    .orderBy(asc(clientTodos.createdAt), asc(clientTodos.id));
  return rows.map(({ todo: t, contact, member }) => ({
    id: t.id,
    projectId: t.projectId,
    kind: t.kind,
    title: t.title,
    detail: t.detail,
    dueOn: t.dueOn,
    formRequestId: t.formRequestId,
    doneAt: t.doneAt,
    doneBy: contact ?? member,
    doneByClient: t.doneAt !== null && t.doneBy === null,
    createdAt: t.createdAt,
    isExample: t.isExample,
  }));
}

export type TodoInput = {
  kind: Exclude<TodoKind, 'answer'>;
  title: string;
  detail?: string | null;
  dueOn?: string | null;
};

export async function addClientTodo(
  tx: Tx,
  workspaceId: string,
  projectId: string,
  userId: string,
  input: TodoInput,
  isExample = false,
): Promise<string> {
  const title = input.title.trim();
  if (!title) throw new AccountError('todo_title_required');
  const id = uuidv7();
  await call(() =>
    tx.insert(clientTodos).values({
      id,
      workspaceId,
      projectId,
      kind: input.kind,
      title,
      detail: input.detail?.trim() || null,
      dueOn: input.dueOn ?? null,
      isExample,
      createdBy: userId,
    }),
  );
  return id;
}

export async function updateClientTodo(
  tx: Tx,
  id: string,
  input: Pick<TodoInput, 'title' | 'detail' | 'dueOn'>,
) {
  const title = input.title.trim();
  if (!title) throw new AccountError('todo_title_required');
  const done = await call(() =>
    tx
      .update(clientTodos)
      .set({ title, detail: input.detail?.trim() || null, dueOn: input.dueOn ?? null })
      .where(eq(clientTodos.id, id))
      .returning({ id: clientTodos.id }),
  );
  if (!done.length) throw new AccountError('todo_not_found');
}

/** Deletes one that isn't finished; finished ones stay on record. */
export async function deleteClientTodo(tx: Tx, id: string) {
  const done = await call(() =>
    tx.delete(clientTodos).where(eq(clientTodos.id, id)).returning({ id: clientTodos.id }),
  );
  if (!done.length) throw new AccountError('todo_not_found');
}

/** Ticks a to-do, as the client's contact or a member for them. False when it already was. */
export async function setTodoDone(tx: Tx, id: string, done: boolean): Promise<boolean> {
  if (!isUuid(id)) throw new AccountError('todo_not_found');
  const [row] = await call(() =>
    tx.execute<{ changed: boolean }>(
      sql`select set_client_todo_done(${id}::uuid, ${done}) as changed`,
    ),
  );
  return row!.changed;
}

// ---- The client's side ----

export type PortalTodo = {
  id: string;
  projectId: string;
  project: string;
  kind: TodoKind;
  title: string;
  detail: string | null;
  dueOn: string | null;
  requestId: string | null;
  doneAt: string | null;
  createdAt: string;
  /** For a questionnaire: how far it is. */
  answered: QuestionnaireStatus | null;
  files: number;
};

export async function portalTodos(tx: Tx, clientId: string): Promise<PortalTodo[]> {
  const [row] = await tx.execute<{ list: PortalTodo[] }>(
    sql`select portal_client_todos(${clientId}::uuid) as list`,
  );
  return row!.list;
}

export type PortalQuestionnaire = {
  id: string;
  projectId: string;
  project: string;
  title: string;
  questions: Question[];
  dueOn: string | null;
  status: QuestionnaireStatus;
  submittedAt: string | null;
  answers: Answers;
  savedAt: string | null;
};

export async function portalQuestionnaire(tx: Tx, id: string): Promise<PortalQuestionnaire | null> {
  if (!isUuid(id)) return null;
  const [row] = await tx.execute<{ q: PortalQuestionnaire | null }>(
    sql`select portal_questionnaire(${id}::uuid) as q`,
  );
  return row!.q;
}

/** Saves the client's draft as they type; returns when it was saved. */
export async function saveDraft(tx: Tx, id: string, answers: unknown): Promise<Date> {
  const q = await portalQuestionnaire(tx, id);
  if (!q) throw new AccountError('questionnaire_not_found');
  const clean = JSON.stringify(cleanAnswers(q.questions, answers));
  const [row] = await call(() =>
    tx.execute<{ at: string | Date }>(
      sql`select save_questionnaire_draft(${id}::uuid, ${clean}::jsonb) as at`,
    ),
  );
  return new Date(row!.at);
}

/** Sends the answers to the team, once every required one is there. */
export async function submitAnswers(
  tx: Tx,
  id: string,
  answers: unknown,
): Promise<{ problems: Record<string, string> }> {
  const q = await portalQuestionnaire(tx, id);
  if (!q) throw new AccountError('questionnaire_not_found');
  const clean = cleanAnswers(q.questions, answers);
  const problems = answerProblems(q.questions, clean);
  if (Object.keys(problems).length) return { problems };
  await call(() =>
    tx.execute(sql`select submit_questionnaire(${id}::uuid, ${JSON.stringify(clean)}::jsonb)`),
  );
  return { problems: {} };
}

// ---- Who hears about it, and reminders (for the app now, and automations 11 and 12) ----

/** The portal emails of a client's contacts: the named one when they can sign in, else all. */
async function portalEmails(tx: Tx, clientId: string, contactId: string | null) {
  const rows = await tx
    .select({ id: clientContacts.id, email: clientContacts.email })
    .from(clientContacts)
    .where(
      and(
        eq(clientContacts.clientId, clientId),
        isNotNull(clientContacts.portalInvitedAt),
        isNull(clientContacts.portalRevokedAt),
      ),
    );
  const named = rows.filter((r) => r.id === contactId);
  return [...new Set((named.length ? named : rows).flatMap((r) => (r.email ? [r.email] : [])))];
}

async function requestFacts(tx: Tx, requestId: string) {
  const [r] = await tx
    .select({
      request: formRequests,
      project: projects.name,
      leadId: projects.leadMemberId,
      clientId: projects.clientId,
      client: clients.name,
    })
    .from(formRequests)
    .innerJoin(projects, eq(projects.id, formRequests.projectId))
    .innerJoin(clients, eq(clients.id, projects.clientId))
    .where(eq(formRequests.id, requestId));
  if (!r) throw new AccountError('questionnaire_not_found');
  return {
    ...r,
    payload: {
      requestId,
      questionnaire: r.request.title,
      projectId: r.request.projectId,
      project: r.project,
      client: r.client,
      dueOn: r.request.dueOn,
    },
  };
}

/** Tells the client a questionnaire is waiting. Run as the service role. */
export async function questionnaireSentEvent(
  tx: Tx,
  requestId: string,
): Promise<NotificationEvent> {
  const r = await requestFacts(tx, requestId);
  return {
    kind: 'questionnaire.sent',
    key: requestId,
    workspaceId: r.request.workspaceId,
    userIds: [],
    contactEmails: await portalEmails(tx, r.clientId, r.request.contactId),
    payload: r.payload,
  };
}

/** Tells the project lead the answers are in. Run as the service role. */
export async function questionnaireSubmittedEvent(
  tx: Tx,
  requestId: string,
): Promise<NotificationEvent> {
  const r = await requestFacts(tx, requestId);
  return {
    kind: 'questionnaire.submitted',
    key: `${requestId}:${r.request.submittedAt?.toISOString() ?? ''}`,
    workspaceId: r.request.workspaceId,
    userIds: r.leadId ? [r.leadId] : [],
    contactEmails: [],
    payload: r.payload,
  };
}

/** Tells the project lead the client finished a to-do. Run as the service role. */
export async function todoDoneEvent(tx: Tx, todoId: string): Promise<NotificationEvent> {
  const [t] = await tx
    .select({
      todo: clientTodos,
      project: projects.name,
      leadId: projects.leadMemberId,
      client: clients.name,
    })
    .from(clientTodos)
    .innerJoin(projects, eq(projects.id, clientTodos.projectId))
    .innerJoin(clients, eq(clients.id, projects.clientId))
    .where(eq(clientTodos.id, todoId));
  if (!t) throw new AccountError('todo_not_found');
  return {
    kind: 'client_todo.done',
    key: `${todoId}:${t.todo.doneAt?.toISOString() ?? ''}`,
    workspaceId: t.todo.workspaceId,
    userIds: t.leadId ? [t.leadId] : [],
    contactEmails: [],
    payload: {
      todoId,
      todo: t.todo.title,
      approved: t.todo.kind === 'approve',
      projectId: t.todo.projectId,
      project: t.project,
      client: t.client,
    },
  };
}

/**
 * The questionnaires a reminder is due for on this date: still open, at least 2 days past their
 * own, and not reminded since. Run as the service role for one workspace.
 */
export async function questionnairesToRemind(
  tx: Tx,
  workspaceId: string,
  today: string,
): Promise<string[]> {
  const rows = await tx
    .select({ id: formRequests.id })
    .from(formRequests)
    .innerJoin(projects, eq(projects.id, formRequests.projectId))
    .where(
      and(
        eq(formRequests.workspaceId, workspaceId),
        inArray(formRequests.status, ['sent', 'in_progress']),
        isNull(formRequests.remindedAt),
        eq(formRequests.isExample, false),
        isNull(projects.deletedAt),
        sql`${projects.status} <> 'cancelled'`,
        sql`${formRequests.dueOn} <= ${today}::date - ${QUESTIONNAIRE_REMINDER_DAYS}::int`,
      ),
    )
    .orderBy(asc(formRequests.dueOn));
  return rows.map((r) => r.id);
}

/**
 * The reminder for a late questionnaire, marked as sent so it goes once: deliver the event with
 * deliverEvent(). Null when it was answered or reminded in the meantime. Service role only.
 */
export async function remindAboutQuestionnaire(
  tx: Tx,
  requestId: string,
): Promise<NotificationEvent | null> {
  const marked = await tx
    .update(formRequests)
    .set({ remindedAt: new Date() })
    .where(
      and(
        eq(formRequests.id, requestId),
        inArray(formRequests.status, ['sent', 'in_progress']),
        isNull(formRequests.remindedAt),
      ),
    )
    .returning({ id: formRequests.id });
  if (!marked.length) return null;
  const r = await requestFacts(tx, requestId);
  return {
    kind: 'client_work.reminder',
    key: `${requestId}:${r.request.dueOn ?? ''}`,
    workspaceId: r.request.workspaceId,
    userIds: [],
    contactEmails: await portalEmails(tx, r.clientId, r.request.contactId),
    payload: r.payload,
  };
}
