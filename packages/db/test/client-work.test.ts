import { builtInQuestionnaire, type QuestionnaireContent } from '@agency-os/core';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvitation, createWorkspace, inviteMember } from '../src/accounts';
import { withService, withUser, type Session, type Tx } from '../src/client';
import {
  addClientTodo,
  changeQuestionnaire,
  deleteClientTodo,
  deleteForm,
  formForService,
  getForm,
  listForms,
  portalQuestionnaire,
  portalTodos,
  projectQuestionnaires,
  projectTodos,
  questionnaireById,
  questionnaireSentEvent,
  questionnairesToRemind,
  questionnaireSubmittedEvent,
  remindAboutQuestionnaire,
  saveDraft,
  saveForm,
  sendQuestionnaire,
  setTodoDone,
  submitAnswers,
  todoDoneEvent,
  updateClientTodo,
} from '../src/client-work';
import { claimPortalAccess, createClient, getClient, invitePortalContact } from '../src/clients';
import { createProject, deliverEvent } from '../src/projects';
import { clientTodos, formRequests, formResponses, forms } from '../src/schema';
import { createTestDb, type TestDb } from './db';

let t: TestDb;
const p: Record<string, Session> = {};
let ws: string;
let other: string;
let acme: string;
let kite: string;
let site: string;
let kiteSite: string;
let theirProject: string;
let contactId: string;
let kiteContactId: string;
let request: string;

const as = <T>(s: Session, fn: (tx: Tx) => Promise<T>) => withUser(t.db, s, fn);
const job = <T>(fn: (tx: Tx) => Promise<T>) => withService(t.db, ws, fn);
const code = (c: string) => ({ code: c });

const small: QuestionnaireContent = {
  v: 1,
  questions: [
    { id: 'name', kind: 'short', label: 'What is the name?', required: true },
    { id: 'more', kind: 'long', label: 'Anything else?', required: false },
  ],
  asks: [
    { id: 'logo', kind: 'upload', title: 'Send your logo', detail: 'The original file' },
    { id: 'domain', kind: 'do', title: 'Check your domain' },
  ],
};

beforeAll(async () => {
  t = await createTestDb();
  for (const name of [
    'owner',
    'admin',
    'lead',
    'member',
    'finance',
    'hr',
    'outsider',
    'contact',
    'kiteContact',
  ])
    p[name] = { userId: await t.createUser(`${name}@example.com`), email: `${name}@example.com` };
  ws = await as(p.owner!, (tx) => createWorkspace(tx, { name: 'One Stop Solutions' }));
  other = await as(p.outsider!, (tx) => createWorkspace(tx, { name: 'Northwind Studio' }));
  await t.admin`update workspaces set plan = 'enterprise' where id in (${ws}, ${other})`;
  for (const [name, role] of [
    ['admin', 'admin'],
    ['lead', 'project_lead'],
    ['member', 'member'],
    ['finance', 'finance'],
    ['hr', 'hr'],
  ] as const) {
    const { token } = await as(p.owner!, (tx) =>
      inviteMember(tx, {
        workspaceId: ws,
        email: p[name]!.email!,
        role,
        invitedBy: p.owner!.userId,
      }),
    );
    await as(p[name]!, (tx) => acceptInvitation(tx, token));
  }
  const client = async (name: string, email: string, login: Session) => {
    const id = await as(p.owner!, (tx) =>
      createClient(
        tx,
        ws,
        { name, stateCode: '36', contact: { name: `${name} contact`, email } },
        p.owner!.userId,
      ),
    );
    const contact = (await as(p.owner!, (tx) => getClient(tx, id)))!.contacts[0]!.id;
    await as(p.owner!, (tx) => invitePortalContact(tx, contact, p.owner!.userId));
    await as(login, (tx) => claimPortalAccess(tx));
    return { id, contact };
  };
  ({ id: acme, contact: contactId } = await client(
    'Example Acme',
    'contact@example.com',
    p.contact!,
  ));
  ({ id: kite, contact: kiteContactId } = await client(
    'Example Kite',
    'kitecontact@example.com',
    p.kiteContact!,
  ));
  const project = (name: string, clientId: string, lead: Session) =>
    as(p.owner!, (tx) =>
      createProject(tx, ws, { name, clientId, leadMemberId: lead.userId }, p.owner!.userId),
    );
  site = await project('Example website', acme, p.lead!);
  kiteSite = await project('Example Kite site', kite, p.owner!);
  const theirClient = await as(p.outsider!, (tx) =>
    createClient(tx, other, { name: 'Theirs', stateCode: '36' }, p.outsider!.userId),
  );
  theirProject = await as(p.outsider!, (tx) =>
    createProject(tx, other, { name: 'Theirs', clientId: theirClient }, p.outsider!.userId),
  );
}, 90_000);

afterAll(async () => {
  await t?.drop();
});

describe('questionnaire templates', () => {
  it('starts with the built-in ones, and keeps the workspace’s changes as its own copy', async () => {
    const before = await as(p.member!, (tx) => listForms(tx, ws));
    expect(before.map((f) => [f.key, f.saved])).toEqual([
      ['website', false],
      ['branding', false],
      ['app', false],
      ['marketing', false],
    ]);
    const id = await as(p.admin!, (tx) =>
      saveForm(tx, ws, p.admin!.userId, { name: ' Our  website form ', content: small }, 'website'),
    );
    const saved = (await as(p.owner!, (tx) => getForm(tx, ws, 'website')))!;
    expect(saved).toMatchObject({ id, name: 'Our website form', saved: true, version: 1 });
    await as(p.owner!, (tx) =>
      saveForm(tx, ws, p.owner!.userId, { name: 'Our website form', content: small }, id),
    );
    expect((await as(p.owner!, (tx) => getForm(tx, ws, id)))!.version).toBe(1);
    await as(p.owner!, (tx) =>
      saveForm(tx, ws, p.owner!.userId, { name: 'Website questions', content: small }, id),
    );
    expect((await as(p.owner!, (tx) => getForm(tx, ws, id)))!.version).toBe(2);
    // Another workspace still has the built-in one.
    expect((await as(p.outsider!, (tx) => getForm(tx, other, 'website')))!.saved).toBe(false);
    expect((await as(p.outsider!, (tx) => getForm(tx, other, id))) ?? null).toBeNull();
    expect((await as(p.lead!, (tx) => formForService(tx, ws, 'Landing page')))!.id).toBe(id);
    expect(await as(p.lead!, (tx) => formForService(tx, ws, 'Maintenance'))).toBeNull();
  });

  it('lets only those who may change every project write them', async () => {
    for (const who of ['lead', 'member', 'finance', 'hr', 'contact', 'outsider'])
      await expect(
        as(p[who]!, (tx) => saveForm(tx, ws, p[who]!.userId, { name: 'Mine', content: small })),
        who,
      ).rejects.toThrow();
    await expect(
      as(p.owner!, (tx) =>
        saveForm(tx, ws, p.owner!.userId, { name: 'Empty', content: { ...small, questions: [] } }),
      ),
    ).rejects.toMatchObject(code('form_invalid'));
    await expect(
      as(p.owner!, (tx) =>
        tx.execute(sql`insert into forms (id, workspace_id, name, content, created_by)
          values (gen_random_uuid(), ${ws}, 'X', '{"v":1,"questions":[],"asks":[]}', ${p.owner!.userId})`),
      ),
    ).rejects.toThrow();
    for (const who of ['hr', 'contact', 'outsider'])
      expect(await as(p[who]!, (tx) => tx.select().from(forms)), who).toHaveLength(0);
  });

  it('puts a changed built-in one back, and deletes an own one', async () => {
    const own = await as(p.owner!, (tx) =>
      saveForm(tx, ws, p.owner!.userId, { name: 'Ours', content: small }),
    );
    expect(await as(p.owner!, (tx) => listForms(tx, ws))).toHaveLength(5);
    await as(p.owner!, (tx) => deleteForm(tx, ws, own));
    await expect(as(p.owner!, (tx) => deleteForm(tx, ws, own))).rejects.toMatchObject(
      code('form_not_found'),
    );
    await expect(as(p.owner!, (tx) => deleteForm(tx, ws, 'branding'))).rejects.toMatchObject(
      code('form_not_found'),
    );
    const branding = builtInQuestionnaire('branding')!;
    const copy = await as(p.owner!, (tx) =>
      saveForm(tx, ws, p.owner!.userId, { name: 'B', content: branding.content }, 'branding'),
    );
    await as(p.owner!, (tx) => deleteForm(tx, ws, copy));
    expect((await as(p.owner!, (tx) => getForm(tx, ws, 'branding')))!.saved).toBe(false);
    // And it can be changed again.
    await as(p.owner!, (tx) =>
      saveForm(tx, ws, p.owner!.userId, { name: 'B', content: branding.content }, 'branding'),
    );
  });
});

describe('sending one', () => {
  it('copies the questions and lists everything it asks for', async () => {
    request = await as(p.lead!, (tx) =>
      sendQuestionnaire(tx, ws, {
        projectId: site,
        formId: 'website',
        contactId,
        dueOn: '2027-01-10',
        askIds: ['logo'],
      }),
    );
    const todos = await as(p.lead!, (tx) => projectTodos(tx, site));
    expect(todos.map((x) => [x.kind, x.title, x.dueOn])).toEqual([
      ['answer', 'Website questions', '2027-01-10'],
      ['upload', 'Send your logo', '2027-01-10'],
    ]);
    // Changing the template afterwards changes nothing that was sent.
    const form = (await as(p.owner!, (tx) => getForm(tx, ws, 'website')))!;
    await as(p.owner!, (tx) =>
      saveForm(
        tx,
        ws,
        p.owner!.userId,
        {
          name: 'Changed',
          content: {
            v: 1,
            questions: [{ id: 'new', kind: 'short', label: 'New?', required: true }],
            asks: [],
          },
        },
        form.id,
      ),
    );
    await as(p.owner!, (tx) => deleteForm(tx, ws, form.id));
    const sent = (await as(p.member!, (tx) => questionnaireById(tx, request))) ?? null;
    expect(sent).toBeNull(); // The member isn't on this project.
    const seen = (await as(p.owner!, (tx) => questionnaireById(tx, request)))!;
    expect(seen).toMatchObject({
      title: 'Website questions',
      status: 'sent',
      contactName: 'Example Acme contact',
      answers: null,
    });
    expect(seen.questions.map((q) => q.id)).toEqual(['name', 'more']);
  });

  it('is for whoever may change the project, in its own workspace', async () => {
    for (const who of ['member', 'finance', 'hr', 'contact', 'outsider'])
      await expect(
        as(p[who]!, (tx) => sendQuestionnaire(tx, ws, { projectId: site, formId: 'app' })),
        who,
      ).rejects.toMatchObject(code('project_not_found'));
    // A lead only on their own projects.
    await expect(
      as(p.lead!, (tx) => sendQuestionnaire(tx, ws, { projectId: kiteSite, formId: 'app' })),
    ).rejects.toMatchObject(code('project_not_found'));
    // Another client's contact, and another workspace's project.
    await expect(
      as(p.owner!, (tx) =>
        sendQuestionnaire(tx, ws, { projectId: site, formId: 'app', contactId: kiteContactId }),
      ),
    ).rejects.toMatchObject(code('project_mismatch'));
    await expect(
      as(p.owner!, (tx) => sendQuestionnaire(tx, ws, { projectId: theirProject, formId: 'app' })),
    ).rejects.toMatchObject(code('project_not_found'));
  });

  it('can’t be written any other way', async () => {
    for (const statement of [
      sql`update form_requests set status = 'submitted' where id = ${request}`,
      sql`update form_requests set title = 'X' where id = ${request}`,
      sql`delete from form_requests where id = ${request}`,
      sql`insert into form_requests (id, workspace_id, project_id, title, content)
        select gen_random_uuid(), workspace_id, project_id, title, content from form_requests`,
      sql`update form_responses set answers = '{"name":"X"}' where request_id = ${request}`,
      sql`select draft from form_responses`,
      sql`select finish_file(gen_random_uuid(), 1)`,
      sql`select log_client_work(${ws}, ${site}, 'x', 'x', ${site}, null, '{}', false)`,
    ])
      await expect(as(p.owner!, (tx) => tx.execute(statement))).rejects.toThrow();
    // Nor if a later migration gave members the whole table: the trigger still refuses.
    await t.admin`grant all on form_requests, form_responses, client_todos to authenticated`;
    await t.admin`create policy probe on form_requests for all to authenticated using (true) with check (true)`;
    await t.admin`create policy probe on form_responses for all to authenticated using (true) with check (true)`;
    try {
      for (const [statement, error] of [
        [
          sql`update form_requests set status = 'submitted' where id = ${request}`,
          'questionnaire_fixed',
        ],
        [
          sql`update form_responses set answers = '{}' where request_id = ${request}`,
          'questionnaire_fixed',
        ],
        [sql`update client_todos set done_at = now() where kind = 'upload'`, 'todo_fixed'],
        [sql`update client_todos set due_on = null where kind = 'answer'`, 'todo_fixed'],
      ] as const)
        await expect(as(p.owner!, (tx) => tx.execute(statement))).rejects.toMatchObject({
          cause: { message: error },
        });
    } finally {
      await t.admin`drop policy probe on form_requests`;
      await t.admin`drop policy probe on form_responses`;
      await t.admin`revoke all on form_requests, form_responses, client_todos from authenticated`;
      await t.admin`grant select on form_requests, client_todos to authenticated`;
      await t.admin`grant select (id, workspace_id, request_id, answers, submitted_at, submitted_by, created_at)
        on form_responses to authenticated`;
      await t.admin`grant insert on client_todos to authenticated`;
      await t.admin`grant update (title, detail, due_on) on client_todos to authenticated`;
      await t.admin`grant delete on client_todos to authenticated`;
    }
  });

  it('keeps what was sent, even for a job', async () => {
    await expect(
      job((tx) => tx.execute(sql`update form_requests set content = '{}' where id = ${request}`)),
    ).rejects.toMatchObject({ cause: { message: 'questionnaire_fixed' } });
  });
});

describe('the client answers', () => {
  it('saves a draft only they see', async () => {
    await as(p.contact!, (tx) => saveDraft(tx, request, { name: 'Kite', junk: 'x' }));
    const q = (await as(p.contact!, (tx) => portalQuestionnaire(tx, request)))!;
    expect(q).toMatchObject({ status: 'in_progress', answers: { name: 'Kite' } });
    expect(q.savedAt).not.toBeNull();
    expect((await as(p.owner!, (tx) => questionnaireById(tx, request)))!.answers).toBeNull();
    for (const who of ['kiteContact', 'owner', 'outsider']) {
      expect(await as(p[who]!, (tx) => portalQuestionnaire(tx, request)), who).toBeNull();
      await expect(
        as(p[who]!, (tx) =>
          tx.execute(sql`select save_questionnaire_draft(${request}::uuid, '{"name":"X"}'::jsonb)`),
        ),
        who,
      ).rejects.toThrow();
    }
    // A contact reads no table directly.
    for (const table of [forms, formRequests, clientTodos])
      expect(await as(p.contact!, (tx) => tx.select().from(table))).toHaveLength(0);
    expect(
      await as(p.contact!, (tx) => tx.select({ id: formResponses.id }).from(formResponses)),
    ).toHaveLength(0);
  });

  it('sends them once every needed one is there, and not again', async () => {
    const missing = await as(p.contact!, (tx) => submitAnswers(tx, request, { name: ' ' }));
    expect(Object.keys(missing.problems)).toEqual(['name']);
    await expect(
      as(p.contact!, (tx) =>
        tx.execute(sql`select submit_questionnaire(${request}::uuid, '{"name":" "}'::jsonb)`),
      ),
    ).rejects.toMatchObject({ cause: { message: 'answers_missing' } });
    await as(p.contact!, (tx) => submitAnswers(tx, request, { name: 'Kite', more: 'Soon' }));
    const seen = (await as(p.lead!, (tx) => questionnaireById(tx, request)))!;
    expect(seen).toMatchObject({
      status: 'submitted',
      answers: { name: 'Kite', more: 'Soon' },
      answeredBy: 'Example Acme contact',
    });
    await expect(
      as(p.contact!, (tx) => saveDraft(tx, request, { name: 'Changed' })),
    ).rejects.toMatchObject(code('questionnaire_submitted'));
    await expect(
      as(p.contact!, (tx) => submitAnswers(tx, request, { name: 'Changed' })),
    ).rejects.toMatchObject(code('questionnaire_submitted'));
    const todo = (await as(p.lead!, (tx) => projectTodos(tx, site))).find(
      (x) => x.kind === 'answer',
    )!;
    expect(todo).toMatchObject({ doneBy: 'Example Acme contact', doneByClient: true });
    await expect(as(p.contact!, (tx) => setTodoDone(tx, todo.id, false))).rejects.toMatchObject(
      code('todo_answer'),
    );
    const kinds = await t.admin`select action from audit_log
      where subject_type = 'questionnaire' order by created_at`;
    expect(kinds.map((k) => k.action)).toEqual(['questionnaire.sent', 'questionnaire.submitted']);
  });

  it('opens again only when the team says so, and keeps what was sent until then', async () => {
    await expect(
      as(p.contact!, (tx) => changeQuestionnaire(tx, request, 'reopen')),
    ).rejects.toMatchObject(code('questionnaire_not_found'));
    await expect(
      as(p.lead!, (tx) => changeQuestionnaire(tx, request, 'cancel')),
    ).rejects.toMatchObject(code('questionnaire_submitted'));
    await as(p.lead!, (tx) => changeQuestionnaire(tx, request, 'reopen'));
    await expect(
      as(p.lead!, (tx) => changeQuestionnaire(tx, request, 'reopen')),
    ).rejects.toMatchObject(code('questionnaire_open'));
    await as(p.contact!, (tx) => saveDraft(tx, request, { name: 'Better name' }));
    expect((await as(p.lead!, (tx) => questionnaireById(tx, request)))!).toMatchObject({
      status: 'in_progress',
      answers: { name: 'Kite', more: 'Soon' },
    });
    await as(p.contact!, (tx) => submitAnswers(tx, request, { name: 'Better name' }));
    expect((await as(p.lead!, (tx) => questionnaireById(tx, request)))!.answers).toEqual({
      name: 'Better name',
    });
  });

  it('goes away when it’s cancelled, and its date moves with its to-do', async () => {
    const id = await as(p.owner!, (tx) =>
      sendQuestionnaire(tx, ws, { projectId: site, formId: 'app', askIds: [] }),
    );
    await as(p.lead!, (tx) => changeQuestionnaire(tx, id, { dueOn: '2027-02-01' }));
    const todo = (await as(p.contact!, (tx) => portalTodos(tx, acme))).find(
      (x) => x.requestId === id,
    );
    expect(todo).toMatchObject({ dueOn: '2027-02-01', answered: 'sent' });
    await as(p.lead!, (tx) => changeQuestionnaire(tx, id, 'cancel'));
    expect(await as(p.contact!, (tx) => portalQuestionnaire(tx, id))).toBeNull();
    expect(
      (await as(p.contact!, (tx) => portalTodos(tx, acme))).some((x) => x.requestId === id),
    ).toBe(false);
    expect(await as(p.lead!, (tx) => projectQuestionnaires(tx, site))).toHaveLength(1);
    await expect(as(p.lead!, (tx) => changeQuestionnaire(tx, id, 'reopen'))).rejects.toMatchObject(
      code('questionnaire_cancelled'),
    );
  });
});

describe('client to-dos', () => {
  const add = (s: Session, kind: 'upload' | 'approve' | 'do', title: string, project = site) =>
    as(s, (tx) => addClientTodo(tx, ws, project, s.userId, { kind, title, dueOn: '2027-01-20' }));

  it('are added and changed by whoever may change the project', async () => {
    const id = await add(p.lead!, 'do', 'Book a photo day');
    await as(p.lead!, (tx) =>
      updateClientTodo(tx, id, { title: 'Book the photo day', detail: 'Any weekday' }),
    );
    for (const who of ['member', 'finance', 'contact', 'outsider']) {
      await expect(add(p[who]!, 'do', 'X'), who).rejects.toThrow();
      await expect(
        as(p[who]!, (tx) => updateClientTodo(tx, id, { title: 'X' })),
        who,
      ).rejects.toThrow();
      await expect(
        as(p[who]!, (tx) => deleteClientTodo(tx, id)),
        who,
      ).rejects.toThrow();
    }
    await expect(add(p.lead!, 'do', 'X', kiteSite)).rejects.toThrow();
    await expect(add(p.owner!, 'do', 'X', theirProject)).rejects.toThrow();
    await expect(add(p.owner!, 'do', '  ')).rejects.toMatchObject(code('todo_title_required'));
    await as(p.lead!, (tx) => deleteClientTodo(tx, id));
  });

  it('are ticked by the client, or by the team for them', async () => {
    const id = await add(p.lead!, 'do', 'Choose a photographer');
    for (const who of ['kiteContact', 'member', 'finance', 'outsider'])
      await expect(
        as(p[who]!, (tx) => setTodoDone(tx, id, true)),
        who,
      ).rejects.toMatchObject(code('todo_not_found'));
    expect(await as(p.contact!, (tx) => setTodoDone(tx, id, true))).toBe(true);
    expect(await as(p.contact!, (tx) => setTodoDone(tx, id, true))).toBe(false);
    await expect(as(p.lead!, (tx) => updateClientTodo(tx, id, { title: 'X' }))).rejects.toThrow();
    await expect(as(p.lead!, (tx) => deleteClientTodo(tx, id))).rejects.toMatchObject(
      code('todo_not_found'),
    );
    await as(p.lead!, (tx) => setTodoDone(tx, id, false));
    await as(p.lead!, (tx) => setTodoDone(tx, id, true));
    const done = (await as(p.lead!, (tx) => projectTodos(tx, site))).find((x) => x.id === id)!;
    expect(done.doneByClient).toBe(false);
  });

  it('keep an approval as the client’s own, for good', async () => {
    const id = await add(p.lead!, 'approve', 'Approve the About page text');
    await expect(as(p.owner!, (tx) => setTodoDone(tx, id, true))).rejects.toMatchObject(
      code('todo_approval'),
    );
    await as(p.contact!, (tx) => setTodoDone(tx, id, true));
    for (const who of ['contact', 'owner'])
      await expect(
        as(p[who]!, (tx) => setTodoDone(tx, id, false)),
        who,
      ).rejects.toMatchObject(code('todo_approval'));
    const event = await job((tx) => todoDoneEvent(tx, id));
    expect(event).toMatchObject({
      kind: 'client_todo.done',
      userIds: [p.lead!.userId],
      payload: { approved: true, client: 'Example Acme' },
    });
  });

  it('show each client only their own, and stop when access is taken back', async () => {
    const mine = await as(p.contact!, (tx) => portalTodos(tx, acme));
    expect(mine.length).toBeGreaterThan(2);
    expect(new Set(mine.map((x) => x.project))).toEqual(new Set(['Example website']));
    for (const who of ['kiteContact', 'owner', 'outsider'])
      expect(await as(p[who]!, (tx) => portalTodos(tx, acme)), who).toEqual([]);
    await t.admin`update client_contacts set portal_revoked_at = now() where id = ${contactId}`;
    expect(await as(p.contact!, (tx) => portalTodos(tx, acme))).toEqual([]);
    expect(await as(p.contact!, (tx) => portalQuestionnaire(tx, request))).toBeNull();
    await t.admin`update client_contacts set portal_revoked_at = null where id = ${contactId}`;
  });

  it('are invisible to another workspace and to HR', async () => {
    for (const who of ['outsider', 'hr', 'member'])
      for (const table of [clientTodos, formRequests])
        expect(await as(p[who]!, (tx) => tx.select().from(table)), who).toHaveLength(0);
  });
});

describe('telling people, and reminders', () => {
  it('tells the client about a new one and the lead about the answers', async () => {
    const sent = await job((tx) => questionnaireSentEvent(tx, request));
    expect(sent).toMatchObject({
      kind: 'questionnaire.sent',
      userIds: [],
      contactEmails: ['contact@example.com'],
    });
    const back = await job((tx) => questionnaireSubmittedEvent(tx, request));
    expect(back).toMatchObject({ userIds: [p.lead!.userId], contactEmails: [] });
    await job((tx) => deliverEvent(tx, back));
    const [n] = await t.admin`select kind from notifications where user_id = ${p.lead!.userId}
      and kind = 'questionnaire.submitted'`;
    expect(n).toBeDefined();
  });

  it('reminds once, from 2 days after the date, only while it’s open', async () => {
    const id = await as(p.owner!, (tx) =>
      sendQuestionnaire(tx, ws, {
        projectId: site,
        formId: 'app',
        askIds: [],
        dueOn: '2027-01-05',
      }),
    );
    expect(await job((tx) => questionnairesToRemind(tx, ws, '2027-01-06'))).toEqual([]);
    expect(await job((tx) => questionnairesToRemind(tx, ws, '2027-01-07'))).toEqual([id]);
    const event = await job((tx) => remindAboutQuestionnaire(tx, id));
    expect(event).toMatchObject({
      kind: 'client_work.reminder',
      contactEmails: ['contact@example.com'],
    });
    expect(await job((tx) => remindAboutQuestionnaire(tx, id))).toBeNull();
    expect(await job((tx) => questionnairesToRemind(tx, ws, '2027-01-09'))).toEqual([]);
    expect(await job((tx) => remindAboutQuestionnaire(tx, request))).toBeNull();
  });

  it('lets a job send one', async () => {
    const id = await job((tx) => sendQuestionnaire(tx, ws, { projectId: kiteSite, formId: 'app' }));
    expect(await as(p.kiteContact!, (tx) => portalTodos(tx, kite))).toHaveLength(3);
    expect(await job((tx) => questionnaireSentEvent(tx, id))).toMatchObject({
      contactEmails: ['kitecontact@example.com'],
    });
  });
});
