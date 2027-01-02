import { InvoiceSummary } from '@agency-os/ui';
import type { InvoiceTotals } from '@agency-os/core';

type Place = 'same' | 'other' | 'abroad';

const PLACES: { value: Place; label: string; type: string; note: string; shown: string }[] = [
  {
    value: 'same',
    label: 'Your state',
    type: 'Tax invoice',
    note: 'CGST and SGST, half each, because the client is in your state.',
    shown: 'group-has-[[value=same]:checked]/gst:visible',
  },
  {
    value: 'other',
    label: 'Another state',
    type: 'Tax invoice',
    note: 'IGST, because the client is in another state.',
    shown: 'group-has-[[value=other]:checked]/gst:visible',
  },
  {
    value: 'abroad',
    label: 'Abroad',
    type: 'Export invoice',
    note: 'No GST under your LUT, in the client’s currency, with the rupee value beside it.',
    shown: 'group-has-[[value=abroad]:checked]/gst:visible',
  },
];

/**
 * One piece of work, billed to a client in three places. Plain radio buttons choose which
 * invoice shows, in CSS alone, so the page needs no script for it. All three take the same
 * space, so choosing one never moves the page.
 */
export function GstExample({ totals }: { totals: Record<Place, InvoiceTotals> }) {
  return (
    <div className="group/gst grid min-w-0 gap-4">
      <fieldset className="grid">
        <legend className="mb-2 text-body-medium">Where the client is</legend>
        <div className="inline-flex gap-0.5 justify-self-start rounded-md bg-muted p-0.75 max-sm:w-full">
          {PLACES.map((p) => (
            <label
              key={p.value}
              className="inline-flex h-control-xl cursor-pointer items-center justify-center rounded-sm px-3 text-body font-medium whitespace-nowrap text-muted-foreground transition-[background-color,color,box-shadow] duration-120 hover:text-foreground has-checked:bg-card has-checked:text-foreground has-checked:shadow-sm has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring max-sm:flex-auto max-sm:px-2 sm:h-control-md"
            >
              <input
                type="radio"
                name="client-place"
                value={p.value}
                defaultChecked={p.value === 'same'}
                aria-describedby={`gst-${p.value}`}
                className="sr-only"
              />
              {p.label}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid">
        {PLACES.map((p) => (
          <div
            key={p.value}
            className={`invisible grid content-start gap-4 [grid-area:1/1] ${p.shown}`}
          >
            <p id={`gst-${p.value}`} className="min-h-10 text-body text-muted-foreground">
              {p.note}
            </p>
            <InvoiceSummary
              type={p.type}
              totals={totals[p.value]}
              lutArn={p.value === 'abroad' ? 'EXAMPLE' : undefined}
              exchangeRate={p.value === 'abroad' ? '84.20' : undefined}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
