import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvitation, createWorkspace, inviteMember } from '../src/accounts';
import { withService, withUser, type Session, type Tx } from '../src/client';
import { addClientTodo } from '../src/client-work';
import { claimPortalAccess, createClient, getClient, invitePortalContact } from '../src/clients';
import {
  deleteFile,
  fileById,
  finishFile,
  listFiles,
  myUpload,
  portalFiles,
  setFileVisibility,
  startFile,
  startPortalFile,
  storageUsed,
} from '../src/files';
import { createInvoice } from '../src/invoices';
import { createProject } from '../src/projects';
import { files } from '../src/schema';
import { createTask } from '../src/tasks';
import { createTestDb, type TestDb } from './db';

let t: TestDb;
const p: Record<string, Session> = {};
let ws: string;
let other: string;
let acme: string;
let kite: string;
let site: string;
let task: string;
let invoice: string;
let theirClient: string;

const as = <T>(s: Session, fn: (tx: Tx) => Promise<T>) => withUser(t.db, s, fn);
const job = <T>(fn: (tx: Tx) => Promise<T>) => withService(t.db, ws, fn);
const code = (c: string) => ({ code: c });

type On = { subjectType: 'client' | 'project' | 'task' | 'invoice'; subjectId: string };
const start = (
  s: Session,
  on: On,
  name = 'plan.pdf',
  visibility: 'internal' | 'client' = 'internal',
) => as(s, (tx) => startFile(tx, ws, s.userId, { ...on, name, size: 1000, visibility }));
const add = async (s: Session, on: On, name?: string, visibility?: 'internal' | 'client') => {
  const { id } = await start(s, on, name, visibility);
  await job((tx) => finishFile(tx, id, 1000));
  return id;
};
const project = (): On => ({ subjectType: 'project', subjectId: site });

beforeAll(async () => {
  t = await createTestDb();
  for (const name of [
    'owner',
    'lead',
    'lead2',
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
    ['lead', 'project_lead'],
    ['lead2', 'project_lead'],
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
    return id;
  };
  acme = await client('Example Acme', 'contact@example.com', p.contact!);
  kite = await client('Example Kite', 'kitecontact@example.com', p.kiteContact!);
  site = await as(p.owner!, (tx) =>
    createProject(
      tx,
      ws,
      { name: 'Example website', clientId: acme, leadMemberId: p.lead!.userId },
      p.owner!.userId,
    ),
  );
  await t.admin`insert into project_members (id, workspace_id, project_id, user_id)
    values (gen_random_uuid(), ${ws}, ${site}, ${p.member!.userId})`;
  ({ id: task } = await as(p.owner!, (tx) =>
    createTask(tx, ws, { projectId: site, title: 'Example task' }, p.owner!.userId),
  ));
  invoice = await as(p.owner!, (tx) =>
    createInvoice(
      tx,
      ws,
      {
        clientId: acme,
        projectId: site,
        dueOn: '2027-02-10',
        items: [{ description: 'Work', quantity: 1, rateMinor: 100_00n, taxRateBp: 1800 }],
      },
      p.owner!.userId,
    ),
  );
  theirClient = await as(p.outsider!, (tx) =>
    createClient(tx, other, { name: 'Theirs', stateCode: '36' }, p.outsider!.userId),
  );
}, 90_000);

afterAll(async () => {
  await t?.drop();
});

describe('adding files', () => {
  it('works out the client, project, type and path, whatever was sent', async () => {
    const started = await start(p.member!, { subjectType: 'task', subjectId: task }, 'Logo.PNG');
    expect(started).toMatchObject({ mime: 'image/png', storagePath: `${ws}/${started.id}` });
    const [row] =
      await t.admin`select client_id, project_id, status from files where id = ${started.id}`;
    expect(row).toEqual({ client_id: acme, project_id: site, status: 'uploading' });
    // Not listed until the server found it in Storage, and only the server says so.
    expect(await as(p.owner!, (tx) => listFiles(tx, 'task', task))).toHaveLength(0);
    await expect(as(p.member!, (tx) => finishFile(tx, started.id, 10))).rejects.toThrow();
    expect(await job((tx) => finishFile(tx, started.id, 2048))).toBe(true);
    expect(await job((tx) => finishFile(tx, started.id, 2048))).toBe(false);
    expect((await as(p.owner!, (tx) => listFiles(tx, 'task', task)))[0]).toMatchObject({
      name: 'Logo.PNG',
      sizeBytes: 2048,
      visibility: 'internal',
    });
    await t.admin`delete from files where id = ${started.id}`;
  });

  it('refuses the wrong kind, size and record', async () => {
    for (const [name, size] of [
      ['run.exe', 10],
      ['plan.pdf', 0],
      ['plan.pdf', 51 * 1024 * 1024],
    ] as const)
      await expect(
        as(p.owner!, (tx) =>
          startFile(tx, ws, p.owner!.userId, { ...project(), name, size, visibility: 'internal' }),
        ),
      ).rejects.toMatchObject(code('file_invalid'));
    await expect(
      start(p.owner!, { subjectType: 'client', subjectId: theirClient }),
    ).rejects.toMatchObject(code('file_subject_missing'));
    await expect(
      start(p.owner!, { subjectType: 'invoice', subjectId: site }),
    ).rejects.toMatchObject(code('file_subject_missing'));
    // What arrived is bigger than what was said.
    const { id } = await start(p.owner!, project());
    await expect(job((tx) => finishFile(tx, id, 51 * 1024 * 1024))).rejects.toThrow();
  });

  it('is for whoever may write files there', async () => {
    for (const who of ['finance', 'hr', 'lead2', 'contact', 'outsider'])
      await expect(start(p[who]!, project()), who).rejects.toThrow();
    // A member works on the project but doesn't see its invoices.
    await expect(
      start(p.member!, { subjectType: 'invoice', subjectId: invoice }),
    ).rejects.toThrow();
    await start(p.lead!, { subjectType: 'invoice', subjectId: invoice });
    await expect(start(p.lead!, { subjectType: 'client', subjectId: kite })).rejects.toThrow();
  });
});

describe('who sees them', () => {
  let internal: string;
  let shared: string;
  let onInvoice: string;

  beforeAll(async () => {
    internal = await add(p.lead!, project(), 'internal.pdf');
    shared = await add(p.lead!, project(), 'shared.pdf', 'client');
    onInvoice = await add(
      p.owner!,
      { subjectType: 'invoice', subjectId: invoice },
      'po.pdf',
      'client',
    );
  });

  it('follows the role, the project and the invoice', async () => {
    const names = async (s: Session) =>
      (await as(s, (tx) => listFiles(tx, 'project', site))).map((f) => f.name).sort();
    expect(await names(p.owner!)).toEqual(['internal.pdf', 'po.pdf', 'shared.pdf']);
    expect(await names(p.lead!)).toEqual(['internal.pdf', 'po.pdf', 'shared.pdf']);
    expect(await names(p.finance!)).toEqual(['internal.pdf', 'po.pdf', 'shared.pdf']);
    expect(await names(p.member!)).toEqual(['internal.pdf', 'shared.pdf']);
    for (const who of ['lead2', 'hr', 'contact', 'kiteContact', 'outsider']) {
      expect(await names(p[who]!), who).toEqual([]);
      expect(await as(p[who]!, (tx) => fileById(tx, shared)), who).toBeNull();
      expect(await as(p[who]!, (tx) => tx.select().from(files)), who).toHaveLength(0);
    }
  });

  it('gives a client the files shared with them, and nothing of anyone else’s', async () => {
    const mine = async (s: Session, c = acme) =>
      (await as(s, (tx) => portalFiles(tx, c))).map((f) => f.id);
    // The invoice is still a draft, so its file waits with it.
    expect(await mine(p.contact!)).toEqual([shared]);
    expect(await mine(p.kiteContact!)).toEqual([]);
    expect(await mine(p.kiteContact!, kite)).toEqual([]);
    expect(await mine(p.owner!)).toEqual([]);
    await as(p.lead!, (tx) => setFileVisibility(tx, internal, 'client'));
    expect((await mine(p.contact!)).sort()).toEqual([shared, internal].sort());
    await as(p.lead!, (tx) => setFileVisibility(tx, internal, 'internal'));
    for (const who of ['finance', 'lead2', 'contact', 'outsider'])
      await expect(
        as(p[who]!, (tx) => setFileVisibility(tx, internal, 'client')),
        who,
      ).rejects.toThrow();
  });

  it('can’t be moved, marked or taken over directly', async () => {
    for (const statement of [
      sql`update files set storage_path = 'x' where id = ${internal}`,
      sql`update files set deleted_at = now() where id = ${internal}`,
      sql`update files set workspace_id = ${other} where id = ${internal}`,
      sql`delete from files where id = ${internal}`,
      sql`insert into files (id, workspace_id, subject_type, subject_id, client_id, name, mime, size_bytes, storage_path, status, uploaded_by)
        values (gen_random_uuid(), ${ws}, 'project', ${site}, ${acme}, 'a.pdf', 'application/pdf', 1, 'x', 'ready', ${p.owner!.userId})`,
      sql`insert into files (id, workspace_id, subject_type, subject_id, client_id, name, mime, size_bytes, storage_path, uploaded_by)
        values (gen_random_uuid(), ${ws}, 'project', ${site}, ${acme}, 'a.pdf', 'application/pdf', 1, 'x', ${p.lead!.userId})`,
    ])
      await expect(as(p.owner!, (tx) => tx.execute(statement))).rejects.toThrow();
  });

  it('goes back to the team when the project moves to another client', async () => {
    await t.admin`update projects set client_id = ${kite} where id = ${site}`;
    expect(await as(p.kiteContact!, (tx) => portalFiles(tx, kite))).toEqual([]);
    expect(await as(p.contact!, (tx) => portalFiles(tx, acme))).toEqual([]);
    const rows = await t.admin`select distinct client_id, visibility from files
      where id in (${internal}, ${shared})`;
    expect(rows).toEqual([{ client_id: kite, visibility: 'internal' }]);
    await t.admin`update projects set client_id = ${acme} where id = ${site}`;
    await as(p.lead!, (tx) => setFileVisibility(tx, shared, 'client'));
  });

  it('counts the workspace’s storage, for its own people', async () => {
    const used = await as(p.member!, (tx) => storageUsed(tx, ws));
    const [sum] = await t.admin`select sum(size_bytes)::int as n from files
      where workspace_id = ${ws} and status = 'ready' and deleted_at is null`;
    expect(used).toBe(sum!.n);
    expect(await as(p.outsider!, (tx) => storageUsed(tx, ws))).toBe(0);
  });

  it('are deleted by owners, or by whoever added them', async () => {
    await expect(as(p.member!, (tx) => deleteFile(tx, internal))).rejects.toMatchObject(
      code('file_not_yours'),
    );
    for (const who of ['finance', 'contact', 'outsider'])
      await expect(
        as(p[who]!, (tx) => deleteFile(tx, internal)),
        who,
      ).rejects.toMatchObject(code('file_not_found'));
    expect(await as(p.lead!, (tx) => deleteFile(tx, internal))).toBe(`${ws}/${internal}`);
    expect(await as(p.owner!, (tx) => fileById(tx, internal))).toBeNull();
    expect(await as(p.owner!, (tx) => deleteFile(tx, onInvoice))).toBe(`${ws}/${onInvoice}`);
  });

  it('go with the task they’re on', async () => {
    const id = await add(p.member!, { subjectType: 'task', subjectId: task }, 'task.pdf', 'client');
    await t.admin`update tasks set deleted_at = now() where id = ${task}`;
    expect(await as(p.owner!, (tx) => fileById(tx, id))).toBeNull();
    expect((await as(p.contact!, (tx) => portalFiles(tx, acme))).some((f) => f.id === id)).toBe(
      false,
    );
    await t.admin`delete from tasks where id = ${task}`;
    const [row] = await t.admin`select deleted_at from files where id = ${id}`;
    expect(row!.deleted_at).not.toBeNull();
  });
});

describe('the client sends one', () => {
  it('on their own project, for a to-do, always shared', async () => {
    const todo = await as(p.lead!, (tx) =>
      addClientTodo(tx, ws, site, p.lead!.userId, { kind: 'upload', title: 'Send your logo' }),
    );
    const begun = await as(p.contact!, (tx) =>
      startPortalFile(tx, { projectId: site, todoId: todo, name: 'logo.ai', size: 500 }),
    );
    expect(begun).toMatchObject({
      mime: 'application/postscript',
      storagePath: `${ws}/${begun.id}`,
    });
    expect(await as(p.contact!, (tx) => myUpload(tx, begun.id))).toMatchObject({ ready: false });
    for (const who of ['kiteContact', 'owner', 'outsider'])
      expect(await as(p[who]!, (tx) => myUpload(tx, begun.id)), who).toBeNull();
    await job((tx) => finishFile(tx, begun.id, 500));
    const sent = (await as(p.owner!, (tx) => fileById(tx, begun.id)))!;
    expect(sent).toMatchObject({
      visibility: 'client',
      fromClient: true,
      uploadedBy: 'Example Acme contact',
    });
    await expect(
      as(p.kiteContact!, (tx) => startPortalFile(tx, { projectId: site, name: 'a.pdf', size: 5 })),
    ).rejects.toMatchObject(code('project_not_found'));
  });
});

describe('Supabase Storage', () => {
  it('gets a private bucket that only the server reaches', async () => {
    await t.admin.unsafe(`
      create schema storage;
      create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
      create table storage.objects (id serial, bucket_id text, name text);
      alter table storage.objects enable row level security;
      grant usage on schema storage to authenticated;
      grant all on storage.objects to authenticated;
      grant all on all sequences in schema storage to authenticated;
      create policy open on storage.objects for all to authenticated using (true) with check (true);
      insert into storage.objects (bucket_id, name) values ('files', '${ws}/x'), ('logos', 'y');`);
    const dir = join(import.meta.dirname, '../migrations');
    const file = readdirSync(dir).find((f) => f.endsWith('_client_work_rls.sql'))!;
    const block = readFileSync(join(dir, file), 'utf8').split('--> statement-breakpoint').at(-1)!;
    await t.admin.unsafe(block);
    await t.admin.unsafe(block); // Safe to run twice.
    expect(await t.admin`select public, file_size_limit::int as max from storage.buckets`).toEqual([
      { public: false, max: 50 * 1024 * 1024 },
    ]);
    const seen = await as(p.owner!, (tx) =>
      tx.execute<{ bucket_id: string }>(sql`select bucket_id from storage.objects`),
    );
    expect(seen.map((o) => o.bucket_id)).toEqual(['logos']);
    await expect(
      as(p.owner!, (tx) =>
        tx.execute(sql`insert into storage.objects (bucket_id, name) values ('files', 'z')`),
      ),
    ).rejects.toThrow();
  });
});
