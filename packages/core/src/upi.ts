// UPI payment links (M20): what a UPI app reads from the QR code on an invoice.
import { toDecimalString } from './decimal';

/** name@handle: letters, digits, dots, dashes and underscores, then the bank or app's handle. */
const UPI_ID = /^[a-z0-9][a-z0-9._-]{1,254}@[a-z][a-z0-9]{1,63}$/i;

export function checkUpiId(
  value: string,
): { ok: true; upiId: string } | { ok: false; error: string } {
  const upiId = value.trim();
  if (UPI_ID.test(upiId)) return { ok: true, upiId };
  return { ok: false, error: 'Write a UPI ID like name@bank.' };
}

export type UpiPayment = {
  upiId: string;
  /** Who gets the money, as the payer's app shows it. */
  payeeName: string;
  amountMinor: bigint;
  note: string;
};

/**
 * "upi://pay?pa=…&pn=…&am=4720.00&cu=INR&tn=…" with the exact amount. Null when there is nothing
 * to pay, no usable UPI ID, or the money isn't in rupees.
 */
export function upiPaymentUri(
  p: Omit<UpiPayment, 'upiId'> & { upiId: string | null | undefined; currency: string },
): string | null {
  if (p.currency.toUpperCase() !== 'INR' || p.amountMinor <= 0n || !p.upiId) return null;
  const id = checkUpiId(p.upiId);
  if (!id.ok) return null;
  const text = (v: string, max: number) =>
    encodeURIComponent(Array.from(v.replace(/\s+/g, ' ').trim()).slice(0, max).join(''));
  // The @ stays as it is: some apps don't decode it in the payee's address.
  return `upi://pay?pa=${id.upiId}&pn=${text(p.payeeName, 60)}&am=${toDecimalString(p.amountMinor, 2)}&cu=INR&tn=${text(p.note, 60)}`;
}
