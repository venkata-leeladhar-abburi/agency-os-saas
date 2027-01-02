// Server only. Database rows → the shapes the screens already use (lib/data/types.ts), so a
// page reads the same whether it's on example data or the database.
import type {
  CreditNoteView,
  Invoice as DbInvoice,
  InvoiceItem as DbInvoiceItem,
  Payment as DbPayment,
  PaymentClaim,
  SettlementRecords,
  WorkspaceSettings as DbSettings,
  getClient,
} from '@agency-os/db';
import type { ReminderView } from '@agency-os/core';
import type { Claim, CreditNote, Receipt } from '../money-types';
import type { Client, Invoice, WorkspaceSettings } from '../types';
import { NOTIFICATION_CATEGORIES } from '../types';
import { DEFAULT_INVOICE_FOOTER } from '../../forms';

const DEFAULT_PREFS = Object.fromEntries(
  NOTIFICATION_CATEGORIES.map((c) => [c.id, { inApp: c.inApp, email: c.email }]),
) as WorkspaceSettings['notificationPrefs'];

export function settingsFromDb(s: DbSettings): WorkspaceSettings {
  return {
    name: s.name,
    gstin: s.gstin,
    stateCode: s.stateCode,
    lutArn: s.lutArn,
    invoicePrefix: s.invoicePrefix,
    paymentTermsDays: s.paymentTermsDays,
    services: s.services,
    // Per-member notification settings come from notification_preferences (M6); these are
    // the defaults the settings screen starts from.
    notificationPrefs: DEFAULT_PREFS,
    onboardingDismissed: Boolean(s.onboarding?.dismissed),
    plan: s.plan,
    address: s.address,
    bank: s.bank,
    upiId: s.upiId,
    invoiceFooter: s.invoiceFooter ?? DEFAULT_INVOICE_FOOTER,
    brandColour: s.brandColor,
    // Logos live in Storage (the logos bucket); until it's set up there is no URL to show.
    logo: null,
  };
}

type DbClient = NonNullable<Awaited<ReturnType<typeof getClient>>>;

export function clientFromDb(c: DbClient): Client {
  const primary = c.contacts[0];
  const portal = c.contacts.find((x) => x.portalInvitedAt && !x.portalRevokedAt);
  const address = (c.billingAddress as { city?: string } | null) ?? null;
  return {
    id: c.id,
    name: c.name,
    contactName: primary?.name ?? c.name,
    email: primary?.email ?? null,
    phone: primary?.phone ?? null,
    city: address?.city ?? null,
    country: c.country,
    currency: c.currency,
    gstin: c.gstin,
    stateCode: c.stateCode,
    notes: c.notes ?? '',
    portal: portal ? (portal.userId ? 'active' : 'invited') : 'not_invited',
    portalVisitedAt: null,
    createdAt: c.createdAt.toISOString(),
    activities: [],
    example: c.isExample || undefined,
  };
}

const receiptOf = (settled: SettlementRecords | null, paymentId: string): Receipt | null => {
  const r = settled?.receipts.find((x) => x.paymentId === paymentId);
  return r ? { number: r.number, issuedOn: r.issueOn } : null;
};
const certificateOf = (settled: SettlementRecords | null, paymentId: string) => {
  const c = settled?.certificates.find((x) => x.paymentId === paymentId);
  return c ? { id: c.id, receivedOn: c.receivedOn } : null;
};

export function creditNoteFromDb(n: CreditNoteView): CreditNote {
  return {
    id: n.id,
    number: n.number,
    issuedOn: n.issueOn,
    reason: n.reason,
    lines: n.items.map((i) => ({
      position: i.position,
      description: i.description,
      sac: i.sacCode,
      taxRateBp: i.taxRateBp,
      taxableMinor: i.taxableMinor,
      cgstMinor: i.cgstMinor,
      sgstMinor: i.sgstMinor,
      igstMinor: i.igstMinor,
      amountMinor: i.amountMinor,
    })),
    subtotalMinor: n.subtotalMinor,
    cgstMinor: n.cgstMinor,
    sgstMinor: n.sgstMinor,
    igstMinor: n.igstMinor,
    roundOffMinor: n.roundOffMinor,
    totalMinor: n.totalMinor,
  };
}

export const claimFromDb = (c: PaymentClaim): Claim => ({
  id: c.id,
  amountMinor: c.amountMinor,
  paidOn: c.paidOn,
  method: c.method,
  reference: c.reference,
  madeAt: c.createdAt.toISOString(),
});

export function invoiceFromDb(
  inv: Omit<DbInvoice, 'status'> & { status: string },
  items: DbInvoiceItem[],
  payments: DbPayment[],
  reminders: ReminderView[] | null,
  payToken: string | null,
  billingItemId: string | null = null,
  settled: SettlementRecords | null = null,
): Invoice {
  return {
    id: inv.id,
    number: inv.number,
    clientId: inv.clientId,
    projectId: inv.projectId,
    quoteId: inv.quoteId,
    billingItemId,
    currency: inv.currency,
    issuedOn: inv.issueOn,
    dueOn: inv.dueOn,
    lines: items.map((i) => ({
      description: i.description,
      sac: i.sacCode ?? undefined,
      quantity: i.quantity,
      rateMinor: i.rateMinor,
      discountMinor: i.discountMinor,
      taxRateBp: i.taxRateBp,
    })),
    exchangeRate: inv.exchangeRate,
    payments: payments.map((p) => ({
      id: p.id,
      amountMinor: p.amountMinor,
      receivedOn: p.receivedOn,
      method: p.method,
      reference: p.reference,
      tdsMinor: p.tdsMinor,
      tdsSection: p.tdsSection,
      receipt: receiptOf(settled, p.id),
      certificate: certificateOf(settled, p.id),
    })),
    creditNotes: settled?.creditNotes.map(creditNoteFromDb) ?? [],
    claim: settled?.claim ? claimFromDb(settled.claim) : null,
    reminders: inv.remindersEnabled,
    remindersSent: (reminders ?? [])
      .filter((r) => r.state === 'sent' && r.sentAt)
      .map((r) => ({ on: r.on, sentAt: r.sentAt! })),
    payToken: payToken ?? '',
    cancelled: inv.status === 'cancelled' || undefined,
    createdAt: inv.createdAt.toISOString(),
    example: inv.isExample || undefined,
  };
}
