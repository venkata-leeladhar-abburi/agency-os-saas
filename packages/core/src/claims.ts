// "I've paid" (M20): what a client says on the pay page or in the portal. It holds the invoice's
// reminders for a few days; it is not a payment until someone who writes invoices confirms it.
export const CLAIM_PAUSE_DAYS = 3;
export const MAX_CLAIM_REFERENCE = 60;

export type ClaimStatus = 'open' | 'confirmed' | 'dismissed';

/** The first day reminders go out again after a claim made on `madeOn` (YYYY-MM-DD). */
export function claimPausesUntil(madeOn: string): string {
  const d = new Date(`${madeOn}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + CLAIM_PAUSE_DAYS);
  return d.toISOString().slice(0, 10);
}

/** Until when an invoice's reminders wait, or null when nothing holds them today. */
export function remindersPausedUntil(
  claim: { status: ClaimStatus; madeOn: string } | null | undefined,
  today: string,
): string | null {
  if (claim?.status !== 'open') return null;
  const until = claimPausesUntil(claim.madeOn);
  return today < until ? until : null;
}
