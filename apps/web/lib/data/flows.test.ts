import { DEFAULT_PAYMENT_TERMS, DEFAULT_SCHEDULE, type PaymentSchedule } from '@agency-os/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { exampleStore, resetExampleStore } from './example-store';
import { importLeads } from './lead-import';
import {
  acceptProposal,
  createProposal,
  createQuote,
  declineProposal,
  getProposal,
  getQuote,
  proposalByToken,
  proposalHash,
  sendProposal,
  startSigning,
} from './sales';

// These run the example store's flows; outside example mode they would go to the database.
beforeAll(() => {
  vi.stubEnv('EXAMPLE_MODE', 'true');
});
afterAll(() => {
  vi.unstubAllEnvs();
});

beforeEach(() => {
  resetExampleStore();
});

describe('signing a proposal', () => {
  const token = 'example-northwind-7Hq2xP9';
  it('needs the code, allows 5 tries, then makes the lead a client', async () => {
    const started = await startSigning(token);
    expect(started.ok && started.code).toMatch(/^\d{6}$/);
    const wrong = started.code === '000000' ? '111111' : '000000';
    expect(await acceptProposal(token, { name: ' ', code: started.code!, ip: '' })).toMatchObject({
      ok: false,
      field: 'name',
    });
    const miss = await acceptProposal(token, { name: 'Sarah Lewis', code: wrong, ip: '1.2.3.4' });
    expect(miss).toEqual({
      ok: false,
      field: 'code',
      error: 'That code doesn’t match. You have 4 tries left.',
    });
    const ok = await acceptProposal(token, {
      name: 'Sarah Lewis',
      code: started.code!,
      ip: '1.2.3.4',
    });
    expect(ok).toEqual({ ok: true });
    // Signed proposals can't be signed again.
    expect(await acceptProposal(token, { name: 'x', code: started.code!, ip: '' })).toMatchObject({
      ok: false,
    });
  });
  it('locks after 5 wrong codes', async () => {
    const started = await startSigning(token);
    const wrong = started.code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++)
      await acceptProposal(token, { name: 'Sarah Lewis', code: wrong, ip: '' });
    expect(
      await acceptProposal(token, { name: 'Sarah Lewis', code: started.code!, ip: '' }),
    ).toMatchObject({
      ok: false,
      error: 'Too many wrong codes. Ask for a new one.',
    });
  });
  it('can be declined once', async () => {
    expect(await declineProposal(token, 'Over budget')).toEqual({ ok: true });
    expect((await startSigning(token)).ok).toBe(false);
  });
});

describe('a quote’s payment schedule', () => {
  const input = (schedule: PaymentSchedule) => ({
    leadId: null,
    clientId: 'acme',
    country: 'IN',
    currency: 'INR',
    stateCode: '37',
    validUntil: '2099-11-30',
    lines: [{ description: 'Website', quantity: '1', rateMinor: 6_000_000n, taxRateBp: 1800 }],
    discountMinor: 0n,
    schedule,
  });
  const termsOf = async (id: string) => {
    const block = (await getProposal(id))!.proposal.blocks.find(
      (b) => b.type === 'text' && b.heading === 'Payment terms',
    );
    return block?.type === 'text' ? block.body : null;
  };

  it('is kept on the quote, starts the proposal’s terms and reaches the client’s link', async () => {
    exampleStore().settings.paymentTermsDays = 15;
    const quoteId = await createQuote(input(DEFAULT_SCHEDULE));
    expect((await getQuote(quoteId))!.quote.schedule).toEqual(DEFAULT_SCHEDULE);
    const id = (await createProposal(quoteId))!;
    expect(await termsOf(id)).toBe(
      '50% on signing, 50% when Build is approved. Invoices are due within 15 days.',
    );
    await sendProposal(id, 'client@example.com');
    const { token } = (await getProposal(id))!.proposal;
    expect((await proposalByToken(token, false))!.quote.schedule).toEqual(DEFAULT_SCHEDULE);
  });

  it('is part of what is signed', async () => {
    const f = (await getProposal('p-northwind'))!;
    const signedHash = proposalHash(f.proposal, f.quote);
    const [first, ...rest] = f.quote.schedule!;
    const changed = { ...f.quote, schedule: [{ ...first!, label: 'Deposit' }, ...rest] };
    expect(proposalHash(f.proposal, changed)).not.toBe(signedHash);
  });

  it('can be missing on quotes made before schedules, with the same fingerprint as then', async () => {
    const quoteId = await createQuote(input(DEFAULT_SCHEDULE));
    const quote = exampleStore().quotes.find((q) => q.id === quoteId)!;
    quote.schedule = null;
    const id = (await createProposal(quoteId))!;
    expect(await termsOf(id)).toBe(DEFAULT_PAYMENT_TERMS);
    const { proposal } = (await getProposal(id))!;
    const before: Partial<typeof quote> = { ...quote };
    delete before.schedule;
    expect(proposalHash(proposal, quote)).toBe(proposalHash(proposal, before as typeof quote));
  });
});

describe('importLeads', () => {
  const mapping = { name: 0, company: 1, email: 2, phone: 3, value: 4 };
  it('imports good rows and skips bad ones and duplicates', async () => {
    const result = await importLeads(
      [
        ['Priya Shah', 'Example Stores', 'priya@example.in', '+91 98480 22331', '40,000'],
        ['', '', '', '', ''],
        ['Rohan', '', '', '', ''],
        ['Priya again', '', 'PRIYA@example.in', '', ''],
        ['Sarah', 'Northwind', 'sarah@northwind.example', '', ''],
        ['Meghna', 'Studio M', '', '90000 55443', 'eighty thousand'],
      ],
      mapping,
    );
    expect(result.imported).toBe(1);
    expect(result.skipped.map((s) => [s.row, s.reasons[0]])).toEqual([
      [4, 'Add an email or a phone number.'],
      [5, 'Already a lead (same email).'],
      [6, 'Already a lead (same email).'],
      [7, 'Write the value as a number, like 4,86,000 or 4.86 L (was "eighty thousand").'],
    ]);
  });
});
