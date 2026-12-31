import { DEFAULT_SCHEDULE } from '@agency-os/core';
import { describe, expect, it } from 'vitest';
import {
  checkCode,
  checkEnquiry,
  checkParts,
  checkProposalText,
  checkQuote,
  checkSend,
  checkTask,
  parsePercentBp,
  partFields,
  readPartFields,
  SCHEDULE_PHASES,
} from './forms';

describe('checkTask', () => {
  const t = { title: 'Hero copy', projectId: 'acme-web', assignee: 'Ananya Iyer' };
  it('fills the defaults', () => {
    const r = checkTask(t, ['acme-web'], ['Ananya Iyer']);
    expect(r.ok && r.value).toMatchObject({ priority: 'normal', status: 'todo', dueOn: null });
  });
  it('needs a title, a known project and a member', () => {
    const r = checkTask(
      { title: '', projectId: 'x', assignee: 'Nobody' },
      ['acme-web'],
      ['Ananya Iyer'],
    );
    expect(!r.ok && Object.keys(r.errors).sort()).toEqual(['assignee', 'projectId', 'title']);
  });
});

describe('checkQuote', () => {
  const line = { description: 'Website', sac: '998314', quantity: '1', rate: '60,000' };
  const base = {
    for: 'lead:kite',
    country: 'IN',
    stateCode: '29',
    validUntil: '2026-11-09',
    lines: JSON.stringify([line]),
    schedule: JSON.stringify(partFields(DEFAULT_SCHEDULE)),
  };
  const opts = { leadIds: ['kite'], clientIds: ['acme'], today: '2026-10-26' };
  it('takes a lead, the state and a discount', () => {
    const r = checkQuote({ ...base, discount: '5,000' }, opts);
    expect(r.ok && r.value).toMatchObject({
      leadId: 'kite',
      clientId: null,
      currency: 'INR',
      stateCode: '29',
      discountMinor: 500_000n,
      schedule: DEFAULT_SCHEDULE,
    });
  });
  it('prices clients abroad in their currency and drops the state', () => {
    const r = checkQuote({ ...base, for: 'client:acme', country: 'GB' }, opts);
    expect(r.ok && r.value).toMatchObject({ currency: 'GBP', stateCode: null });
  });
  it('refuses a discount above the subtotal, a past date and an unknown lead', () => {
    const r = checkQuote(
      { ...base, for: 'lead:x', validUntil: '2026-10-01', discount: '70,000' },
      opts,
    );
    expect(!r.ok && Object.keys(r.errors).sort()).toEqual(['discount', 'for', 'validUntil']);
  });
  it('refuses a discount that leaves nothing to pay', () => {
    const r = checkQuote({ ...base, discount: '60,000' }, opts);
    expect(!r.ok && r.errors).toEqual({
      discount: 'The discount leaves nothing to pay. Lower it.',
    });
  });

  const part = { label: 'Advance', percent: '50', due: 'signing', phase: '', on: '' };
  const withParts = (parts: unknown, more = {}) =>
    checkQuote({ ...base, ...more, schedule: JSON.stringify(parts) }, opts);
  it('takes parts due on signing, on a phase and on a date', () => {
    const r = withParts([
      { ...part, label: ' Advance ', percent: '33.33%' },
      { ...part, label: 'Design', percent: '33.33', due: 'phase', phase: 'Design' },
      { ...part, label: 'Last', percent: '33.34', due: 'date', on: '2026-12-20' },
    ]);
    expect(r.ok && r.value.schedule).toEqual([
      { label: 'Advance', percentBp: 3333, due: { kind: 'signing' } },
      { label: 'Design', percentBp: 3333, due: { kind: 'phase', phase: 'Design' } },
      { label: 'Last', percentBp: 3334, due: { kind: 'date', on: '2026-12-20' } },
    ]);
  });
  it('says what to fix on each part', () => {
    const r = withParts([
      { ...part, label: '' },
      { ...part, percent: 'half', due: 'phase', phase: 'Lunch' },
      { ...part, percent: '33.333', due: 'date', on: 'soon' },
    ]);
    expect(!r.ok && r.errors).toEqual({ schedule: 'Fix the parts marked below.' });
    expect(!r.ok && r.partErrors).toEqual({
      0: { label: 'Name this part, like Advance.' },
      1: { percent: 'Use a percent above 0, up to 100.', phase: 'Pick a phase.' },
      2: { percent: 'Use up to two decimals, like 33.33.', date: 'Pick a date.' },
    });
  });
  it('needs the parts to make 100%', () => {
    const r = withParts([part, { ...part, percent: '40' }]);
    expect(!r.ok && r.errors.schedule).toBe('The parts add up to 90%. They need to make 100%.');
  });
  it('marks a part too small to bill', () => {
    const lines = JSON.stringify([{ ...line, rate: '0.50' }]);
    const r = withParts([part, part], { lines });
    expect(!r.ok && r.errors.schedule).toBe('Fix the parts marked below.');
    expect(!r.ok && r.partErrors).toEqual({
      0: { percent: 'This part is too small to bill. Raise its percent or remove it.' },
    });
  });
  it('never trusts what the hidden field holds', () => {
    for (const schedule of ['', 'nonsense', '{}', 'null', '[]']) {
      const r = checkQuote({ ...base, schedule }, opts);
      expect(!r.ok && r.errors.schedule).toBe('Add at least one part.');
    }
    const odd = withParts([null, 7, { label: { a: 1 }, percent: 100, due: 'later' }]);
    expect(!odd.ok && odd.errors.schedule).toBe('Fix the parts marked below.');
    const many = withParts(Array.from({ length: 500 }, () => ({ ...part, percent: '1' })));
    expect(!many.ok && many.errors.schedule).toBe('Use up to 6 parts.');
  });
});

describe('payment schedule fields', () => {
  it('reads percents with up to two decimals', () => {
    expect(['50', ' 33.33 ', '12.5%', '100'].map(parsePercentBp)).toEqual([
      5000, 3333, 1250, 10_000,
    ]);
    for (const bad of ['', '-5', '5.', '1e2', '33.333', 'half'])
      expect(Number.isNaN(parsePercentBp(bad))).toBe(true);
  });
  it('turns a schedule into fields and back', () => {
    const typed = readPartFields(JSON.stringify(partFields(DEFAULT_SCHEDULE)));
    expect(checkParts(typed).schedule).toEqual(DEFAULT_SCHEDULE);
  });
  it('offers the phases someone signs off, after the proposal itself', () => {
    expect(SCHEDULE_PHASES).toEqual(['Define', 'Design', 'Build', 'Launch']);
  });
});

describe('checkProposalText', () => {
  it('splits lists by line and drops bullets', () => {
    const r = checkProposalText({
      included: '- Five pages\n• Copy\n\n',
      paymentTerms: '50% advance',
    });
    expect(r.ok && r.value.included).toEqual(['Five pages', 'Copy']);
  });
  it('needs scope and payment terms', () => {
    const r = checkProposalText({ included: ' ', paymentTerms: '' });
    expect(!r.ok && Object.keys(r.errors).sort()).toEqual(['included', 'paymentTerms']);
  });
});

describe('signing and sending', () => {
  it('checks the email and the code', () => {
    expect(checkSend({ email: 'Sarah@Northwind.example' })).toMatchObject({
      ok: true,
      value: { email: 'sarah@northwind.example' },
    });
    expect(checkSend({ email: 'sarah@' }).ok).toBe(false);
    expect(checkCode({ code: '123 456' })).toEqual({ ok: true, value: { code: '123456' } });
    expect(checkCode({ code: '12345' }).ok).toBe(false);
  });
});

describe('checkEnquiry', () => {
  const e = {
    name: 'Priya',
    contact: '98480 22331',
    service: 'Website',
    message: 'A site for our store',
    consent: 'on',
  };
  it('accepts an enquiry with a phone number', () => {
    const r = checkEnquiry(e);
    expect(r.ok && r.value).toMatchObject({ phone: '+919848022331', email: null, budget: null });
  });
  it('needs consent, a message and a known budget range', () => {
    const r = checkEnquiry({ ...e, consent: '', message: '', budget: 'A lot' });
    expect(!r.ok && Object.keys(r.errors).sort()).toEqual(['budget', 'consent', 'message']);
  });
});
