import type { Claim, CreditNote, PaymentExtras } from './money-types';
import type {
  BillingLine,
  BillingState,
  InvoiceLineInput,
  LeadSource,
  LostReason,
  PaymentSchedule,
  Plan,
  ProposalBlock,
  Role,
  ScheduleDue,
} from '@agency-os/core';

/** The records the workspace screens work with. The database rows map onto these. */

export type StageId = 'new' | 'contacted' | 'proposal' | 'won' | 'lost';

export const STAGES: { id: StageId; name: string }[] = [
  { id: 'new', name: 'New' },
  { id: 'contacted', name: 'Contacted' },
  { id: 'proposal', name: 'Proposal' },
  { id: 'won', name: 'Won' },
  { id: 'lost', name: 'Lost' },
];

export type ActivityKind =
  | 'created'
  | 'note'
  | 'stage'
  | 'won'
  | 'lost'
  | 'invoice'
  | 'payment'
  | 'sent'
  | 'viewed'
  | 'signed'
  | 'declined'
  | 'enquiry'
  | 'imported'
  | 'question';

export type Activity = {
  id: string;
  kind: ActivityKind;
  who: string;
  /** What happened, after the name: "moved it to Proposal". */
  text: string;
  /** ISO timestamp. */
  at: string;
};

export type Lead = {
  id: string;
  name: string;
  company: string | null;
  email: string | null;
  phone: string | null;
  stage: StageId;
  valueMinor: bigint;
  source: LeadSource;
  service: string;
  owner: string;
  /** ISO timestamp of the next follow-up, or null. */
  followUpAt: string | null;
  notes: string;
  lostReason: LostReason | null;
  clientId: string | null;
  activities: Activity[];
  createdAt: string;
  /** Example data: removed with "Remove example data". */
  example?: boolean;
};

export type PortalStatus = 'active' | 'invited' | 'not_invited';

export type Client = {
  id: string;
  name: string;
  contactName: string;
  email: string | null;
  phone: string | null;
  city: string | null;
  /** ISO country code; IN bills GST by state. */
  country: string;
  currency: string;
  gstin: string | null;
  stateCode: string | null;
  notes: string;
  portal: PortalStatus;
  /** When the contact first opened the portal (for the welcome note). */
  portalVisitedAt: string | null;
  createdAt: string;
  activities: Activity[];
  /** Example data: removed with "Remove example data". */
  example?: boolean;
};

export type GateStatus = 'draft' | 'waiting' | 'approved' | 'changes';

export type GateDecision = {
  title: string;
  phase: string;
  decision: 'approved' | 'changes';
  by: string;
  comment: string | null;
  at: string;
};

export type Project = {
  id: string;
  name: string;
  clientId: string;
  lead: string;
  template: 'seven_phases' | 'blank';
  /** Index of the phase in progress. */
  phase: number;
  /** The budget's currency: the quote's when the project came from one, else the client's. */
  currency: string;
  /** What it was started from, so nothing is typed twice (M17). */
  quoteId: string | null;
  proposalId: string | null;
  /** What was agreed, copied from the signed proposal or the quote. */
  scope: { included: string[]; excluded: string[] } | null;
  budgetMinor: bigint;
  usedMinor: bigint;
  startOn: string;
  dueOn: string;
  gate: { title: string; status: GateStatus; approver: string; sentAt: string | null } | null;
  /** Client sign-offs so far, newest first. */
  gateHistory: GateDecision[];
  activities: Activity[];
  createdAt: string;
  /** Example data: removed with "Remove example data". */
  example?: boolean;
};

/** One part of a project's billing plan, copied from its quote's payment schedule. */
export type BillingItem = {
  id: string;
  projectId: string;
  quoteId: string;
  position: number;
  label: string;
  percentBp: number;
  due: ScheduleDue;
  currency: string;
  /** With GST: what this part's invoice comes to. */
  totalMinor: bigint;
  lines: BillingLine[];
  invoiceId: string | null;
  example?: boolean;
};

/** A part as the project shows it, with its state worked out (never stored). */
export type BillingRow = BillingItem & { state: BillingState; invoiceNumber: string | null };

export type PaymentMethod =
  'bank_transfer' | 'upi' | 'card' | 'net_banking' | 'cash' | 'wise' | 'paypal' | 'other';

export type Payment = {
  id: string;
  amountMinor: bigint;
  receivedOn: string;
  method: PaymentMethod;
  reference: string | null;
} & PaymentExtras;

export type Invoice = {
  id: string;
  /** Given when the invoice is issued; drafts have none. */
  number: string | null;
  clientId: string;
  projectId: string | null;
  quoteId: string | null;
  /** The part of a project's billing plan it bills; its lines are fixed then. */
  billingItemId: string | null;
  currency: string;
  issuedOn: string | null;
  dueOn: string;
  lines: InvoiceLineInput[];
  /** INR per unit of the invoice currency, for invoices outside India. */
  exchangeRate: string | null;
  payments: Payment[];
  /** Credit notes issued for it, oldest first. */
  creditNotes?: CreditNote[];
  /** The client says they’ve paid and nobody has answered yet. */
  claim?: Claim | null;
  /** Email reminders before and after the due date; on by default. */
  reminders: boolean;
  /** Reminders that went out, by their scheduled date. */
  remindersSent: { on: string; sentAt: string }[];
  /** The unguessable part of the pay link (the database keeps only its hash). */
  payToken: string;
  /** Cancelled after it was issued: it keeps its number, bills nothing and can't be paid. */
  cancelled?: boolean;
  createdAt: string;
  /** Example data: removed with "Remove example data". */
  example?: boolean;
};

export type WorkspaceSettings = {
  name: string;
  gstin: string | null;
  stateCode: string | null;
  lutArn: string | null;
  invoicePrefix: string;
  paymentTermsDays: number;
  /** What the agency offers: shown on proposals and the enquiry form. */
  services: string[];
  notificationPrefs: Record<NotificationCategory, { inApp: boolean; email: boolean }>;
  /** The setup checklist was hidden; Help brings it back. */
  onboardingDismissed: boolean;
  plan: Plan;
  /** Printed under the name on invoices and quotes. */
  address: string | null;
  bank: {
    accountName: string | null;
    accountNumber: string | null;
    ifsc: string | null;
    swift: string | null;
  };
  /** name@bank: puts a UPI QR code with the amount due on rupee invoices. */
  upiId: string | null;
  invoiceFooter: string;
  /** Hex colour for the portal and PDFs; used only when white text on it reaches 4.5:1. */
  brandColour: string | null;
  /**
   * The logo. In example mode it is kept as a data URL; with storage it moves to the
   * `logos` bucket and this holds a signed URL.
   */
  logo: { url: string; name: string } | null;
};

export type Member = {
  id: string;
  name: string;
  email: string;
  role: Role;
  /** What they do, shown under their name: "Designer". */
  title: string;
  joinedAt: string;
};

export type Invitation = {
  id: string;
  email: string;
  role: Role;
  /** The unguessable part of the invite link (the database keeps only its hash). */
  token: string;
  invitedBy: string;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  acceptedAt: string | null;
};

export type DailyUpdate = {
  id: string;
  member: string;
  /** IST date. */
  on: string;
  done: string;
  next: string;
  blockers: string;
  at: string;
};

/** Who did what, when and from where (PRD E0.5). */
export type AuditEntry = {
  id: string;
  at: string;
  actor: string;
  /** "member.invited", "invoice.issued" … */
  action: string;
  /** What it was done to: "OSS/26-27/017", "meera@onestop.in". */
  subject: string;
  detail: string;
  ip: string | null;
};

/** Notification categories and their defaults (defaults-and-content.md §7, decision D-040). */
export type NotificationCategory =
  | 'enquiry'
  | 'proposal_viewed'
  | 'proposal_decided'
  | 'proposal_question'
  | 'gate_decided'
  | 'task_mentioned'
  | 'payment_received'
  | 'payment_claimed'
  | 'message';

export const NOTIFICATION_CATEGORIES: {
  id: NotificationCategory;
  name: string;
  inApp: boolean;
  email: boolean;
}[] = [
  { id: 'enquiry', name: 'New lead from the enquiry form', inApp: true, email: true },
  { id: 'proposal_viewed', name: 'Proposal viewed', inApp: true, email: false },
  { id: 'proposal_decided', name: 'Proposal signed or declined', inApp: true, email: true },
  { id: 'proposal_question', name: 'Question about a proposal', inApp: true, email: true },
  { id: 'gate_decided', name: 'Client approved or asked for changes', inApp: true, email: true },
  { id: 'task_mentioned', name: 'Mentioned in a task', inApp: true, email: false },
  { id: 'payment_received', name: 'Payment received', inApp: true, email: true },
  { id: 'payment_claimed', name: 'A client says they’ve paid', inApp: true, email: true },
  { id: 'message', name: 'New message from a client', inApp: true, email: true },
];

export type Notification = {
  id: string;
  category: NotificationCategory;
  title: string;
  detail: string;
  href: string;
  at: string;
  read: boolean;
  example?: boolean;
};

export type Message = {
  id: string;
  projectId: string;
  who: string;
  fromClient: boolean;
  text: string;
  at: string;
  example?: boolean;
};

export type TaskStatus = 'todo' | 'in_progress' | 'in_review' | 'done';
export type TaskPriority = 'low' | 'normal' | 'high';

export const TASK_STATUSES: { id: TaskStatus; name: string }[] = [
  { id: 'todo', name: 'To do' },
  { id: 'in_progress', name: 'In progress' },
  { id: 'in_review', name: 'In review' },
  { id: 'done', name: 'Done' },
];

export const TASK_PRIORITIES: { id: TaskPriority; name: string }[] = [
  { id: 'low', name: 'Low' },
  { id: 'normal', name: 'Normal' },
  { id: 'high', name: 'High' },
];

export type Comment = { id: string; who: string; text: string; at: string };

export type Task = {
  id: string;
  title: string;
  projectId: string;
  /** The phase name it belongs to, if any. */
  phase: string | null;
  assignee: string;
  dueOn: string | null;
  priority: TaskPriority;
  status: TaskStatus;
  description: string;
  subtasks: { id: string; title: string; done: boolean }[];
  comments: Comment[];
  createdAt: string;
  /** Example data: removed with "Remove example data". */
  example?: boolean;
};

export type Quote = {
  id: string;
  number: string;
  /** Who it's for: a lead, a client, or both once the lead is won. */
  leadId: string | null;
  clientId: string | null;
  recipient: string;
  /** Where the client is, for GST: ISO country and, in India, the state code. */
  country: string;
  stateCode: string | null;
  currency: string;
  validUntil: string;
  lines: InvoiceLineInput[];
  discountMinor: bigint;
  /** How it's paid, in parts; null on quotes made before schedules. */
  schedule: PaymentSchedule | null;
  createdAt: string;
  /** Example data: removed with "Remove example data". */
  example?: boolean;
};

export type ProposalStatus = 'draft' | 'sent' | 'viewed' | 'accepted' | 'declined';

export type Signature = {
  name: string;
  email: string;
  /** ISO timestamp. */
  at: string;
  ip: string;
  /** How the signer proved it was them. */
  method: 'email_code';
  userAgent: string | null;
  /** SHA-256 of the exact proposal and quote they accepted (proposalHash). */
  documentHash: string;
};

export type Proposal = {
  id: string;
  quoteId: string;
  title: string;
  /** The client's email: where the link and the signing code go. */
  email: string | null;
  status: ProposalStatus;
  blocks: ProposalBlock[];
  /** The unguessable part of the public link. */
  token: string;
  views: number;
  lastViewedAt: string | null;
  sentAt: string | null;
  validUntil: string;
  signature: Signature | null;
  declineReason: string | null;
  /** The signing code waiting to be entered, with when it stops working. */
  pendingCode: { code: string; expiresAt: string; tries: number } | null;
  activities: Activity[];
  createdAt: string;
  /** Example data: removed with "Remove example data". */
  example?: boolean;
};
