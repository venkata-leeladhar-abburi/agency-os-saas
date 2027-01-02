// What an automatic message to a client still needs to know when it's sent. It may have waited
// for the morning, so the reason for it is checked again: signed or answered, and it stays unsent.
import { eq } from 'drizzle-orm';
import type { Tx } from '../client';
import { gates, proposals } from '../schema';

/** The proposal while it's still open for the client, or null when it needs no more words. */
export async function proposalStillOpen(tx: Tx, proposalId: string, now = new Date()) {
  const [p] = await tx
    .select({
      status: proposals.status,
      expiresAt: proposals.expiresAt,
      deletedAt: proposals.deletedAt,
      publicTokenHash: proposals.publicTokenHash,
    })
    .from(proposals)
    .where(eq(proposals.id, proposalId));
  const open =
    p &&
    !p.deletedAt &&
    (p.status === 'sent' || p.status === 'viewed') &&
    (!p.expiresAt || p.expiresAt > now);
  return open ? p : null;
}

/** Whether a sign-off still waits for the client. */
export async function gateStillWaiting(tx: Tx, gateId: string) {
  const [g] = await tx.select({ status: gates.status }).from(gates).where(eq(gates.id, gateId));
  return g?.status === 'waiting';
}
