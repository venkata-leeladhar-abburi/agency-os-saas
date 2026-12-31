// TDS (tax deducted at source): the part an Indian client keeps back from a payment and pays to
// the government in the agency's name. It is worked out on the value before GST, in rupees only.
import { divRoundHalfUp } from './decimal';
import { financialYear } from './dates';

/**
 * AWAITING REVIEW: the chartered accountant confirms these rates, section names and words (open
 * question 10). They are suggestions; the person recording a payment can always change the amount.
 *
 * Assumed from the Income-tax Act, 2025, section 393(1), in force since 1 April 2026:
 * https://www.incometaxindia.gov.in/w/section-393-6 (technical fees 2%, professional fees 10%)
 * https://www.incometaxindia.gov.in/documents/d/guest/faqs-on-tax-deducted-source
 * https://www.incometaxindia.gov.in/documents/d/guest/form-131-faqs (Form 131, the certificate)
 * The department's pages were seen through search results, not read in full. The contractor rates
 * and all serial numbers come from published commentary on the same section. That TDS leaves out
 * GST shown separately was CBDT circular 23/2017 under the earlier Act; whether it carries over is
 * for the accountant to confirm. Yearly thresholds and the higher rate without a PAN are not
 * worked out here.
 */
export const TDS_RATES = [
  {
    id: 'professional',
    label: 'Professional services',
    section: '393(1), Sl. 6(iii)(a)',
    rateBp: 1000,
  },
  { id: 'technical', label: 'Technical services', section: '393(1), Sl. 6(iii)(b)', rateBp: 200 },
  { id: 'contract', label: 'Contract work', section: '393(1), Sl. 6(i)', rateBp: 200 },
  {
    id: 'contract_individual',
    label: 'Contract work, individual or HUF',
    section: '393(1), Sl. 6(i)',
    rateBp: 100,
  },
] as const;
export type TdsRateId = (typeof TDS_RATES)[number]['id'];
export const DEFAULT_TDS_RATE: TdsRateId = 'professional';
/** AWAITING REVIEW, as above. */
export const TDS_CERTIFICATE_NAME = 'Form 131';

export function isTdsRate(id: string): id is TdsRateId {
  return TDS_RATES.some((r) => r.id === id);
}
export const tdsRate = (id: TdsRateId) => TDS_RATES.find((r) => r.id === id)!;

/** TDS applies to rupee invoices for clients in India. */
export function tdsApplies(invoice: { currency: string; clientInIndia: boolean }): boolean {
  return invoice.currency.toUpperCase() === 'INR' && invoice.clientInIndia;
}

export type TdsBase = {
  /** The invoice's value before GST, and its total. */
  subtotalMinor: bigint;
  totalMinor: bigint;
  /** Still to be settled. */
  dueMinor: bigint;
};

/** The TDS when a payment settles everything still due: the rate on its share before GST. */
export function tdsOnDue({ subtotalMinor, totalMinor, dueMinor }: TdsBase, rateBp: number): bigint {
  if (totalMinor <= 0n || dueMinor <= 0n) return 0n;
  return divRoundHalfUp(dueMinor * subtotalMinor * BigInt(rateBp), totalMinor * 10_000n);
}

/**
 * The TDS to suggest beside the money that arrived. When what's missing is within a rupee of the
 * rate, it is exactly what's missing, so the invoice closes. Otherwise it's the deduction that
 * leaves this amount, and never more than is still due.
 */
export function suggestTds(base: TdsBase, receivedMinor: bigint, rateBp: number): bigint {
  const missing = base.dueMinor - receivedMinor;
  if (missing <= 0n || base.totalMinor <= 0n) return 0n;
  const full = tdsOnDue(base, rateBp);
  const off = missing > full ? missing - full : full - missing;
  if (full > 0n && off <= 100n) return missing;
  // received = gross − gross × (subtotal ÷ total) × rate
  const kept = base.totalMinor * 10_000n - base.subtotalMinor * BigInt(rateBp);
  if (kept <= 0n) return missing;
  const tds = divRoundHalfUp(receivedMinor * base.subtotalMinor * BigInt(rateBp), kept);
  return tds > missing ? missing : tds;
}

/** The rate whose deduction explains the money that's missing, or null when none does. */
export function matchTdsRate(base: TdsBase, receivedMinor: bigint): TdsRateId | null {
  const missing = base.dueMinor - receivedMinor;
  if (missing <= 0n) return null;
  for (const r of TDS_RATES) {
    const full = tdsOnDue(base, r.rateBp);
    const off = missing > full ? missing - full : full - missing;
    if (full > 0n && off <= 100n) return r.id;
  }
  return null;
}

export type TdsQuarter = { financialYear: string; quarter: 1 | 2 | 3 | 4 };

/** The quarter a deduction belongs to, by the date the money was received (YYYY-MM-DD). */
export function tdsQuarter(receivedOn: string): TdsQuarter {
  const month = Number(receivedOn.slice(5, 7));
  return {
    financialYear: financialYear(receivedOn),
    quarter: (month >= 4 ? Math.ceil((month - 3) / 3) : 4) as TdsQuarter['quarter'],
  };
}

const QUARTER_MONTHS = { 1: 'Apr to Jun', 2: 'Jul to Sep', 3: 'Oct to Dec', 4: 'Jan to Mar' };

/** "Oct to Dec, 26-27" */
export function tdsQuarterLabel({ financialYear: fy, quarter }: TdsQuarter): string {
  return `${QUARTER_MONTHS[quarter]}, ${fy}`;
}
