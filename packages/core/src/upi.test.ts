import { describe, expect, it } from 'vitest';
import { checkUpiId, upiPaymentUri } from './upi';

const pay = {
  upiId: 'studio@okbank',
  payeeName: 'Example Studio & Co',
  amountMinor: 47_200_05n,
  note: 'Invoice OSS/26-27/017',
  currency: 'INR',
};

describe('UPI (tax-test-cases R)', () => {
  it('writes the exact amount, the UPI ID and the invoice number', () => {
    expect(upiPaymentUri(pay)).toBe(
      'upi://pay?pa=studio@okbank&pn=Example%20Studio%20%26%20Co&am=47200.05&cu=INR&tn=Invoice%20OSS%2F26-27%2F017',
    );
    expect(upiPaymentUri({ ...pay, amountMinor: 5n })).toContain('&am=0.05&');
  });
  it('makes no link without rupees, an amount and a usable UPI ID', () => {
    expect(upiPaymentUri({ ...pay, currency: 'USD' })).toBeNull();
    expect(upiPaymentUri({ ...pay, amountMinor: 0n })).toBeNull();
    expect(upiPaymentUri({ ...pay, upiId: null })).toBeNull();
    expect(upiPaymentUri({ ...pay, upiId: 'x@y&am=1' })).toBeNull();
  });
  it('checks a UPI ID', () => {
    expect(checkUpiId(' 9876543210@upi ')).toEqual({ ok: true, upiId: '9876543210@upi' });
    for (const bad of ['', 'studio', 'studio@', '@bank', 'a b@bank', 'name@bank.com', 'a@bank'])
      expect(checkUpiId(bad).ok, bad).toBe(false);
  });
  it('cuts long names on whole characters', () => {
    expect(() => upiPaymentUri({ ...pay, payeeName: '😀'.repeat(80) })).not.toThrow();
  });
});
