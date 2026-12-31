// @vitest-environment jsdom
// React resets a form when its action ends. After a failed save every choice has to be as the
// person left it: a select that jumps back to its first option saves the wrong thing next time.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

/** An action that always fails, answering with what was sent, as the real ones do. */
const failed = vi.hoisted(() => {
  const f = { answer: {} as Record<string, unknown>, sent: [] as FormData[] };
  const action = async (...args: unknown[]) => {
    const form = args.at(-1) as FormData;
    f.sent.push(form);
    const values = Object.fromEntries([...form].filter(([, v]) => typeof v === 'string'));
    return { errors: { form: 'x' }, values, ...f.answer };
  };
  return Object.assign(f, { action });
});

vi.mock('./w/[workspace]/(app)/clients/actions', () => ({ createClientAction: failed.action }));
vi.mock('./w/[workspace]/(app)/leads/actions', () => ({ createLeadAction: failed.action }));
vi.mock('./w/[workspace]/(app)/tasks/actions', () => ({ createTaskAction: failed.action }));
vi.mock('./w/[workspace]/(app)/invoices/actions', () => ({ recordPaymentAction: failed.action }));
vi.mock('./w/[workspace]/(app)/leads/import/actions', () => ({ importLeadsAction: failed.action }));
vi.mock('./f/[workspace]/actions', () => ({ enquiryAction: failed.action }));
vi.mock('./w/[workspace]/(app)/settings/actions', () => ({ savePrefsAction: failed.action }));
vi.mock('./w/[workspace]/(app)/settings/members/actions', () => ({
  inviteAction: failed.action,
  changeRoleAction: failed.action,
}));
vi.mock('./(auth)/setup/actions', () => ({ setUpWorkspace: failed.action }));

import { ItemForm } from '@/components/knowledge/item-form';
import { SetupForm } from './(auth)/setup/setup-form';
import { EnquiryForm } from './f/[workspace]/enquiry-form';
import { NewClientForm } from './w/[workspace]/(app)/clients/new/new-client-form';
import { PaymentDialog } from './w/[workspace]/(app)/invoices/[id]/payment-dialog';
import { ImportWizard } from './w/[workspace]/(app)/leads/import/import-wizard';
import { NewLeadForm } from './w/[workspace]/(app)/leads/new/new-lead-form';
import { InviteForm, RoleSelect } from './w/[workspace]/(app)/settings/members/member-panels';
import { NotificationPrefs } from './w/[workspace]/(app)/settings/notification-prefs';
import { NewTaskForm } from './w/[workspace]/(app)/tasks/new/new-task-form';

beforeAll(() => {
  // Radix's checkbox and switch measure themselves; jsdom can't.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(() => {
  cleanup();
  failed.sent = [];
  failed.answer = {};
});

const field = (name: string | RegExp) =>
  screen.getByLabelText(name) as HTMLInputElement & HTMLSelectElement;
const choose = (name: string | RegExp, value: string) =>
  fireEvent.change(field(name), { target: { value } });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

/** Submits, waits for the action to fail and React's reset to have run. */
async function submit(name: string | RegExp) {
  const before = failed.sent.length;
  click(name);
  await waitFor(() => expect(failed.sent).toHaveLength(before + 1));
  await new Promise((r) => setTimeout(r, 20));
}

describe('a failed save keeps every choice', () => {
  it('new client', async () => {
    render(<NewClientForm slug="x" />);
    choose(/^Client name/, 'Kite');
    choose(/^Country/, 'US');
    await submit('Add client');
    expect(field(/^Country/).value).toBe('US');
    expect(field(/^Client name/).value).toBe('Kite');
  });

  it('new lead', async () => {
    render(<NewLeadForm slug="x" defaultFollowUp="2026-11-02" />);
    choose(/^Source/, 'instagram');
    choose(/^Service/, 'SEO');
    await submit('Add lead');
    expect(field(/^Source/).value).toBe('instagram');
    expect(field(/^Service/).value).toBe('SEO');
  });

  it('new task', async () => {
    const projects = [
      { id: 'a', name: 'A', phases: ['Design'] },
      { id: 'b', name: 'B', phases: ['Build', 'Launch'] },
    ];
    render(<NewTaskForm slug="x" projects={projects} people={['Asha', 'Ravi']} defaults={{}} />);
    choose(/^Project/, 'b');
    choose(/^Phase/, 'Launch');
    choose(/^Assignee/, 'Ravi');
    choose(/^Priority/, 'high');
    await submit('Add task');
    expect(field(/^Project/).value).toBe('b');
    expect(field(/^Phase/).value).toBe('Launch');
    expect(field(/^Assignee/).value).toBe('Ravi');
    expect(field(/^Priority/).value).toBe('high');
  });

  it('record a payment', async () => {
    render(
      <PaymentDialog
        slug="x"
        id="1"
        number="INV-1"
        due="100.00"
        dueText="₹100"
        today="2026-11-02"
        isExport={false}
      />,
    );
    click(/Record payment/);
    choose(/^Paid by|^Method|^How/, 'upi');
    await submit(/^Record payment/);
    expect(field(/^Paid by|^Method|^How/).value).toBe('upi');
  });

  it('public enquiry', async () => {
    render(<EnquiryForm workspace="x" formKey="k" />);
    const [service, budget] = screen.getAllByRole('combobox') as HTMLSelectElement[];
    fireEvent.change(service!, { target: { value: 'SEO' } });
    const picked = budget!.options[2]!.value;
    fireEvent.change(budget!, { target: { value: picked } });
    fireEvent.click(screen.getByRole('checkbox'));
    await submit(/Send/);
    expect(service!.value).toBe('SEO');
    expect(budget!.value).toBe(picked);
    expect(screen.getByRole('checkbox').getAttribute('aria-checked')).toBe('true');
  });

  it('knowledge base item', async () => {
    render(
      <ItemForm
        action={failed.action as never}
        folders={[]}
        clients={[{ id: 'c1', name: 'Kite' }]}
        canShareWithClients
        cancelHref="/"
      />,
    );
    const [kind] = screen.getAllByRole('combobox') as HTMLSelectElement[];
    fireEvent.change(kind!, { target: { value: kind!.options[3]!.value } });
    fireEvent.click(document.querySelector('input[name=visibility][value=clients]')!);
    fireEvent.click(document.querySelector('input[name=clientScope][value=some]')!);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Kite' }));
    await submit(/^(Save|Add)/);
    expect(kind!.selectedIndex).toBe(3);
    const radio = (name: string, value: string) =>
      document.querySelector<HTMLInputElement>(`input[name=${name}][value=${value}]`)!.checked;
    expect(radio('visibility', 'clients')).toBe(true);
    expect(radio('clientScope', 'some')).toBe(true);
    expect(screen.getByRole('checkbox', { name: 'Kite' }).getAttribute('aria-checked')).toBe(
      'true',
    );
  });

  it('inviting a member keeps the role, and clears once the invite is sent', async () => {
    render(<InviteForm slug="x" />);
    choose('Role', 'finance');
    choose('Email', 'asha');
    await submit('Invite member');
    expect(field('Role').value).toBe('finance');
    expect(field('Email').value).toBe('asha');
    failed.answer = { errors: undefined, values: undefined, done: 1 };
    await submit('Invite member');
    expect(field('Email').value).toBe('');
  });

  it('a member’s role shows the change, or the role they still have when it is refused', async () => {
    failed.answer = { errors: undefined, values: undefined, done: 1 };
    const props = { slug: 'x', memberId: '1', name: 'Asha' };
    const { rerender } = render(<RoleSelect {...props} {...{ role: 'member' as const }} />);
    choose('Role for Asha', 'finance');
    await waitFor(() => expect(failed.sent).toHaveLength(1));
    rerender(<RoleSelect {...props} {...{ role: 'finance' as const }} />);
    await new Promise((r) => setTimeout(r, 20));
    expect(field('Role for Asha').value).toBe('finance');
    failed.answer = { message: 'You’re the only owner.' };
    choose('Role for Asha', 'hr');
    await screen.findByText('You’re the only owner.');
    expect(field('Role for Asha').value).toBe('finance');
  });

  it('notification settings show what was saved', async () => {
    failed.answer = { errors: undefined, values: undefined, done: 1 };
    render(<NotificationPrefs slug="x" prefs={{} as never} />);
    const [first] = screen.getAllByRole('checkbox');
    fireEvent.click(first!);
    await submit('Save notification settings');
    expect(first!.getAttribute('aria-checked')).toBe('true');
  });

  it('lead import, matching the columns', async () => {
    failed.answer = { message: 'Pick which column has the name or the company.' };
    render(<ImportWizard slug="x" />);
    const file = new File(['Name,Town,Mail\nKite,Vizag,k@kite.in\n'], 'leads.csv');
    fireEvent.change(field('CSV file'), { target: { files: [file] } });
    await screen.findByLabelText('Field for Town');
    choose('Field for Town', 'notes');
    choose('Field for Mail', 'email');
    await submit(/^Import/);
    expect(field('Field for Name').value).toBe('name');
    expect(field('Field for Town').value).toBe('notes');
    expect(field('Field for Mail').value).toBe('email');
  });

  it('workspace setup: the country, services, GST choice and numbers', async () => {
    failed.answer = { field: 'gstin', error: 'That GSTIN has 3 characters. It needs 15.' };
    render(<SetupForm />);
    choose(/^Workspace name/, 'Kite Studio');
    click('Continue');
    fireEvent.click(screen.getByRole('checkbox', { name: 'SEO' }));
    click('Continue');
    choose(/^GSTIN/, '29A');
    choose(/^LUT ARN/, 'AD29');
    await submit('Create workspace');
    expect(field(/^GSTIN/).value).toBe('29A');
    expect(field(/^LUT ARN/).value).toBe('AD29');
    fireEvent.click(screen.getByRole('switch', { name: /registered for GST/ }));
    await submit('Create workspace');
    expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('false');
    expect(failed.sent[1]!.getAll('services')).toEqual(['SEO']);
    const seo = document.querySelector('button[role=checkbox][value=SEO]')!;
    expect(seo.getAttribute('aria-checked')).toBe('true');
  });

  it('workspace setup outside India', async () => {
    failed.answer = { error: 'The database isn’t connected. Try again in a minute.' };
    render(<SetupForm />);
    choose(/^Workspace name/, 'Kite Studio');
    choose(/^Country/, 'US');
    click('Continue');
    await submit('Create workspace');
    expect((document.querySelector('select[name=country]') as HTMLSelectElement).value).toBe('US');
  });
});
