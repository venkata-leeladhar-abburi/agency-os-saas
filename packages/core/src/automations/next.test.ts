import { describe, expect, it } from 'vitest';
import { AUTOMATIONS, type AutomationKey, type AutomationMode } from './catalogue';
import { nextAfterApproval, nextAfterPayment, nextAfterSigning } from './next';

const modes =
  (changed: Partial<Record<AutomationKey, AutomationMode>> = {}) =>
  (key: AutomationKey) =>
    changed[key] ?? AUTOMATIONS[key].default;

describe('the next line', () => {
  it('says what a signature starts, with the defaults', () => {
    expect(
      nextAfterSigning({ client: 'Acme Labs', advance: '₹47,200.00', invited: false }, modes()),
    ).toBe(
      'When Acme Labs signs, the project is created from your phases. Then a ₹47,200.00 advance invoice and their portal invite will be ready for you.',
    );
    expect(nextAfterSigning({ client: 'Acme Labs', advance: null, invited: true }, modes())).toBe(
      'When Acme Labs signs, the project is created from your phases.',
    );
  });

  it('leaves out the advance when the project isn’t created by itself', () => {
    expect(
      nextAfterSigning(
        { client: 'Acme Labs', advance: '₹47,200.00', invited: true },
        modes({ project_from_proposal: 'ask' }),
      ),
    ).toBe('When Acme Labs signs, the project will be ready for you.');
  });

  it('follows the settings on an approval', () => {
    const p = { approver: 'Priya', phase: 'Design', next: 'Build', invoice: '₹1,20,000.00' };
    expect(nextAfterApproval(p, modes())).toBe(
      'When Priya approves Design, Build starts. Then a ₹1,20,000.00 invoice will be ready for you.',
    );
    expect(nextAfterApproval(p, modes({ next_phase: 'off', phase_invoice: 'do' }))).toBe(
      'When Priya approves Design, a ₹1,20,000.00 invoice is drafted.',
    );
    expect(nextAfterApproval({ ...p, next: null, invoice: null }, modes())).toBeNull();
  });

  it('says nothing when the automation is off', () => {
    expect(nextAfterPayment({ phase: 'Discover' }, modes())).toBe(
      'When this invoice is paid, Discover starts and the team is told.',
    );
    expect(nextAfterPayment({ phase: 'Discover' }, modes({ first_phase: 'off' }))).toBeNull();
  });
});
