// Form checks for the workspace screens. Pure: they take the submitted fields and return either
// clean values or one message per field that says how to fix it (content-style.md).
import {
  applySettlement,
  calculateQuote,
  checkSchedule,
  checkUpiId,
  divRoundHalfUp,
  emptyParts,
  isTdsRate,
  MAX_CLAIM_REFERENCE,
  MAX_CREDIT_REASON,
  parseDecimal,
  parseHexColour,
  DEFAULT_SERVICES,
  formatMoney,
  LEAD_SOURCES,
  LOST_REASONS,
  MAX_SCHEDULE_PARTS,
  parseMoney,
  SEVEN_PHASES,
  splitQuote,
  tdsRate,
  validateGstin,
  validateInvoicePrefix,
  type InvoiceLineInput,
  type LeadSource,
  type LostReason,
  type PaymentSchedule,
  type ScheduleDue,
} from '@agency-os/core';
import { isEmail, normaliseIndianPhone } from './auth/helpers';
import type { ClaimInput } from './data/money-types';
import type { PaymentMethod } from './data/types';

export type Fields = Record<string, string>;
export type Errors<K extends string = string> = Partial<Record<K, string>>;
export type Checked<T, K extends string = string> =
  { ok: true; value: T } | { ok: false; errors: Errors<K> };

/** FormData to plain strings (the last value wins; checkboxes give "on"). */
export function fields(form: FormData): Fields {
  // Next adds its own "$ACTION_…" fields to server action forms; they aren't the user's.
  // Object.fromEntries makes own properties, so a field named "__proto__" can't reach the
  // prototype. The last value of a repeated field wins.
  return Object.fromEntries(
    [...form.entries()].filter(
      (e): e is [string, string] => typeof e[1] === 'string' && !e[0].startsWith('$ACTION'),
    ),
  );
}

const text = (f: Fields, key: string) => (f[key] ?? '').trim();
const optional = (f: Fields, key: string) => text(f, key) || null;

/** A typed amount in minor units: null when it isn't a number, 0 when empty. */
export function parseAmount(input: string, currency: string): bigint | null {
  return money(input, currency);
}

function money(input: string, currency: string): bigint | null {
  if (!input) return 0n;
  // A currency sign or "Rs." may come first; from the first digit or minus on, only digits,
  // commas and one decimal point. Split in two so the check stays linear (no regex backtracking).
  const s = input.trim();
  let start = s.search(/[\d-]/);
  // A dot just before the number is a decimal point (".5", "₹.5"), unless it ends "Rs.".
  if (start > 0 && s[start - 1] === '.' && !/[a-z]/i.test(s[start - 2] ?? '')) start--;
  const amount = start < 0 ? '' : s.slice(start);
  if (!/^-?[\d,]*(\.\d*)?$/.test(amount)) return null;
  try {
    // Parse from the first digit, so the dot in "Rs." isn't read as a decimal point.
    // ".5" is 0.5: give the decimal a leading zero for the parser.
    return parseMoney(amount.replace(/^(-?)\./, '$10.'), currency);
  } catch {
    return null;
  }
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

// ---------- Leads ----------

export type LeadInput = {
  name: string;
  company: string | null;
  email: string | null;
  phone: string | null;
  source: LeadSource;
  service: string;
  valueMinor: bigint;
  followUpOn: string | null;
  notes: string;
};

export function checkLead(f: Fields): Checked<LeadInput> {
  const errors: Errors = {};
  const name = text(f, 'name');
  if (!name) errors.name = 'Add a name so you can find this lead.';

  const contact = text(f, 'contact');
  let email: string | null = null;
  let phone: string | null = null;
  if (!contact) errors.contact = 'Add a phone number or an email.';
  else if (contact.includes('@')) {
    if (isEmail(contact)) email = contact.toLowerCase();
    else errors.contact = 'That email looks incomplete. It should look like name@company.in.';
  } else {
    phone = normaliseIndianPhone(contact) ?? (/^\+\d[\d\s-]{6,}$/.test(contact) ? contact : null);
    if (!phone) errors.contact = 'Enter a 10-digit mobile number, or a number starting with +.';
  }

  const source = text(f, 'source') as LeadSource;
  if (!LEAD_SOURCES.includes(source)) errors.source = 'Pick where this lead came from.';
  const service = text(f, 'service');
  if (!(DEFAULT_SERVICES as readonly string[]).includes(service))
    errors.service = 'Pick a service.';

  const valueMinor = money(text(f, 'value'), 'INR');
  if (valueMinor === null || valueMinor < 0n)
    errors.value = 'Enter the value in rupees, like 80,000.';

  const followUpOn = optional(f, 'followUpOn');
  if (followUpOn && !ISO_DATE.test(followUpOn)) errors.followUpOn = 'Pick a date.';

  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      name,
      company: optional(f, 'company'),
      email,
      phone,
      source,
      service,
      valueMinor: valueMinor!,
      followUpOn,
      notes: text(f, 'notes'),
    },
  };
}

export function checkLostReason(f: Fields): Checked<{ reason: LostReason; note: string }> {
  const reason = text(f, 'reason') as LostReason;
  if (!LOST_REASONS.includes(reason)) return { ok: false, errors: { reason: 'Pick a reason.' } };
  return { ok: true, value: { reason, note: text(f, 'note') } };
}

export function checkNote(f: Fields): Checked<{ note: string }> {
  const note = text(f, 'note');
  if (!note) return { ok: false, errors: { note: 'Write a note first.' } };
  if (note.length > 2000)
    return { ok: false, errors: { note: 'Keep notes under 2,000 characters.' } };
  return { ok: true, value: { note } };
}

// ---------- Clients ----------

export const CLIENT_COUNTRIES = [
  { value: 'IN', label: 'India', currency: 'INR' },
  { value: 'US', label: 'United States', currency: 'USD' },
  { value: 'GB', label: 'United Kingdom', currency: 'GBP' },
  { value: 'AE', label: 'United Arab Emirates', currency: 'AED' },
  { value: 'SG', label: 'Singapore', currency: 'SGD' },
  { value: 'AU', label: 'Australia', currency: 'AUD' },
  { value: 'CA', label: 'Canada', currency: 'CAD' },
] as const;

export type ClientInput = {
  name: string;
  contactName: string;
  email: string | null;
  phone: string | null;
  city: string | null;
  country: string;
  currency: string;
  gstin: string | null;
  stateCode: string | null;
  notes: string;
};

export function checkClient(f: Fields): Checked<ClientInput> {
  const errors: Errors = {};
  const name = text(f, 'name');
  if (!name) errors.name = 'Add the client’s business or person name.';
  const contactName = text(f, 'contactName');
  if (!contactName) errors.contactName = 'Add who you talk to at this client.';

  const email = optional(f, 'email');
  if (email && !isEmail(email))
    errors.email = 'That email looks incomplete. It should look like name@company.in.';
  const phone = optional(f, 'phone');

  const country = CLIENT_COUNTRIES.find((c) => c.value === text(f, 'country'));
  if (!country) errors.country = 'Pick a country.';

  let gstin: string | null = null;
  let stateCode: string | null = null;
  const rawGstin = text(f, 'gstin');
  if (rawGstin) {
    if (country?.value !== 'IN')
      errors.gstin = 'Only clients in India have a GSTIN. Clear this field.';
    else {
      const result = validateGstin(rawGstin);
      if (result.ok) {
        gstin = result.gstin;
        stateCode = result.stateCode;
      } else errors.gstin = result.error;
    }
  }
  if (!stateCode && country?.value === 'IN') {
    const code = text(f, 'stateCode');
    if (code && !/^\d{2}$/.test(code)) errors.stateCode = 'Use the two-digit state code, like 29.';
    stateCode = code || null;
  }

  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      name,
      contactName,
      email: email?.toLowerCase() ?? null,
      phone: phone ? (normaliseIndianPhone(phone) ?? phone) : null,
      city: optional(f, 'city'),
      country: country!.value,
      currency: country!.currency,
      gstin,
      stateCode,
      notes: text(f, 'notes'),
    },
  };
}

// ---------- Projects ----------

export type ProjectInput = {
  name: string;
  clientId: string;
  template: 'seven_phases' | 'blank';
  lead: string;
  budgetMinor: bigint;
  startOn: string;
  dueOn: string;
  /**
   * What it is started from (set by the action, never read from the form): the client, currency,
   * scope and billing plan then come from there.
   */
  quoteId?: string;
  proposalId?: string;
};

export function checkProject(
  f: Fields,
  clientIds: string[],
  people: string[],
  currency = 'INR',
): Checked<ProjectInput> {
  const errors: Errors = {};
  const name = text(f, 'name');
  if (!name) errors.name = 'Give the project a name.';
  const clientId = text(f, 'clientId');
  if (!clientIds.includes(clientId)) errors.clientId = 'Pick a client.';
  const template = text(f, 'template');
  if (template !== 'seven_phases' && template !== 'blank') errors.template = 'Pick a template.';
  const lead = text(f, 'lead');
  if (!people.includes(lead)) errors.lead = 'Pick who leads the project.';
  const budgetMinor = money(text(f, 'budget'), currency);
  if (budgetMinor === null || budgetMinor < 0n)
    errors.budget =
      currency === 'INR'
        ? 'Enter the budget in rupees, like 80,000.'
        : 'Enter the budget as an amount, like 8,000.';
  const startOn = text(f, 'startOn');
  const dueOn = text(f, 'dueOn');
  if (!ISO_DATE.test(startOn)) errors.startOn = 'Pick a start date.';
  if (!ISO_DATE.test(dueOn)) errors.dueOn = 'Pick a due date.';
  else if (ISO_DATE.test(startOn) && dueOn < startOn)
    errors.dueOn = 'The due date is before the start. Pick a later date.';

  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      name,
      clientId,
      template: template as ProjectInput['template'],
      lead,
      budgetMinor: budgetMinor!,
      startOn,
      dueOn,
    },
  };
}

// ---------- Invoices ----------

/** One line as the invoice editor sends it: strings, as typed. */
export type LineFields = { description: string; sac: string; quantity: string; rate: string };

export type InvoiceInput = {
  clientId: string;
  currency: string;
  dueOn: string;
  exchangeRate: string | null;
  lines: InvoiceLineInput[];
  issue: boolean;
  /** Email reminders around the due date (on unless unticked). */
  reminders: boolean;
  /** The quote it bills, when no project does (set by the action, never read from the form). */
  quoteId?: string;
};

export function checkLines(
  raw: LineFields[],
  currency: string,
): { lines: InvoiceLineInput[]; errors: Record<number, Errors> } {
  const lines: InvoiceLineInput[] = [];
  const errors: Record<number, Errors> = {};
  raw.forEach((line, i) => {
    const e: Errors = {};
    const description = line.description.trim();
    if (!description) e.description = 'Describe the work.';
    const quantity = line.quantity.trim();
    if (!/^\d+(\.\d{1,3})?$/.test(quantity) || Number(quantity) <= 0)
      e.quantity = 'Use a number above 0.';
    const rateMinor = money(line.rate.trim(), currency);
    if (rateMinor === null || rateMinor <= 0n || !line.rate.trim()) e.rate = 'Enter the rate.';
    const sac = line.sac.trim();
    if (sac && !/^\d{4,8}$/.test(sac)) e.sac = 'SAC codes have 4 to 8 digits.';
    if (Object.keys(e).length) errors[i] = e;
    else
      lines.push({
        description,
        sac: sac || undefined,
        quantity,
        rateMinor: rateMinor!,
        taxRateBp: 1800,
      });
  });
  return { lines, errors };
}

/** The due date and exchange rate: all that's asked for when an invoice's lines are fixed. */
export function checkInvoiceDates(
  f: Fields,
  currency: string,
): Checked<Pick<InvoiceInput, 'dueOn' | 'exchangeRate' | 'issue' | 'reminders'>> {
  const errors: Errors = {};
  const dueOn = text(f, 'dueOn');
  if (!ISO_DATE.test(dueOn)) errors.dueOn = 'Pick a due date.';
  let exchangeRate: string | null = null;
  if (currency !== 'INR') {
    exchangeRate = text(f, 'exchangeRate');
    if (!/^\d+(\.\d{1,8})?$/.test(exchangeRate) || Number(exchangeRate) <= 0) {
      errors.exchangeRate = `Enter how many rupees one ${currency} is on the invoice date, like 84.20.`;
    }
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: { dueOn, exchangeRate, issue: f.intent === 'issue', reminders: f.reminders === 'on' },
  };
}

export function checkInvoice(
  f: Fields,
  clients: { id: string; currency: string; country: string }[],
): Checked<InvoiceInput> & { lineErrors?: Record<number, Errors> } {
  const errors: Errors = {};
  const client = clients.find((c) => c.id === text(f, 'clientId'));
  if (!client) errors.clientId = 'Pick a client.';
  const currency = client?.currency ?? 'INR';
  const dates = checkInvoiceDates(f, currency);
  if (!dates.ok) Object.assign(errors, dates.errors);

  let raw: LineFields[] = [];
  try {
    raw = JSON.parse(f.lines ?? '[]') as LineFields[];
  } catch {
    raw = [];
  }
  if (raw.length === 0) errors.lines = 'Add at least one line.';
  const { lines, errors: lineErrors } = checkLines(raw, currency);
  if (Object.keys(lineErrors).length) errors.lines = 'Fix the lines marked below.';

  if (!dates.ok || Object.keys(errors).length) return { ok: false, errors, lineErrors };
  return { ok: true, value: { clientId: client!.id, currency, lines, ...dates.value } };
}

export const PAYMENT_METHODS: { value: PaymentMethod; label: string }[] = [
  { value: 'bank_transfer', label: 'Bank transfer' },
  { value: 'upi', label: 'UPI' },
  { value: 'card', label: 'Card' },
  { value: 'net_banking', label: 'Net banking' },
  { value: 'cash', label: 'Cash' },
  { value: 'wise', label: 'Wise' },
  { value: 'paypal', label: 'PayPal' },
  { value: 'other', label: 'Other' },
];

export type PaymentInput = {
  amountMinor: bigint;
  receivedOn: string;
  method: PaymentMethod;
  reference: string | null;
  /** Tax the client deducted from it, and the section of the Act they used. */
  tdsMinor?: bigint;
  tdsSection?: string | null;
  status: 'paid' | 'partially_paid';
};

export type PayableInvoice = {
  currency: string;
  totalMinor: bigint;
  paidMinor: bigint;
  tdsMinor?: bigint;
  creditedMinor?: bigint;
  /** The invoice before GST: TDS is never more than this. */
  subtotalMinor?: bigint;
  /** The client is in India and the invoice is in rupees. */
  tdsApplies?: boolean;
};

export function checkPayment(
  f: Fields,
  invoice: PayableInvoice,
  today: string,
): Checked<PaymentInput> {
  const errors: Errors = {};
  const deducted = f.tds === 'on' && Boolean(invoice.tdsApplies);
  const amountMinor = money(text(f, 'amount'), invoice.currency);
  const tdsMinor = deducted ? money(text(f, 'tdsAmount'), invoice.currency) : 0n;
  let status: PaymentInput['status'] = 'partially_paid';
  let tdsSection: string | null = null;
  if (deducted) {
    const rate = text(f, 'tdsRate');
    if (isTdsRate(rate)) tdsSection = tdsRate(rate).section;
    else errors.tdsRate = 'Pick what the client deducted it for.';
    if (tdsMinor === null || tdsMinor <= 0n) errors.tdsAmount = 'Enter the TDS amount.';
    else if (
      invoice.subtotalMinor !== undefined &&
      tdsMinor + (invoice.tdsMinor ?? 0n) > invoice.subtotalMinor
    )
      errors.tdsAmount = 'The TDS is more than the invoice’s value before GST. Check the amount.';
  }
  if (amountMinor === null || !text(f, 'amount')) errors.amount = 'Enter the amount received.';
  else if (tdsMinor !== null && !errors.tdsAmount) {
    const result = applySettlement(
      {
        totalMinor: invoice.totalMinor,
        receivedMinor: invoice.paidMinor,
        tdsMinor: invoice.tdsMinor,
        creditedMinor: invoice.creditedMinor,
      },
      { receivedMinor: amountMinor, tdsMinor },
      (m) => formatMoney(m, invoice.currency),
    );
    if (result.ok) status = result.status;
    else errors.amount = result.error;
  }
  const receivedOn = text(f, 'receivedOn');
  if (!ISO_DATE.test(receivedOn)) errors.receivedOn = 'Pick the date the money came in.';
  else if (receivedOn > today)
    errors.receivedOn = 'That date is in the future. Pick today or earlier.';
  const method = text(f, 'method') as PaymentMethod;
  if (!PAYMENT_METHODS.some((m) => m.value === method)) errors.method = 'Pick how it was paid.';

  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      amountMinor: amountMinor!,
      receivedOn,
      method,
      reference: optional(f, 'reference'),
      tdsMinor: tdsMinor!,
      tdsSection,
      status,
    },
  };
}

/** How a client may say they paid: what reaches the agency without a payment page. */
export const CLAIM_METHODS = PAYMENT_METHODS.filter((m) => m.value !== 'cash');

/** "I've paid", from the client. */
export function checkClaim(
  f: Fields,
  invoice: { currency: string; dueMinor: bigint },
  today: string,
): Checked<ClaimInput> {
  const errors: Errors = {};
  const amountMinor = money(text(f, 'amount'), invoice.currency);
  if (!text(f, 'amount') || amountMinor === null || amountMinor <= 0n)
    errors.amount = 'Enter the amount you paid.';
  else if (amountMinor > invoice.dueMinor)
    errors.amount = `This is more than the amount due (${formatMoney(invoice.dueMinor, invoice.currency)}).`;
  const paidOn = text(f, 'paidOn');
  if (!ISO_DATE.test(paidOn)) errors.paidOn = 'Pick the day you paid.';
  else if (paidOn > today) errors.paidOn = 'That date is in the future. Pick today or earlier.';
  const method = text(f, 'method') as PaymentMethod;
  if (!CLAIM_METHODS.some((m) => m.value === method)) errors.method = 'Pick how you paid.';
  const reference = optional(f, 'reference');
  if (reference && reference.length > MAX_CLAIM_REFERENCE)
    errors.reference = `Keep the reference under ${MAX_CLAIM_REFERENCE} characters.`;
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: { amountMinor: amountMinor!, paidOn, method, reference } };
}

/** A credit note: an amount before GST for each line of the invoice, and why. */
export function checkCreditNote(
  f: Fields,
  lines: { left: bigint }[],
  currency: string,
): Checked<{ taxable: bigint[]; reason: string }> {
  const errors: Errors = {};
  const taxable = lines.map(({ left }, i) => {
    const amount = money(text(f, `line-${i}`), currency);
    if (amount === null || amount < 0n) errors[`line-${i}`] = 'Enter an amount, or leave it empty.';
    else if (amount > left)
      errors[`line-${i}`] = `Only ${formatMoney(left, currency)} is left on this line.`;
    return amount ?? 0n;
  });
  if (!Object.keys(errors).length && taxable.every((t) => t === 0n))
    errors['line-0'] = 'Enter the amount to take off.';
  const reason = text(f, 'reason');
  if (!reason || reason.length > MAX_CREDIT_REASON)
    errors.reason = `Say why you’re issuing it, in under ${MAX_CREDIT_REASON} characters.`;
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: { taxable, reason } };
}

// ---------- Settings ----------

export type SettingsInput = {
  name: string;
  gstin: string | null;
  stateCode: string | null;
  lutArn: string | null;
  invoicePrefix: string;
  paymentTermsDays: number;
  services: string[];
  address: string | null;
  bank: BankDetails;
  upiId: string | null;
  invoiceFooter: string;
};

export type BankDetails = {
  accountName: string | null;
  accountNumber: string | null;
  ifsc: string | null;
  swift: string | null;
};

export const DEFAULT_INVOICE_FOOTER = 'Thank you for your business.';

/** `services` are the ticked boxes (FormData.getAll), since a field can repeat. */
export function checkSettings(f: Fields, services: string[] = []): Checked<SettingsInput> {
  const errors: Errors = {};
  const offered = services.filter((x) => (DEFAULT_SERVICES as readonly string[]).includes(x));
  const name = text(f, 'name');
  if (name.length < 2) errors.name = 'Give your workspace a name of at least 2 letters.';
  let gstin: string | null = null;
  let stateCode: string | null = null;
  if (text(f, 'gstin')) {
    const result = validateGstin(text(f, 'gstin'));
    if (result.ok) {
      gstin = result.gstin;
      stateCode = result.stateCode;
    } else errors.gstin = result.error;
  }
  const lutArn = optional(f, 'lutArn');
  if (lutArn && !/^[A-Z0-9]{15}$/i.test(lutArn))
    errors.lutArn = 'A LUT ARN has 15 letters and numbers.';
  const invoicePrefix = text(f, 'invoicePrefix');
  const prefix = validateInvoicePrefix(invoicePrefix);
  if (!invoicePrefix) errors.invoicePrefix = 'Add a prefix, like OSS.';
  else if (!prefix.ok) errors.invoicePrefix = prefix.error;
  const terms = Number(text(f, 'paymentTermsDays'));
  if (!Number.isInteger(terms) || terms < 0 || terms > 120)
    errors.paymentTermsDays = 'Use a whole number of days from 0 to 120.';
  const address = optional(f, 'address');
  if (address && address.length > 300) errors.address = 'Keep the address under 300 characters.';
  const bank: BankDetails = {
    accountName: optional(f, 'accountName'),
    accountNumber: optional(f, 'accountNumber')?.replace(/\s/g, '') ?? null,
    ifsc: optional(f, 'ifsc')?.toUpperCase() ?? null,
    swift: optional(f, 'swift')?.replace(/\s/g, '').toUpperCase() ?? null,
  };
  if (bank.accountNumber && !/^\d{9,18}$/.test(bank.accountNumber))
    errors.accountNumber = 'An account number has 9 to 18 digits.';
  if (bank.ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(bank.ifsc))
    errors.ifsc = 'An IFSC has 11 characters, like ABCD0123456. It’s on your cheque book.';
  if (bank.swift && !/^[A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?$/.test(bank.swift))
    errors.swift = 'A SWIFT code has 8 or 11 letters and numbers.';
  if (bank.accountNumber && !bank.ifsc && !errors.ifsc)
    errors.ifsc = 'Add the IFSC so clients in India can pay into this account.';
  if ((bank.accountNumber || bank.ifsc) && !bank.accountName)
    errors.accountName = 'Add the name on the account.';
  let upiId: string | null = null;
  if (text(f, 'upiId')) {
    const result = checkUpiId(text(f, 'upiId'));
    if (result.ok) upiId = result.upiId;
    else errors.upiId = result.error;
  }
  const invoiceFooter = text(f, 'invoiceFooter') || DEFAULT_INVOICE_FOOTER;
  if (invoiceFooter.length > 300) errors.invoiceFooter = 'Keep the footer under 300 characters.';
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      name,
      gstin,
      stateCode,
      lutArn: lutArn?.toUpperCase() ?? null,
      invoicePrefix: invoicePrefix.toUpperCase(),
      paymentTermsDays: terms,
      services: [...new Set(offered)],
      address,
      bank,
      upiId,
      invoiceFooter,
    },
  };
}

// ---------- Branding ----------

export type BrandingInput = { brandColour: string | null };

export function checkBranding(f: Fields): Checked<BrandingInput> {
  const typed = text(f, 'brandColour');
  if (!typed) return { ok: true, value: { brandColour: null } };
  const brandColour = parseHexColour(typed);
  if (!brandColour)
    return {
      ok: false,
      errors: { brandColour: 'Use a hex colour with 6 digits, like #0F766E.' },
    };
  return { ok: true, value: { brandColour } };
}

export const LOGO_MAX_BYTES = 500 * 1024;

/** A PNG or JPEG logo, checked by its first bytes rather than its name. */
export async function checkLogo(
  file: File,
): Promise<Checked<{ dataUrl: string; name: string }, 'logo'>> {
  if (file.size > LOGO_MAX_BYTES)
    return { ok: false, errors: { logo: 'Use a logo under 500 KB. Export it at 512 px wide.' } };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const png = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (!png && !jpeg) return { ok: false, errors: { logo: 'Use a PNG or JPEG file.' } };
  const type = png ? 'image/png' : 'image/jpeg';
  return {
    ok: true,
    value: {
      dataUrl: `data:${type};base64,${Buffer.from(bytes).toString('base64')}`,
      name: file.name.slice(0, 120),
    },
  };
}

// ---------- Tasks ----------

export type TaskInput = {
  title: string;
  projectId: string;
  phase: string | null;
  assignee: string;
  dueOn: string | null;
  priority: 'low' | 'normal' | 'high';
  status: 'todo' | 'in_progress' | 'in_review' | 'done';
  description: string;
};

const TASK_STATUS_IDS = ['todo', 'in_progress', 'in_review', 'done'] as const;
const TASK_PRIORITY_IDS = ['low', 'normal', 'high'] as const;

export function checkTask(f: Fields, projectIds: string[], people: string[]): Checked<TaskInput> {
  const errors: Errors = {};
  const title = text(f, 'title');
  if (!title) errors.title = 'Say what needs doing, like “Homepage hero copy”.';
  else if (title.length > 200) errors.title = 'Keep the title under 200 characters.';
  const projectId = text(f, 'projectId');
  if (!projectIds.includes(projectId)) errors.projectId = 'Pick a project.';
  const assignee = text(f, 'assignee');
  if (!people.includes(assignee)) errors.assignee = 'Pick who does it.';
  const dueOn = optional(f, 'dueOn');
  if (dueOn && !ISO_DATE.test(dueOn)) errors.dueOn = 'Pick a date.';
  const priority = (text(f, 'priority') || 'normal') as TaskInput['priority'];
  if (!TASK_PRIORITY_IDS.includes(priority)) errors.priority = 'Pick a priority.';
  const status = (text(f, 'status') || 'todo') as TaskInput['status'];
  if (!TASK_STATUS_IDS.includes(status)) errors.status = 'Pick a status.';
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      title,
      projectId,
      phase: optional(f, 'phase'),
      assignee,
      dueOn,
      priority,
      status,
      description: text(f, 'description'),
    },
  };
}

export function checkComment(f: Fields): Checked<{ text: string }> {
  const body = text(f, 'text');
  if (!body) return { ok: false, errors: { text: 'Write a comment first.' } };
  if (body.length > 2000)
    return { ok: false, errors: { text: 'Keep comments under 2,000 characters.' } };
  return { ok: true, value: { text: body } };
}

// ---------- Quotes and proposals ----------

export type QuoteInput = {
  /** "lead:<id>" or "client:<id>". */
  leadId: string | null;
  clientId: string | null;
  country: string;
  currency: string;
  stateCode: string | null;
  validUntil: string;
  lines: InvoiceLineInput[];
  discountMinor: bigint;
  /** How it's paid, in parts that make 100%. */
  schedule: PaymentSchedule;
};

/** One part of the payment schedule as typed; `phase` and `on` count only for their own `due`. */
export type PartFields = { label: string; percent: string; due: string; phase: string; on: string };

/**
 * The phases a part can wait for: those someone signs off. Not the first one, whose sign-off is
 * accepting the proposal: that is "On signing".
 */
export const SCHEDULE_PHASES = SEVEN_PHASES.phases.slice(1).flatMap((p) => (p.gate ? p.name : []));

export function partFields(schedule: PaymentSchedule): PartFields[] {
  return schedule.map((p) => ({
    label: p.label,
    percent: String(p.percentBp / 100),
    due: p.due.kind,
    phase: p.due.kind === 'phase' ? p.due.phase : '',
    on: p.due.kind === 'date' ? p.due.on : '',
  }));
}

/** The parts in the form's hidden field; none when it isn't what the form sends. */
export function readPartFields(json: string | undefined): PartFields[] {
  let raw: unknown;
  try {
    raw = JSON.parse(json ?? '[]');
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  // One over the limit is enough to say there are too many.
  return (raw as unknown[]).slice(0, MAX_SCHEDULE_PARTS + 1).map((item) => {
    const p = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>;
    return {
      label: str(p.label),
      percent: str(p.percent),
      due: str(p.due),
      phase: str(p.phase),
      on: str(p.on),
    };
  });
}

/** "33.33" or "50%" in basis points; NaN when it isn't a percent with up to two decimals. */
export function parsePercentBp(input: string): number {
  const m = /^(\d{1,3})(?:\.(\d{1,2}))?%?$/.exec(input.trim());
  return m ? Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0')) : NaN;
}

export function checkParts(raw: PartFields[]): {
  schedule: PaymentSchedule;
  error?: string;
  partErrors: Record<number, Errors>;
} {
  const schedule = raw.map((p) => {
    const due: ScheduleDue =
      p.due === 'date'
        ? { kind: 'date', on: p.on }
        : p.due === 'phase'
          ? { kind: 'phase', phase: SCHEDULE_PHASES.includes(p.phase) ? p.phase : '' }
          : { kind: 'signing' };
    return { label: p.label.trim(), percentBp: parsePercentBp(p.percent), due };
  });
  const found = checkSchedule(schedule);
  const partErrors: Record<number, Errors> = { ...found?.parts };
  raw.forEach((p, i) => {
    if (/^\d{1,3}\.\d{3,}%?$/.test(p.percent.trim()))
      partErrors[i] = { ...partErrors[i], percent: 'Use up to two decimals, like 33.33.' };
  });
  return {
    schedule,
    error:
      found?.schedule ??
      (Object.keys(partErrors).length ? 'Fix the parts marked below.' : undefined),
    partErrors,
  };
}

export function checkQuote(
  f: Fields,
  options: { leadIds: string[]; clientIds: string[]; today: string },
): Checked<QuoteInput> & {
  lineErrors?: Record<number, Errors>;
  partErrors?: Record<number, Errors>;
} {
  const errors: Errors = {};
  const [kind, id] = text(f, 'for').split(':');
  let leadId: string | null = null;
  let clientId: string | null = null;
  if (kind === 'lead' && id && options.leadIds.includes(id)) leadId = id;
  else if (kind === 'client' && id && options.clientIds.includes(id)) clientId = id;
  else errors.for = 'Pick a lead or a client.';

  const country = CLIENT_COUNTRIES.find((c) => c.value === text(f, 'country'));
  if (!country) errors.country = 'Pick the client’s country.';
  const currency = country?.currency ?? 'INR';
  const stateCode = country?.value === 'IN' ? optional(f, 'stateCode') : null;
  if (stateCode && !/^\d{2}$/.test(stateCode))
    errors.stateCode = 'Use the two-digit state code, like 29.';

  const validUntil = text(f, 'validUntil');
  if (!ISO_DATE.test(validUntil)) errors.validUntil = 'Pick a date.';
  else if (validUntil < options.today) errors.validUntil = 'Pick today or a later date.';

  let raw: LineFields[] = [];
  try {
    raw = JSON.parse(f.lines ?? '[]') as LineFields[];
  } catch {
    raw = [];
  }
  if (raw.length === 0) errors.lines = 'Add at least one line.';
  const { lines, errors: lineErrors } = checkLines(raw, currency);
  if (Object.keys(lineErrors).length) errors.lines = 'Fix the lines marked below.';

  const discountMinor = money(text(f, 'discount'), currency);
  const subtotal = lines.reduce(
    (t, l) => t + divRoundHalfUp(parseDecimal(String(l.quantity), 3) * l.rateMinor, 1000n),
    0n,
  );
  if (discountMinor === null || discountMinor < 0n)
    errors.discount = 'Enter the discount as an amount, like 5,000.';
  else if (discountMinor > subtotal && !errors.lines)
    errors.discount = 'The discount is more than the subtotal. Lower it.';
  else if (discountMinor > 0n && discountMinor === subtotal && !errors.lines)
    errors.discount = 'The discount leaves nothing to pay. Lower it.';

  const { schedule, error: scheduleError, partErrors } = checkParts(readPartFields(f.schedule));
  if (scheduleError) errors.schedule = scheduleError;
  else if (!errors.lines && !errors.discount) {
    // Where the client is changes the GST, not which parts come to nothing.
    const quote = calculateQuote({
      currency,
      placeOfSupply: { kind: 'india', stateCode: '37' },
      lines,
      discountMinor: discountMinor!,
    });
    for (const i of emptyParts(splitQuote(quote, schedule))) {
      errors.schedule = 'Fix the parts marked below.';
      partErrors[i] = {
        percent: 'This part is too small to bill. Raise its percent or remove it.',
      };
    }
  }

  if (Object.keys(errors).length) return { ok: false, errors, lineErrors, partErrors };
  return {
    ok: true,
    value: {
      leadId,
      clientId,
      country: country!.value,
      currency,
      stateCode,
      validUntil,
      lines,
      discountMinor: discountMinor!,
      schedule,
    },
  };
}

/** The editable blocks of a proposal, as the editor sends them (one field per block). */
export function checkProposalText(f: Fields): Checked<{
  about: string;
  goals: string[];
  included: string[];
  excluded: string[];
  paymentTerms: string;
  terms: string;
}> {
  const lines = (key: string) =>
    text(f, key)
      .split('\n')
      .map((l) => l.replace(/^[-•*]\s*/, '').trim())
      .filter(Boolean);
  const value = {
    about: text(f, 'about'),
    goals: lines('goals'),
    included: lines('included'),
    excluded: lines('excluded'),
    paymentTerms: text(f, 'paymentTerms'),
    terms: text(f, 'terms'),
  };
  const errors: Errors = {};
  if (value.included.length === 0) errors.included = 'List at least one thing that’s included.';
  if (!value.paymentTerms) errors.paymentTerms = 'Say how and when you get paid.';
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value };
}

export function checkSend(f: Fields): Checked<{ email: string; message: string }> {
  const email = text(f, 'email').toLowerCase();
  if (!isEmail(email))
    return { ok: false, errors: { email: 'Enter the client’s email, like name@company.in.' } };
  return { ok: true, value: { email, message: text(f, 'message') } };
}

/** Your own profile: a name your team and clients see, and an optional phone. */
export function checkProfile(f: Fields): Checked<{ name: string; phone: string | null }> {
  const errors: Errors = {};
  const name = text(f, 'name').replace(/\s+/g, ' ');
  if (name.length < 2) errors.name = 'Add your name. Clients and your team see it.';
  else if (name.length > 80) errors.name = 'Keep your name under 80 characters.';
  const raw = optional(f, 'phone');
  const phone = raw
    ? (normaliseIndianPhone(raw) ?? (/^\+\d[\d\s-]{6,18}$/.test(raw) ? raw : null))
    : null;
  if (raw && !phone) errors.phone = 'Enter a 10-digit mobile number, or a number starting with +.';
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: { name, phone } };
}

export function checkSignName(f: Fields): Checked<{ name: string }> {
  const name = text(f, 'name');
  if (name.length < 2) return { ok: false, errors: { name: 'Type your full name to sign.' } };
  return { ok: true, value: { name } };
}

export function checkCode(f: Fields): Checked<{ code: string }> {
  const code = text(f, 'code').replace(/\s/g, '');
  if (!/^\d{6}$/.test(code)) return { ok: false, errors: { code: 'The code has 6 digits.' } };
  return { ok: true, value: { code } };
}

// ---------- Enquiry form ----------

export const BUDGET_RANGES = [
  'Under ₹50,000',
  '₹50,000 to ₹2 L',
  '₹2 L to ₹5 L',
  'Over ₹5 L',
] as const;

export type EnquiryInput = {
  name: string;
  email: string | null;
  phone: string | null;
  company: string | null;
  service: string;
  budget: string | null;
  message: string;
};

export function checkEnquiry(f: Fields): Checked<EnquiryInput> {
  const errors: Errors = {};
  const name = text(f, 'name');
  if (!name) errors.name = 'Tell us your name.';
  const contact = text(f, 'contact');
  let email: string | null = null;
  let phone: string | null = null;
  if (!contact) errors.contact = 'Add an email or a phone number so we can reply.';
  else if (contact.includes('@')) {
    if (isEmail(contact)) email = contact.toLowerCase();
    else errors.contact = 'That email looks incomplete. It should look like name@company.in.';
  } else {
    phone = normaliseIndianPhone(contact) ?? (/^\+\d[\d\s-]{6,}$/.test(contact) ? contact : null);
    if (!phone) errors.contact = 'Enter a 10-digit mobile number, or a number starting with +.';
  }
  const service = text(f, 'service');
  if (!(DEFAULT_SERVICES as readonly string[]).includes(service) && service !== 'Something else')
    errors.service = 'Pick what you need.';
  const budget = optional(f, 'budget');
  if (budget && !(BUDGET_RANGES as readonly string[]).includes(budget))
    errors.budget = 'Pick a budget range.';
  const message = text(f, 'message');
  if (!message) errors.message = 'Tell us a little about the project.';
  else if (message.length > 3000) errors.message = 'Keep the message under 3,000 characters.';
  if (f.consent !== 'on') errors.consent = 'Tick this so we can reply to you.';
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: { name, email, phone, company: optional(f, 'company'), service, budget, message },
  };
}

// ---------- Notification settings ----------

/** Reads "inApp.<category>" and "email.<category>" ticks; anything unknown is ignored. */
export function checkNotificationPrefs<C extends string>(
  f: Fields,
  categories: readonly C[],
): Record<C, { inApp: boolean; email: boolean }> {
  return Object.fromEntries(
    categories.map((c) => [
      c,
      { inApp: f[`inApp.${c}`] === 'on', email: f[`email.${c}`] === 'on' },
    ]),
  ) as Record<C, { inApp: boolean; email: boolean }>;
}

// ---------- Team ----------

const INVITE_ROLES = ['admin', 'project_lead', 'member', 'finance', 'hr'] as const;

export function checkInvite(
  f: Fields,
): Checked<{ email: string; role: (typeof INVITE_ROLES)[number] }> {
  const errors: Errors = {};
  const email = text(f, 'email').toLowerCase();
  if (!isEmail(email)) errors.email = 'Enter their work email, like name@agency.in.';
  const role = text(f, 'role') as (typeof INVITE_ROLES)[number];
  if (!INVITE_ROLES.includes(role)) errors.role = 'Pick a role.';
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: { email, role } };
}

export function checkDailyUpdate(
  f: Fields,
): Checked<{ done: string; next: string; blockers: string }> {
  const done = text(f, 'done');
  const next = text(f, 'next');
  const blockers = text(f, 'blockers');
  const errors: Errors = {};
  if (!done && !next && !blockers)
    errors.done = 'Add what you did, what’s next or what’s blocking you.';
  for (const [k, v] of Object.entries({ done, next, blockers }))
    if (v.length > 1000) errors[k] = 'Keep it under 1,000 characters.';
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: { done, next, blockers } };
}
