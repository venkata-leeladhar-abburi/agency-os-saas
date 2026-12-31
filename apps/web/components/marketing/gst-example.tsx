'use client';

import { InvoiceSummary, Segmented } from '@agency-os/ui';
import type { InvoiceTotals } from '@agency-os/core';
import { useState } from 'react';

type Place = 'same' | 'other' | 'abroad';

const PLACES: { value: Place; label: string; type: string; note: string }[] = [
  {
    value: 'same',
    label: 'Your state',
    type: 'Tax invoice',
    note: 'CGST and SGST, half each, because the client is in your state.',
  },
  {
    value: 'other',
    label: 'Another state',
    type: 'Tax invoice',
    note: 'IGST, because the client is in another state.',
  },
  {
    value: 'abroad',
    label: 'Abroad',
    type: 'Export invoice',
    note: 'No GST under your LUT, in the client’s currency, with the rupee value beside it.',
  },
];

/** One piece of work, billed to a client in three places. The invoice follows the choice. */
export function GstExample({ totals }: { totals: Record<Place, InvoiceTotals> }) {
  const [place, setPlace] = useState<Place>('same');
  const { type, note } = PLACES.find((p) => p.value === place)!;
  return (
    <div className="grid min-w-0 gap-3">
      <Segmented<Place>
        label="Where the client is"
        value={place}
        onValueChange={setPlace}
        items={PLACES}
        className="justify-self-start max-sm:w-full max-sm:[&>button]:h-control-xl max-sm:[&>button]:flex-1 max-sm:[&>button]:justify-center"
      />
      <p role="status" className="min-h-10 text-body text-muted-foreground">
        {note}
      </p>
      {/* All three take the same space, so choosing one never moves the page. */}
      <div className="grid">
        {PLACES.map((p) => (
          <InvoiceSummary
            key={p.value}
            type={p.value === place ? type : p.type}
            totals={totals[p.value]}
            lutArn={p.value === 'abroad' ? 'EXAMPLE' : undefined}
            exchangeRate={p.value === 'abroad' ? '84.20' : undefined}
            className={
              p.value === place
                ? '[grid-area:1/1] content-start'
                : 'invisible [grid-area:1/1] content-start'
            }
          />
        ))}
      </div>
    </div>
  );
}
