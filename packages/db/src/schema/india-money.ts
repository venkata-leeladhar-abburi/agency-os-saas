import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  date,
  index,
  integer,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { v7 as uuidv7 } from 'uuid';
import { authUsers, workspaces } from './accounts';
import { clients } from './clients';
import { invoiceItems, invoices, invoiceTypeEnum, paymentMethodEnum, payments } from './money';

const id = () =>
  uuid('id')
    .primaryKey()
    .$defaultFn(() => uuidv7());
const workspaceId = () =>
  uuid('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' });
const invoiceId = () =>
  uuid('invoice_id')
    .notNull()
    .references(() => invoices.id, { onDelete: 'restrict' });
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const minor = (name: string) =>
  bigint(name, { mode: 'bigint' })
    .notNull()
    .default(sql`0`);

export const tdsCertificateStatusEnum = pgEnum('tds_certificate_status', ['waiting', 'received']);
export const claimStatusEnum = pgEnum('payment_claim_status', ['open', 'confirmed', 'dismissed']);
export const claimSourceEnum = pgEnum('payment_claim_source', ['pay_link', 'portal']);

/** The certificate a client owes for tax they deducted: one for each payment with TDS. */
export const tdsCertificates = pgTable(
  'tds_certificates',
  {
    id: id(),
    workspaceId: workspaceId(),
    invoiceId: invoiceId(),
    paymentId: uuid('payment_id')
      .notNull()
      .references(() => payments.id, { onDelete: 'restrict' }),
    clientId: uuid('client_id')
      .notNull()
      .references(() => clients.id, { onDelete: 'restrict' }),
    /** The financial year and its quarter (1 is April to June), from the date received. */
    financialYear: text('financial_year').notNull(),
    quarter: integer('quarter').notNull(),
    section: text('section').notNull(),
    amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
    status: tdsCertificateStatusEnum('status').notNull().default('waiting'),
    receivedOn: date('received_on'),
    /** Waits for Storage (M21). */
    filePath: text('file_path'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('tds_certificates_payment_key').on(t.paymentId),
    index('tds_certificates_status_idx').on(t.workspaceId, t.status),
    index('tds_certificates_invoice_idx').on(t.invoiceId),
  ],
);

/** A receipt for money received, numbered R/26-27/001. Never changed once made. */
export const receipts = pgTable(
  'receipts',
  {
    id: id(),
    workspaceId: workspaceId(),
    invoiceId: invoiceId(),
    paymentId: uuid('payment_id')
      .notNull()
      .references(() => payments.id, { onDelete: 'restrict' }),
    /** Set by the database when the receipt is made. */
    number: text('number').notNull(),
    financialYear: text('financial_year').notNull(),
    issueOn: date('issue_on').notNull(),
    createdBy: uuid('created_by').references(() => authUsers.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('receipts_number_key').on(t.workspaceId, t.number),
    uniqueIndex('receipts_payment_key').on(t.paymentId),
    index('receipts_invoice_idx').on(t.invoiceId),
  ],
);

/** "I've paid", from the pay page or the portal. Not a payment until someone confirms it. */
export const paymentClaims = pgTable(
  'payment_claims',
  {
    id: id(),
    workspaceId: workspaceId(),
    invoiceId: invoiceId(),
    amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
    currency: char('currency', { length: 3 }).notNull(),
    paidOn: date('paid_on').notNull(),
    method: paymentMethodEnum('method').notNull(),
    /** The bank's or UPI app's reference number. */
    reference: text('reference'),
    /** Waits for Storage (M21). */
    proofPath: text('proof_path'),
    source: claimSourceEnum('source').notNull(),
    submittedBy: uuid('submitted_by').references(() => authUsers.id, { onDelete: 'set null' }),
    status: claimStatusEnum('status').notNull().default('open'),
    paymentId: uuid('payment_id').references(() => payments.id, { onDelete: 'restrict' }),
    decidedBy: uuid('decided_by').references(() => authUsers.id, { onDelete: 'set null' }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('payment_claims_open_key')
      .on(t.invoiceId)
      .where(sql`${t.status} = 'open'`),
    index('payment_claims_status_idx').on(t.workspaceId, t.status),
  ],
);

/** Takes something off one issued invoice, with its GST. Never changed once issued. */
export const creditNotes = pgTable(
  'credit_notes',
  {
    id: id(),
    workspaceId: workspaceId(),
    invoiceId: invoiceId(),
    clientId: uuid('client_id')
      .notNull()
      .references(() => clients.id, { onDelete: 'restrict' }),
    /** CN/26-27/001. Set by the database with everything down to the exchange rate. */
    number: text('number').notNull(),
    financialYear: text('financial_year').notNull(),
    /** The tax treatment, copied from the invoice. */
    type: invoiceTypeEnum('type').notNull(),
    supplierStateCode: char('supplier_state_code', { length: 2 }),
    placeOfSupplyCode: char('place_of_supply_code', { length: 2 }),
    exportCountry: char('export_country', { length: 2 }),
    hasLut: boolean('has_lut').notNull().default(false),
    lutArn: text('lut_arn'),
    currency: char('currency', { length: 3 }).notNull(),
    exchangeRate: numeric('exchange_rate', { precision: 18, scale: 8 }),
    baseCurrency: char('base_currency', { length: 3 }).notNull(),
    issueOn: date('issue_on').notNull(),
    reason: text('reason').notNull(),
    subtotalMinor: minor('subtotal_minor'),
    cgstMinor: minor('cgst_minor'),
    sgstMinor: minor('sgst_minor'),
    igstMinor: minor('igst_minor'),
    roundOffMinor: minor('round_off_minor'),
    totalMinor: minor('total_minor'),
    createdBy: uuid('created_by').references(() => authUsers.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('credit_notes_number_key').on(t.workspaceId, t.number),
    index('credit_notes_invoice_idx').on(t.invoiceId),
    index('credit_notes_issue_idx').on(t.workspaceId, t.issueOn),
  ],
);

/** What a credit note takes off each line of its invoice. */
export const creditNoteItems = pgTable(
  'credit_note_items',
  {
    id: id(),
    workspaceId: workspaceId(),
    creditNoteId: uuid('credit_note_id')
      .notNull()
      .references(() => creditNotes.id, { onDelete: 'restrict' }),
    invoiceItemId: uuid('invoice_item_id')
      .notNull()
      .references(() => invoiceItems.id, { onDelete: 'restrict' }),
    position: integer('position').notNull(),
    description: text('description').notNull(),
    sacCode: text('sac_code'),
    taxRateBp: integer('tax_rate_bp').notNull(),
    taxableMinor: minor('taxable_minor'),
    cgstMinor: minor('cgst_minor'),
    sgstMinor: minor('sgst_minor'),
    igstMinor: minor('igst_minor'),
    amountMinor: minor('amount_minor'),
  },
  (t) => [
    uniqueIndex('credit_note_items_line_key').on(t.creditNoteId, t.invoiceItemId),
    index('credit_note_items_line_idx').on(t.invoiceItemId),
  ],
);
