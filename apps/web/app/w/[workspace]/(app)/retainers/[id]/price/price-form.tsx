'use client';

import { formatMoney, RETAINER_PER, retainerAmount, type RetainerEvery } from '@agency-os/core';
import { buttonVariants, Checkbox, Select } from '@agency-os/ui';
import Link from 'next/link';
import { useActionState, useState } from 'react';
import { FormMessage, Submit } from '@/components/workspace/form-bits';
import { LineItems, linesFrom } from '@/components/workspace/line-items';
import { checkLines, type LineFields } from '@/lib/forms';
import { retainerLines } from '@/lib/retainer-forms';
import { changePriceAction, type LinesFormState } from '../../actions';

export function PriceForm({
  slug,
  id,
  currency,
  every,
  dates,
  defaultFrom,
  lines: start,
  cancelHref,
}: {
  slug: string;
  id: string;
  currency: string;
  every: RetainerEvery;
  /** The first day of each period that isn't billed yet. */
  dates: { value: string; label: string }[];
  defaultFrom: string;
  lines: LineFields[];
  cancelHref: string;
}) {
  const [state, action] = useActionState<LinesFormState, FormData>(
    changePriceAction.bind(null, slug, id),
    {},
  );
  const v = state.values ?? {};
  const e = state.errors ?? {};
  const [lines, setLines] = useState<LineFields[]>(() => (v.lines ? linesFrom(v.lines) : start));
  const amount = retainerAmount(retainerLines(checkLines(lines, currency).lines));
  return (
    <form
      action={action}
      className="grid gap-4"
      noValidate
      // React resets a form after its action, and the checkbox listens for it too: keep what was
      // picked when a save fails.
      onResetCapture={(ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      }}
    >
      <FormMessage state={state} title="The price wasn’t changed" />
      <Select
        label="From"
        name="fromOn"
        options={dates}
        defaultValue={v.fromOn ?? defaultFrom}
        hint="The first day of a period. Earlier periods keep their price."
        error={e.fromOn}
        containerClassName="max-w-64"
      />
      <LineItems
        lines={lines}
        onChange={setLines}
        currency={currency}
        error={e.lines}
        lineErrors={state.lineErrors}
      />
      <p className="text-body" aria-live="polite">
        New price:{' '}
        <strong className="font-semibold tabular-nums">{formatMoney(amount, currency)}</strong>{' '}
        {RETAINER_PER[every]} before GST
      </p>
      <Checkbox
        name="tellClient"
        label="Show the client the new price before it starts"
        description="They see the price and its date in their portal. No email is sent."
        defaultChecked={v.tellClient === 'on'}
      />
      <div className="flex flex-wrap justify-end gap-2">
        <Link href={cancelHref} className={buttonVariants({ variant: 'ghost' })}>
          Cancel
        </Link>
        <Submit>Change price</Submit>
      </div>
    </form>
  );
}
