import { describeDue, formatMoney, formatPercentBp, type BillingState } from '@agency-os/core';
import { Badge, buttonVariants, Card, type BadgeProps } from '@agency-os/ui';
import Link from 'next/link';
import type { ProjectBilling } from '@/lib/data/billing';
import { BILLING_STATE_LABELS } from '@/lib/data/views';

const TONE: Record<BillingState, BadgeProps['tone']> = {
  later: 'outline',
  ready: 'brand',
  draft: 'neutral',
  sent: 'info',
  paid: 'success',
};

/** The parts the project is billed in: what each comes to, where it stands and its invoice. */
export function BillingCard({
  slug,
  billing,
  primary,
}: {
  slug: string;
  billing: ProjectBilling;
  /** Creating the invoice is the screen's main action (nothing else is). */
  primary: boolean;
}) {
  const taxed = billing.rows.some(
    (r) => r.totalMinor !== r.lines.reduce((sum, l) => sum + l.amountMinor, 0n),
  );
  const money = (minor: bigint) => formatMoney(minor, billing.currency);
  return (
    <Card
      title="Billing"
      description={`${taxed ? 'Amounts include GST. ' : ''}${money(billing.invoicedMinor)} of ${money(billing.totalMinor)} invoiced, ${money(billing.paidMinor)} paid.`}
      id="billing"
      flush
    >
      <ul className="grid p-0">
        {billing.rows.map((part) => {
          const next = billing.canBill && part.state === 'ready' && part.id === billing.next?.id;
          return (
            <li
              key={part.id}
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-border px-5 py-3 max-sm:px-4"
            >
              <div className="min-w-0">
                <p className="text-body font-medium [overflow-wrap:anywhere]">
                  {part.label}{' '}
                  <span className="font-normal text-muted-foreground tabular-nums">
                    {formatPercentBp(part.percentBp)}
                  </span>
                </p>
                <p className="text-body-sm text-muted-foreground">{describeDue(part.due)}</p>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <span className="text-body tabular-nums">{money(part.totalMinor)}</span>
                <Badge tone={TONE[part.state]}>{BILLING_STATE_LABELS[part.state]}</Badge>
                {part.invoiceId ? (
                  <Link href={`/w/${slug}/invoices/${part.invoiceId}`} className="text-body-sm">
                    {part.invoiceNumber ?? 'Open draft'}
                    <span className="sr-only"> for {part.label}</span>
                  </Link>
                ) : null}
                {next ? (
                  <Link
                    href={`/w/${slug}/invoices/new?part=${part.id}`}
                    className={buttonVariants({ variant: primary ? 'primary' : 'secondary' })}
                  >
                    Create invoice
                    <span className="sr-only"> for {part.label}</span>
                  </Link>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
