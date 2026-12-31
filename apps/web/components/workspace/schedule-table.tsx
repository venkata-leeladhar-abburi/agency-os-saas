import {
  describeDue,
  formatMoney,
  formatPercentBp,
  splitQuote,
  type InvoiceTotals,
  type PaymentSchedule,
} from '@agency-os/core';
import { cn } from '@agency-os/ui';

/** A quote's payment schedule to read: each part, when it's due and what it comes to. */
export function ScheduleTable({
  schedule,
  totals,
  className,
}: {
  schedule: PaymentSchedule;
  totals: InvoiceTotals;
  className?: string;
}) {
  const gst = totals.treatment === 'intra' || totals.treatment === 'inter';
  return (
    <div
      className={cn(
        'rounded-lg border border-border bg-card p-5 text-card-foreground max-sm:p-4',
        className,
      )}
    >
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-body">
          <caption className="pb-4 text-left text-overline-caps text-muted-foreground">
            Payment schedule
          </caption>
          <thead>
            <tr className="border-b border-border text-caption text-muted-foreground">
              <th scope="col" className="pb-2 text-left font-medium">
                Part
              </th>
              <th scope="col" className="pb-2 pl-3 text-left font-medium">
                When it’s due
              </th>
              <th scope="col" className="pb-2 pl-3 text-right font-medium">
                {gst ? 'Amount with GST' : 'Amount'}
              </th>
            </tr>
          </thead>
          <tbody>
            {splitQuote(totals, schedule).map((part, i) => (
              <tr key={i} className="border-b border-border align-top last:border-0">
                <th scope="row" className="py-2.5 text-left font-medium">
                  {part.label}
                  <span className="block text-body-sm font-normal text-muted-foreground tabular-nums">
                    {formatPercentBp(part.percentBp)}
                  </span>
                </th>
                <td className="py-2.5 pl-3">{describeDue(part.due)}</td>
                <td className="py-2.5 pl-3 text-right whitespace-nowrap tabular-nums">
                  {formatMoney(part.totalMinor, totals.currency)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
