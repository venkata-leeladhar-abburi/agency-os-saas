'use client';

import {
  formatDate,
  formatMoney,
  formatPeriod,
  periodIsBilled,
  RETAINER_EVERY_LABELS,
  RETAINER_MONTHS,
  billingDate,
  retainerAmount,
  retainerInvoiceLines,
  retainerPeriods,
  type RetainerEvery,
  type RetainerFirst,
  type RetainerTerms,
  type RetainerTiming,
} from '@agency-os/core';
import { buttonVariants, Card, Input, Select } from '@agency-os/ui';
import Link from 'next/link';
import { useActionState, useState } from 'react';
import { FormMessage, Submit } from '@/components/workspace/form-bits';
import { LineItems, linesFrom } from '@/components/workspace/line-items';
import { RETAINER_FIRST_LABELS, RETAINER_TIMING_LABELS } from '@/lib/data/retainer-views';
import { checkLines, type LineFields } from '@/lib/forms';
import { isBillingDay, retainerLines } from '@/lib/retainer-forms';
import { createRetainerAction, type LinesFormState } from '../actions';

const options = <T extends string>(labels: Record<T, string>) =>
  (Object.keys(labels) as T[]).map((value) => ({ value, label: labels[value] }));

export function RetainerForm({
  slug,
  quoteId,
  clients,
  projects,
  today,
  cancelHref,
  defaults,
}: {
  slug: string;
  /** The quote it is filled in from; the action reads it again. */
  quoteId: string | null;
  clients: { id: string; name: string; currency: string }[];
  projects: { id: string; name: string; clientId: string }[];
  today: string;
  cancelHref: string;
  defaults: { clientId?: string; name?: string; lines?: LineFields[] };
}) {
  const [state, action] = useActionState<LinesFormState, FormData>(
    createRetainerAction.bind(null, slug, quoteId),
    {},
  );
  const v = state.values ?? {};
  const e = state.errors ?? {};
  const [clientId, setClientId] = useState(v.clientId ?? defaults.clientId ?? '');
  const [every, setEvery] = useState(v.every ?? 'month');
  const [timing, setTiming] = useState(v.timing ?? 'advance');
  const [first, setFirst] = useState(v.first ?? 'days');
  const [startsOn, setStartsOn] = useState(v.startsOn ?? today);
  const [endsOn, setEndsOn] = useState(v.endsOn ?? '');
  const [day, setDay] = useState(v.billingDay ?? '1');
  const [lines, setLines] = useState<LineFields[]>(() =>
    v.lines ? linesFrom(v.lines) : (defaults.lines ?? linesFrom(undefined)),
  );
  const client = clients.find((c) => c.id === clientId);
  const currency = client?.currency ?? 'INR';
  const own = projects.filter((p) => p.clientId === clientId);

  const terms: RetainerTerms | null =
    /^\d{4}-\d{2}-\d{2}$/.test(startsOn) && isBillingDay(day)
      ? {
          startsOn,
          endsOn: endsOn >= startsOn ? endsOn : null,
          billingDay: Number(day),
          every: every as RetainerEvery,
          timing: timing as RetainerTiming,
          first: first as RetainerFirst,
          pausedOn: null,
          pauses: [],
        }
      : null;
  const periods = terms
    ? retainerPeriods(
        terms,
        billingDate(startsOn, terms.billingDay, RETAINER_MONTHS[terms.every] * 3),
      ).slice(0, 3)
    : [];
  // Only days before the first billing day need a choice.
  const partial = Boolean(periods[0]?.partial);
  const valid = retainerLines(checkLines(lines, currency).lines);
  const amount = retainerAmount(valid);

  return (
    <form
      action={action}
      className="grid gap-4 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]"
      noValidate
      // React resets a form after its action, which would move selects back to their first option.
      onReset={(ev) => ev.preventDefault()}
    >
      <div className="grid content-start gap-4">
        <FormMessage state={state} title="The retainer wasn’t created" />
        <div className="grid gap-4 sm:grid-cols-2">
          {quoteId ? (
            <>
              <Input
                label="Client"
                value={client?.name ?? ''}
                readOnly
                hint={`Set by the quote. Billed in ${currency}.`}
              />
              <input type="hidden" name="clientId" value={clientId} />
            </>
          ) : (
            <Select
              label="Client"
              name="clientId"
              required
              placeholder="Choose a client"
              options={clients.map((c) => ({ value: c.id, label: c.name }))}
              value={clientId}
              onChange={(ev) => setClientId(ev.target.value)}
              error={e.clientId}
              hint={client ? `Billed in ${currency}.` : undefined}
            />
          )}
          <Input
            label="Name"
            name="name"
            required
            placeholder="e.g. Website care"
            defaultValue={v.name ?? defaults.name}
            hint="The client sees this name."
            error={e.name}
          />
          {own.length ? (
            <Select
              label="Project"
              name="projectId"
              // A new client has other projects, so the choice starts again.
              key={clientId}
              options={[
                { value: '', label: 'No project' },
                ...own.map((p) => ({ value: p.id, label: p.name })),
              ]}
              defaultValue={own.some((p) => p.id === v.projectId) ? v.projectId : ''}
              error={e.projectId}
            />
          ) : null}
          <Select
            label="How often"
            name="every"
            options={options(RETAINER_EVERY_LABELS)}
            value={every}
            onChange={(ev) => setEvery(ev.target.value)}
            error={e.every}
          />
          <Input
            label="Start"
            name="startsOn"
            type="date"
            value={startsOn}
            onChange={(ev) => setStartsOn(ev.target.value)}
            error={e.startsOn}
          />
          <Input
            label="End"
            name="endsOn"
            type="date"
            optional
            value={endsOn}
            onChange={(ev) => setEndsOn(ev.target.value)}
            hint="The last day it covers. Empty means it runs until you end it."
            error={e.endsOn}
          />
          <Input
            label="Billing day"
            name="billingDay"
            inputMode="numeric"
            value={day}
            onChange={(ev) => setDay(ev.target.value)}
            hint="1 to 31. A shorter month uses its last day."
            error={e.billingDay}
          />
          <Select
            label="When to bill"
            name="timing"
            options={options(RETAINER_TIMING_LABELS)}
            value={timing}
            onChange={(ev) => setTiming(ev.target.value)}
            error={e.timing}
          />
          {partial ? (
            <Select
              label="Days before the first billing day"
              name="first"
              options={options(RETAINER_FIRST_LABELS)}
              value={first}
              onChange={(ev) => setFirst(ev.target.value)}
              error={e.first}
            />
          ) : null}
        </div>
        <LineItems
          lines={lines}
          onChange={setLines}
          currency={currency}
          error={e.lines}
          lineErrors={state.lineErrors}
        />
        <p className="text-body-sm text-muted-foreground">
          The lines are the price of one full period. GST is added on each invoice where it applies.
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <Link href={cancelHref} className={buttonVariants({ variant: 'ghost' })}>
            Cancel
          </Link>
          <Submit>Create retainer</Submit>
        </div>
      </div>
      <Card
        title="What gets billed"
        description="The first periods, before GST. You create each draft invoice when its day comes."
        className="self-start"
        flush
      >
        {terms ? (
          <ul className="grid p-0" aria-label="First periods">
            {periods.map((p) => (
              <li
                key={p.startsOn}
                className="flex items-start justify-between gap-4 border-t border-border px-5 py-3 max-sm:px-4"
              >
                <span className="grid">
                  <span className="text-body font-medium">{formatPeriod(p)}</span>
                  <span className="text-body-sm text-muted-foreground">
                    {periodIsBilled(terms, p) ? `Billed on ${formatDate(p.billOn)}` : 'Free'}
                    {p.partial ? `, ${p.partial.days} of ${p.partial.ofDays} days` : ''}
                  </span>
                </span>
                <span className="text-body tabular-nums">
                  {formatMoney(
                    periodIsBilled(terms, p)
                      ? retainerAmount(retainerInvoiceLines(terms, p, valid))
                      : 0n,
                    currency,
                  )}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-5 pb-5 text-body-sm text-muted-foreground max-sm:px-4">
            Enter a start date and a billing day to see the first periods.
          </p>
        )}
        {amount === 0n && terms ? (
          <p className="border-t border-border px-5 py-3 text-body-sm text-muted-foreground max-sm:px-4">
            Add a line with a rate to see the amounts.
          </p>
        ) : null}
      </Card>
    </form>
  );
}
