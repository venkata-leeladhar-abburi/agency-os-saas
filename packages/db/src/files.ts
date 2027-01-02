// The record of each file (M21). The bytes are in Storage, behind the app's storage interface;
// here is who a file is for, where it's kept, and who may open it.
import {
  fileMime,
  fileProblem,
  cleanFileName,
  type FileSubject,
  type FileVisibility,
} from '@agency-os/core';
import { and, desc, eq, isNull, or, sql } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import { AccountError, call } from './accounts';
import type { Tx } from './client';
import { isUuid } from './exists';
import { clientContacts, files, profiles, projects, tasks } from './schema';

export type FileRow = {
  id: string;
  name: string;
  mime: string;
  sizeBytes: number;
  subjectType: FileSubject;
  subjectId: string;
  projectId: string | null;
  visibility: FileVisibility;
  storagePath: string;
  uploadedById: string | null;
  uploadedBy: string | null;
  fromClient: boolean;
  /** The project or task it's on, for a list that mixes them. */
  on: string | null;
  createdAt: Date;
};

const list = (tx: Tx) =>
  tx
    .select({
      file: files,
      member: profiles.fullName,
      contact: clientContacts.name,
      project: projects.name,
      task: tasks.title,
    })
    .from(files)
    .leftJoin(profiles, eq(profiles.id, files.uploadedBy))
    .leftJoin(clientContacts, eq(clientContacts.id, files.uploadedByContact))
    .leftJoin(projects, eq(projects.id, files.projectId))
    .leftJoin(tasks, and(eq(files.subjectType, 'task'), eq(tasks.id, files.subjectId)));
type Joined = Awaited<ReturnType<typeof list>>[number];

const row = ({ file: f, member, contact, project, task }: Joined): FileRow => ({
  id: f.id,
  name: f.name,
  mime: f.mime,
  sizeBytes: f.sizeBytes,
  subjectType: f.subjectType,
  subjectId: f.subjectId,
  projectId: f.projectId,
  visibility: f.visibility,
  storagePath: f.storagePath,
  uploadedById: f.uploadedBy,
  uploadedBy: contact ?? member,
  fromClient: f.uploadedByContact !== null,
  on: task ?? project,
  createdAt: f.createdAt,
});
const ready = and(eq(files.status, 'ready'), isNull(files.deletedAt));

/**
 * The files on a record, newest first. A project's include its tasks' and invoices'; a client's
 * include all of theirs. RLS leaves out what the member may not see.
 */
export async function listFiles(tx: Tx, type: FileSubject, id: string): Promise<FileRow[]> {
  if (!isUuid(id)) return [];
  const on =
    type === 'client'
      ? eq(files.clientId, id)
      : type === 'project'
        ? or(eq(files.projectId, id), eq(files.subjectId, id))
        : and(eq(files.subjectType, type), eq(files.subjectId, id));
  return (await list(tx).where(and(on, ready)).orderBy(desc(files.createdAt))).map(row);
}

/** One file, checked as the signed-in member each time it's opened. */
export async function fileById(tx: Tx, id: string): Promise<FileRow | null> {
  if (!isUuid(id)) return null;
  const [found] = await list(tx).where(and(eq(files.id, id), ready));
  return found ? row(found) : null;
}

export type StartedUpload = { id: string; storagePath: string; mime: string; sizeBytes: number };

function checked(input: { name: string; size: number }) {
  if (fileProblem(input)) throw new AccountError('file_invalid');
  const name = cleanFileName(input.name);
  return { name, mime: fileMime(name)!, size: input.size };
}

/** Starts an upload as a member. It's listed once finishFile() says it arrived. */
export async function startFile(
  tx: Tx,
  workspaceId: string,
  userId: string,
  input: {
    subjectType: FileSubject;
    subjectId: string;
    name: string;
    size: number;
    visibility: FileVisibility;
  },
): Promise<StartedUpload> {
  const { name, mime, size } = checked(input);
  if (!isUuid(input.subjectId)) throw new AccountError('file_subject_missing');
  const id = uuidv7();
  const [made] = await call(() =>
    tx
      .insert(files)
      .values({
        id,
        workspaceId,
        subjectType: input.subjectType,
        subjectId: input.subjectId,
        // The database works these two out itself.
        clientId: input.subjectId,
        storagePath: `${workspaceId}/${id}`,
        name,
        mime,
        sizeBytes: size,
        visibility: input.visibility,
        uploadedBy: userId,
      })
      .returning({ storagePath: files.storagePath }),
  );
  return { id, storagePath: made!.storagePath, mime, sizeBytes: size };
}

/** Starts an upload as the client's contact, on their project and maybe for a to-do. */
export async function startPortalFile(
  tx: Tx,
  input: { projectId: string; todoId?: string | null; name: string; size: number },
): Promise<StartedUpload> {
  const { name, mime, size } = checked(input);
  const [made] = await call(() =>
    tx.execute<{ id: string }>(
      sql`select portal_start_file(${input.projectId}::uuid, ${input.todoId ?? null}::uuid, ${name},
        ${mime}, ${size}::bigint) as id`,
    ),
  );
  return (await myUpload(tx, made!.id))!;
}

/** An upload the signed-in person started, to finish it or get a new link for it. */
export async function myUpload(
  tx: Tx,
  id: string,
): Promise<(StartedUpload & { workspaceId: string; ready: boolean }) | null> {
  if (!isUuid(id)) return null;
  const [f] = await tx.execute<{
    id: string;
    workspace_id: string;
    storage_path: string;
    mime: string;
    size_bytes: string | number;
    status: string;
  }>(sql`select * from my_upload(${id}::uuid)`);
  return f
    ? {
        id: f.id,
        workspaceId: f.workspace_id,
        storagePath: f.storage_path,
        mime: f.mime,
        sizeBytes: Number(f.size_bytes),
        ready: f.status === 'ready',
      }
    : null;
}

/** After the server found the object in Storage: lists the file. Service role only. */
export async function finishFile(tx: Tx, id: string, sizeBytes: number): Promise<boolean> {
  const [r] = await call(() =>
    tx.execute<{ done: boolean }>(
      sql`select finish_file(${id}::uuid, ${sizeBytes}::bigint) as done`,
    ),
  );
  return r!.done;
}

export async function setFileVisibility(tx: Tx, id: string, visibility: FileVisibility) {
  const done = await call(() =>
    tx
      .update(files)
      .set({ visibility })
      .where(and(eq(files.id, id), ready))
      .returning({ id: files.id, name: files.name }),
  );
  if (!done.length) throw new AccountError('file_not_found');
  return done[0]!;
}

/** Deletes a file's record and returns where its bytes are, to remove them too. */
export async function deleteFile(tx: Tx, id: string): Promise<string> {
  if (!isUuid(id)) throw new AccountError('file_not_found');
  const [r] = await call(() =>
    tx.execute<{ path: string }>(sql`select delete_file(${id}::uuid) as path`),
  );
  return r!.path;
}

/** Bytes used by the workspace's files. */
export async function storageUsed(tx: Tx, workspaceId: string): Promise<number> {
  const [r] = await tx.execute<{ used: string | number }>(
    sql`select storage_used(${workspaceId}::uuid) as used`,
  );
  return Number(r!.used);
}

export type PortalFile = {
  id: string;
  name: string;
  mime: string;
  sizeBytes: number;
  projectId: string | null;
  project: string | null;
  todoId: string | null;
  createdAt: string;
  storagePath: string;
  fromClient: boolean;
};

/** The files a client may see, newest first. */
export async function portalFiles(tx: Tx, clientId: string): Promise<PortalFile[]> {
  const [r] = await tx.execute<{ list: PortalFile[] }>(
    sql`select portal_files(${clientId}::uuid) as list`,
  );
  return r!.list;
}
