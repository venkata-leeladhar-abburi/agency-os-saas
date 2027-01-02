// Server only. The audit log: important actions, who did them, when and from where.
import { ctxFor } from './ctx';
import * as dbTeam from './db/team';
import { EXAMPLE_USER, newId, store } from './shared';
import type { AuditEntry } from './types';

export const AUDIT_ACTIONS: Record<string, string> = {
  'member.invited': 'Invited a member',
  'member.invite_resent': 'Sent an invite again',
  'member.invite_revoked': 'Cancelled an invite',
  'member.joined': 'Joined the workspace',
  'member.role_changed': 'Changed a role',
  'member.removed': 'Removed a member',
  'plan.changed': 'Changed the plan',
  'settings.saved': 'Changed workspace settings',
  'branding.saved': 'Changed the branding',
  'invoice.drafted': 'Drafted an invoice',
  'invoice.issued': 'Issued an invoice',
  'invoice.link_replaced': 'Made a new pay link',
  'retainer.created': 'Created a retainer',
  'retainer.price_changed': 'Changed a retainer’s price',
  'retainer.price_change_removed': 'Took back a price change',
  'retainer.paused': 'Paused a retainer',
  'retainer.resumed': 'Resumed a retainer',
  'retainer.ended': 'Set a retainer’s end date',
  'retainer.end_removed': 'Removed a retainer’s end date',
  'retainer.deleted': 'Deleted a retainer',
  'payment.recorded': 'Recorded a payment',
  'proposal.sent': 'Sent a proposal',
  'client.portal_invited': 'Invited a client to the portal',
  'invitation.created': 'Invited a member',
  'invoice.cancelled': 'Cancelled an invoice',
  'proposal.signed': 'A client signed a proposal',
  'proposal.declined': 'A client declined a proposal',
  'subscription.updated': 'Changed the subscription',
  'data.exported': 'Exported data',
  'example.removed': 'Removed example data',
};

export function audit(
  action: keyof typeof AUDIT_ACTIONS,
  subject: string,
  detail = '',
  ip: string | null = null,
  actor = EXAMPLE_USER.name,
) {
  store().audit.unshift({
    id: newId('au'),
    at: new Date().toISOString(),
    actor,
    action,
    subject,
    detail,
    ip,
  });
}

/**
 * Records an action in the audit log: the example store, or the database as the member. Use it
 * for actions the database doesn't record by itself (it records invoices, payments, settings,
 * branding, invitations and proposal decisions).
 */
export async function recordAudit(
  slug: string,
  action: keyof typeof AUDIT_ACTIONS,
  subject: string,
  detail = '',
  ip: string | null = null,
) {
  const ctx = await ctxFor(slug);
  if (ctx) await dbTeam.writeAudit(ctx, { action, subject, detail, ip });
  else audit(action, subject, detail, ip);
}

/** Newest first, optionally one kind of action; at most 200 rows a page. */
export async function auditEntries(
  filter: { action?: string; page?: number } = {},
  slug?: string,
): Promise<{
  rows: AuditEntry[];
  total: number;
  pages: number;
}> {
  const ctx = await ctxFor(slug);
  if (ctx) return dbTeam.auditFor(ctx, filter);
  const size = 200;
  const all = store().audit.filter((e) => !filter.action || e.action === filter.action);
  const page = Math.max(1, filter.page ?? 1);
  return {
    rows: all.slice((page - 1) * size, page * size),
    total: all.length,
    pages: Math.max(1, Math.ceil(all.length / size)),
  };
}
