'use client';

import { Badge, buttonVariants, Card, Input, Select } from '@agency-os/ui';
import Link from 'next/link';
import { useActionState } from 'react';
import { FormMessage, Submit } from '@/components/workspace/form-bits';
import { SYMBOL } from '@/components/workspace/line-items';
import { ScopeLists } from '@/components/workspace/scope-lists';
import { EMPTY_FORM } from '@/lib/form-state';
import { createProjectAction } from '../actions';

const TEMPLATES = [
  {
    value: 'seven_phases',
    name: 'Seven phases',
    text: 'Connect, Discover, Define, Design, Build, Launch, Grow, with client sign-offs.',
    tag: 'Default',
  },
  { value: 'blank', name: 'Blank', text: 'One phase, no sign-offs. Add your own.' },
];

export function NewProjectForm({
  slug,
  clients,
  people,
  from = null,
  filled,
  defaults,
}: {
  slug: string;
  clients: { id: string; name: string }[];
  people: string[];
  /** The proposal or quote it is started from; the action reads it again. */
  from?: { proposalId?: string; quoteId?: string } | null;
  /** What comes from there and can't be changed here. */
  filled?: {
    clientName: string;
    currency: string;
    scope: { included: string[]; excluded: string[] };
  };
  defaults: {
    clientId?: string;
    name?: string;
    budget?: string;
    startOn: string;
    dueOn: string;
  };
}) {
  const [state, action] = useActionState(createProjectAction.bind(null, slug, from), EMPTY_FORM);
  const v = state.values ?? {};
  const e = state.errors ?? {};
  return (
    <form
      action={action}
      className="grid gap-6"
      noValidate
      // React resets a form after its action, which moves selects back to their first option:
      // after a failed save the project would be for someone else. Keep what was picked.
      onReset={(ev) => ev.preventDefault()}
    >
      <FormMessage state={state} title="The project wasn’t created" />
      <fieldset className="grid gap-3 sm:grid-cols-2">
        <legend className="mb-2 text-title-sm">Template</legend>
        {TEMPLATES.map((t) => (
          <label
            key={t.value}
            className="grid cursor-pointer gap-1 rounded-lg border border-border bg-card p-4 has-checked:border-2 has-checked:border-primary"
          >
            <span className="flex items-center gap-2 text-body font-semibold">
              <input
                type="radio"
                name="template"
                value={t.value}
                defaultChecked={(v.template ?? 'seven_phases') === t.value}
                className="accent-(--primary)"
              />
              {t.name}
              {t.tag ? (
                <Badge size="sm" tone="brand">
                  {t.tag}
                </Badge>
              ) : null}
            </span>
            <span className="text-body-sm text-muted-foreground">{t.text}</span>
          </label>
        ))}
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <Input
          label="Project name"
          name="name"
          required
          placeholder="e.g. Kite & Co website"
          defaultValue={v.name ?? defaults.name}
          error={e.name}
        />
        {filled ? (
          <Input label="Client" value={filled.clientName} readOnly hint="Set by the quote." />
        ) : (
          <Select
            label="Client"
            name="clientId"
            required
            placeholder="Choose a client"
            options={clients.map((c) => ({ value: c.id, label: c.name }))}
            defaultValue={v.clientId ?? defaults.clientId ?? ''}
            error={e.clientId}
          />
        )}
        <Select
          label="Project lead"
          name="lead"
          options={people}
          defaultValue={v.lead ?? people[1] ?? people[0]}
          error={e.lead}
        />
        <Input
          label="Budget"
          name="budget"
          prefix={filled ? (SYMBOL[filled.currency] ?? filled.currency) : '₹'}
          inputMode={filled ? 'decimal' : 'numeric'}
          optional
          placeholder="e.g. 80,000"
          defaultValue={v.budget ?? defaults.budget}
          hint={filled ? 'The quote before GST.' : undefined}
          error={e.budget}
        />
        <Input
          label="Start"
          name="startOn"
          type="date"
          defaultValue={v.startOn ?? defaults.startOn}
          error={e.startOn}
        />
        <Input
          label="Due"
          name="dueOn"
          type="date"
          defaultValue={v.dueOn ?? defaults.dueOn}
          error={e.dueOn}
        />
      </div>
      {filled && (filled.scope.included.length || filled.scope.excluded.length) ? (
        <Card title="Scope" description="Copied to the project.">
          <ScopeLists scope={filled.scope} />
        </Card>
      ) : null}
      <div className="flex justify-end gap-2">
        <Link href={`/w/${slug}/projects`} className={buttonVariants({ variant: 'secondary' })}>
          Cancel
        </Link>
        <Submit>Create project</Submit>
      </div>
    </form>
  );
}
