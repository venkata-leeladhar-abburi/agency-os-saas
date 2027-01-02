// The "Next" line on a record: what its automations will do after the step in front of you, in
// the workspace's own settings. Money is passed in as text, and left out for people who may not
// see it.
import type { AutomationKey, AutomationMode } from './catalogue';
import { nextLine } from './plan';

type ModeOf = (key: AutomationKey) => AutomationMode;

/** Sorts what follows into what happens by itself and what waits for approval. */
function follow(
  when: string,
  modeOf: ModeOf,
  steps: { key: AutomationKey; does: string; prepares: string; if: boolean }[],
) {
  const on = steps.filter((s) => s.if);
  return nextLine(
    when,
    on.filter((s) => modeOf(s.key) === 'do').map((s) => s.does),
    on.filter((s) => modeOf(s.key) === 'ask').map((s) => s.prepares),
  );
}

/** On an open proposal: what the signature starts. */
export function nextAfterSigning(
  p: { client: string; advance: string | null; invited: boolean },
  modeOf: ModeOf,
) {
  // The advance is part of the project's billing plan, so it follows once the project is there.
  const advance = p.advance !== null && modeOf('project_from_proposal') === 'do';
  return follow(`When ${p.client} signs`, modeOf, [
    {
      key: 'project_from_proposal',
      does: 'the project is created from your phases',
      prepares: 'the project',
      if: true,
    },
    {
      key: 'advance_invoice',
      does: `a ${p.advance} advance invoice is drafted`,
      prepares: `a ${p.advance} advance invoice`,
      if: advance,
    },
    {
      key: 'portal_invite',
      does: 'they are invited to the portal',
      prepares: 'their portal invite',
      if: !p.invited,
    },
  ]);
}

/** On a project: what the sign-off in front of it starts. */
export function nextAfterApproval(
  p: { approver: string; phase: string; next: string | null; invoice: string | null },
  modeOf: ModeOf,
) {
  return follow(`When ${p.approver} approves ${p.phase}`, modeOf, [
    {
      key: 'next_phase',
      does: `${p.next} starts`,
      prepares: `the start of ${p.next}`,
      if: p.next !== null,
    },
    {
      key: 'phase_invoice',
      does: `a ${p.invoice} invoice is drafted`,
      prepares: `a ${p.invoice} invoice`,
      if: p.invoice !== null,
    },
  ]);
}

/** On the advance invoice: what its payment starts. */
export function nextAfterPayment(p: { phase: string }, modeOf: ModeOf) {
  return follow('When this invoice is paid', modeOf, [
    {
      key: 'first_phase',
      does: `${p.phase} starts and the team is told`,
      prepares: `the start of ${p.phase}`,
      if: true,
    },
  ]);
}
