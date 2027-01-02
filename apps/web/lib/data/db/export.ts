// Server only. Data export from the database: the CSV lists in the same shapes as example mode,
// and everything as JSON from packages/db. Only roles with data.export may export.
import { canExport, exportWorkspace } from '@agency-os/db';
import type { ExportSource } from '../export';
import { asMember, type WorkspaceCtx } from '../../server/workspace';
import { billingRowsFor } from './billing';
import { snapshot } from './snapshot';

/**
 * The records the CSV files are made from (the caller adds retainers and the knowledge base), or null
 * when the member may not export.
 */
export async function exportSource(
  ctx: WorkspaceCtx,
): Promise<Omit<ExportSource, 'knowledge' | 'retainers'> | null> {
  if (!(await asMember(ctx, (tx) => canExport(tx, ctx.workspaceId)))) return null;
  const s = await snapshot(ctx);
  const projects = s.projects.map((p) => p.project);
  const billing = await billingRowsFor(
    ctx,
    projects.map((p) => p.id),
  );
  return { ...s, projects, billing };
}

/** Every table as JSON (secrets left out; money in minor units, as strings), or null if not allowed. */
export async function exportAll(ctx: WorkspaceCtx): Promise<string | null> {
  if (!(await asMember(ctx, (tx) => canExport(tx, ctx.workspaceId)))) return null;
  const data = await asMember(ctx, (tx) =>
    exportWorkspace(tx, ctx.workspaceId, ctx.session.userId),
  );
  return JSON.stringify(
    {
      ...data,
      note: 'Amounts ending in "_minor" are in the smallest unit of the currency (paise for INR).',
    },
    (_k, v) => (typeof v === 'bigint' ? v.toString() : v),
    2,
  );
}
