import { describe, expect, it } from 'vitest';
import {
  AUTOMATION_KEYS,
  AUTOMATIONS,
  automation,
  automationGroups,
  automationsFor,
  contactTime,
  EVENT_KINDS,
  isAutomationKey,
  isAutomationMode,
  nextLine,
  offersDoIt,
  plan,
  type AutomationKey,
  type BillFacts,
  type FactsOf,
  type LeadFacts,
  type PhaseFacts,
  type PortalFacts,
  type ProposalFacts,
  type SignoffFacts,
  type StartFacts,
  type WaitingFacts,
} from './index';

const proposal: ProposalFacts = {
  title: 'Proposal for Example Acme',
  client: 'Example Acme',
  status: 'viewed',
  expiresOn: '2026-11-09',
  email: 'srinivas@acme.example',
};
const lead: LeadFacts = { name: 'Example Orbit', open: true, hasFollowUp: false };
const start: StartFacts = {
  proposalId: 'p1',
  signed: true,
  client: 'Example Acme',
  name: 'Website for Example Acme',
  budgetMinor: 12_000_000n,
  currency: 'INR',
  existing: null,
};
const bill: BillFacts = {
  project: 'Website',
  client: 'Example Acme',
  because: 'Example Acme signed the proposal',
  parts: [{ id: 'b1', label: 'Advance', amountMinor: 14_160_000n }],
  currency: 'INR',
  foreign: false,
  otherInvoice: null,
};
const portal: PortalFacts = {
  clientId: 'c1',
  client: 'Example Acme',
  contact: 'Srinivas',
  email: 'srinivas@acme.example',
  invited: false,
};
const phase: PhaseFacts = {
  projectId: 'x1',
  project: 'Website',
  because: 'The advance is paid',
  notDue: null,
  phase: 'Discover',
  started: false,
};
const signoff: SignoffFacts = {
  projectId: 'x1',
  project: 'Website',
  phase: 'Design',
  gate: 'Design sign-off',
  gateStatus: 'not_started',
  approver: 'Srinivas',
  finished: true,
};
const waiting: WaitingFacts = {
  projectId: 'x1',
  project: 'Website',
  gate: 'Design sign-off',
  waiting: true,
  approver: 'Srinivas',
  email: 'srinivas@acme.example',
  days: 3,
};

/** Facts with something to do, for every automation. */
const READY: { [K in AutomationKey]: FactsOf<K> } = {
  proposal_nudge: proposal,
  proposal_last_reminder: proposal,
  lead_follow_up: lead,
  project_from_proposal: start,
  advance_invoice: bill,
  portal_invite: portal,
  first_phase: phase,
  signoff_request: signoff,
  signoff_reminder: waiting,
  signoff_overdue: { ...waiting, days: 5 },
  next_phase: phase,
  phase_invoice: bill,
};

/** Facts that leave nothing to do, with the reason given. */
const SETTLED: { [K in AutomationKey]: [Partial<FactsOf<K>>, RegExp][] } = {
  proposal_nudge: [
    [{ status: 'signed' }, /has signed/],
    [{ status: 'declined' }, /declined/],
    [{ status: 'expired' }, /expired/],
    [{ status: 'draft' }, /isn’t sent/],
    [{ email: null }, /no email/],
  ],
  proposal_last_reminder: [
    [{ status: 'signed' }, /has signed/],
    [{ status: 'declined' }, /declined/],
  ],
  lead_follow_up: [
    [{ open: false }, /won or lost/],
    [{ hasFollowUp: true }, /already has a follow-up/],
  ],
  project_from_proposal: [
    [{ existing: 'Website' }, /“Website” was already started/],
    [{ signed: false }, /isn’t signed/],
    [{ client: null }, /no client/],
  ],
  advance_invoice: [
    [{ parts: [] }, /already has an invoice/],
    [{ otherInvoice: 'OSS/26-27/001' }, /OSS\/26-27\/001 already bills/],
  ],
  portal_invite: [
    [{ invited: true }, /already invited/],
    [{ email: null }, /no email/],
  ],
  first_phase: [
    [{ notDue: 'This invoice isn’t the advance.' }, /isn’t the advance/],
    [{ started: true }, /already started/],
    [{ phase: null }, /no phase left/],
  ],
  signoff_request: [
    [{ gate: null }, /no sign-off/],
    [{ gateStatus: 'skipped' }, /no sign-off/],
    [{ gateStatus: 'waiting' }, /already been asked/],
    [{ gateStatus: 'approved' }, /already approved/],
    [{ finished: false }, /open items/],
  ],
  signoff_reminder: [
    [{ waiting: false }, /no longer waiting/],
    [{ email: null }, /no email/],
  ],
  signoff_overdue: [[{ waiting: false }, /no longer waiting/]],
  next_phase: [
    [{ started: true }, /already started/],
    [{ phase: null }, /no phase left/],
  ],
  phase_invoice: [[{ parts: [] }, /already has an invoice/]],
};

describe('the catalogue', () => {
  it('has the defaults of automations.md', () => {
    expect(
      Object.fromEntries(
        AUTOMATION_KEYS.map((k) => [k, `${AUTOMATIONS[k].number} ${AUTOMATIONS[k].default}`]),
      ),
    ).toEqual({
      proposal_nudge: '3 ask',
      proposal_last_reminder: '4 ask',
      lead_follow_up: '5 do',
      project_from_proposal: '8 do',
      advance_invoice: '9 ask',
      portal_invite: '10 ask',
      first_phase: '13 do',
      signoff_request: '15 ask',
      signoff_reminder: '16 do',
      signoff_overdue: '16 do',
      next_phase: '17 do',
      phase_invoice: '17 ask',
    });
  });

  it('says what each does in one plain sentence, on an event that exists', () => {
    for (const key of AUTOMATION_KEYS) {
      const a = AUTOMATIONS[key];
      expect(EVENT_KINDS).toContain(a.on);
      for (const text of [a.when, a.then]) expect(text).toMatch(/^[A-Z][^!]*[^.!]$/);
    }
  });

  it('finds the automations an event starts, in order', () => {
    expect(automationsFor('proposal.signed')).toEqual(['project_from_proposal', 'portal_invite']);
    expect(automationsFor('gate.approved')).toEqual(['next_phase', 'phase_invoice']);
    expect(automationsFor('payment.recorded')).toEqual([]);
    expect(automationsFor('something.else')).toEqual([]);
  });

  it('groups them for Settings and leaves out groups with none', () => {
    expect(automationGroups().map((g) => g.name)).toEqual([
      'Win the work',
      'Start the project',
      'Deliver',
    ]);
    expect(automationGroups().flatMap((g) => g.keys)).toEqual(AUTOMATION_KEYS);
  });

  it('knows its own keys and modes', () => {
    expect(isAutomationKey('next_phase')).toBe(true);
    expect(isAutomationKey('toString')).toBe(false);
    expect(isAutomationMode('ask')).toBe(true);
    expect(isAutomationMode('always')).toBe(false);
  });
});

describe('plan', () => {
  describe.each(AUTOMATION_KEYS)('%s', (key) => {
    const facts = READY[key] as FactsOf<typeof key>;

    it('does it, asks, or does nothing, as set', () => {
      const done = plan(key, 'do', facts);
      const asked = plan(key, 'ask', facts);
      expect(done.act).toBe('do');
      expect(asked.act).toBe('ask');
      expect(plan(key, 'off', facts)).toEqual({
        act: 'nothing',
        reason: 'This automation is off.',
      });
      if (asked.act !== 'ask' || done.act !== 'do') return;
      // Complete words: nothing missing, no exclamation marks.
      for (const text of [asked.step.title, asked.step.detail, asked.step.approve, done.did])
        expect(text).not.toMatch(/undefined|null|NaN|!/);
      expect(asked.step.title).not.toBe('');
    });

    it.each(SETTLED[key] as [object, RegExp][])('does nothing when %o', (change, reason) => {
      const result = plan(key, 'do', { ...facts, ...change } as FactsOf<typeof key>);
      expect(result).toEqual({ act: 'nothing', reason: expect.stringMatching(reason) });
    });
  });

  it('adds up the parts of an invoice and opens the first to edit', () => {
    const result = plan('phase_invoice', 'ask', {
      ...bill,
      parts: [...bill.parts, { id: 'b2', label: 'Copy', amountMinor: 100n }],
    });
    expect(result).toMatchObject({
      step: {
        title: '₹1,41,601.00 invoice for Example Acme',
        detail: 'Advance and Copy · Website. Example Acme signed the proposal.',
        edit: '/invoices/new?part=b1',
      },
    });
  });

  it('asks a person for the exchange rate, even when set to do it', () => {
    const result = plan('advance_invoice', 'do', { ...bill, currency: 'USD', foreign: true });
    expect(result).toMatchObject({ act: 'ask', step: { needsPerson: /exchange rate/ } });
  });

  it('leaves out a budget the proposal has none of', () => {
    const step = automation('project_from_proposal').prepare({ ...start, budgetMinor: null });
    expect(step.detail).toBe('Example Acme signed the proposal.');
    expect(automation('portal_invite').prepare({ ...portal, contact: null }).detail).toMatch(
      /^Example Acme gets an email/,
    );
  });
});

describe('offering to stop asking', () => {
  const yes = { approved: true, edited: false };
  it('offers after five approvals in a row without a change', () => {
    expect(offersDoIt('ask', Array(5).fill(yes))).toBe(true);
    expect(offersDoIt('ask', [...Array(5).fill(yes), { approved: false, edited: false }])).toBe(
      true,
    );
  });
  it('doesn’t with fewer, an edit, a dismissal, or when it no longer asks', () => {
    expect(offersDoIt('ask', Array(4).fill(yes))).toBe(false);
    expect(offersDoIt('ask', [...Array(4).fill(yes), { approved: true, edited: true }])).toBe(
      false,
    );
    expect(offersDoIt('ask', [{ approved: false, edited: false }, ...Array(5).fill(yes)])).toBe(
      false,
    );
    expect(offersDoIt('do', Array(5).fill(yes))).toBe(false);
  });
});

describe('when a client may get an automatic message', () => {
  const at = (iso: string, zone = 'Asia/Kolkata', last?: string) =>
    contactTime(new Date(iso), zone, last ? new Date(last) : null).toISOString();

  it('sends now between 09:00 and 19:00 where they are', () => {
    expect(at('2026-10-26T03:30:00Z')).toBe('2026-10-26T03:30:00.000Z'); // 09:00 IST
    expect(at('2026-10-26T13:29:00Z')).toBe('2026-10-26T13:29:00.000Z'); // 18:59 IST
  });
  it('waits for 09:00 before and after that', () => {
    expect(at('2026-10-26T03:29:00Z')).toBe('2026-10-26T03:30:00.000Z');
    expect(at('2026-10-26T13:30:00Z')).toBe('2026-10-27T03:30:00.000Z'); // 19:00 IST
    expect(at('2026-10-31T20:00:00Z', 'Europe/London')).toBe('2026-11-01T09:00:00.000Z');
  });
  it('sends one a day', () => {
    expect(at('2026-10-26T09:00:00Z', 'Asia/Kolkata', '2026-10-26T04:00:00Z')).toBe(
      '2026-10-27T03:30:00.000Z',
    );
    expect(at('2026-10-27T09:00:00Z', 'Asia/Kolkata', '2026-10-26T04:00:00Z')).toBe(
      '2026-10-27T09:00:00.000Z',
    );
  });
});

describe('what comes next', () => {
  it('says what happens and what will wait', () => {
    expect(nextLine('When Priya approves', ['Build starts'], ['a ₹1,20,000 invoice'])).toBe(
      'When Priya approves, Build starts. Then a ₹1,20,000 invoice will be ready for you.',
    );
    expect(nextLine('When Acme signs', [], ['the project', 'an invoice'])).toBe(
      'When Acme signs, the project and an invoice will be ready for you.',
    );
    expect(nextLine('When Acme signs', ['the project is created'], [])).toBe(
      'When Acme signs, the project is created.',
    );
    expect(nextLine('When Acme signs', [], [])).toBeNull();
  });
});
