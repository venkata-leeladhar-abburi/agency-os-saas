import { formatDate } from '@agency-os/core';
import { Badge, Card } from '@agency-os/ui';
import type { PortalPlan } from '@/lib/data/retainer-views';

/** What the client pays for regularly: the price, the next invoice and any new price to come. */
export function PlanCard({ plans }: { plans: PortalPlan[] }) {
  return (
    <Card
      title={plans.length === 1 ? 'Your plan' : 'Your plans'}
      as="h2"
      description="Tax is added on the invoice where it applies."
      flush
    >
      <ul className="grid p-0">
        {plans.map((p) => (
          <li key={p.id} className="grid gap-1 border-t border-border px-5 py-3 max-sm:px-4">
            <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <span className="text-body font-medium [overflow-wrap:anywhere]">{p.name}</span>
              <span className="text-body tabular-nums">{p.price}</span>
            </span>
            {p.paused ? (
              <span>
                <Badge size="sm" tone="warning">
                  Paused
                </Badge>
              </span>
            ) : null}
            <span className="text-body-sm text-muted-foreground">
              {[
                p.startsOn ? `Starts ${p.startsOn}` : null,
                p.nextOn ? `Next invoice around ${formatDate(p.nextOn)}` : null,
                p.endsOn ? `Ends ${formatDate(p.endsOn)}` : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
            {p.change ? (
              <span className="text-body-sm">
                New price from {formatDate(p.change.fromOn)}: {p.change.price}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
    </Card>
  );
}
