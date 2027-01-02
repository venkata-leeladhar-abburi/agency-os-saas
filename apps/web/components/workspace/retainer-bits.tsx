import { formatDate, type RetainerStatus } from '@agency-os/core';
import { LockSimple } from '@phosphor-icons/react/dist/ssr';
import { Badge, buttonVariants, EmptyState, PageHeader, type BadgeProps } from '@agency-os/ui';
import Link from 'next/link';
import {
  RETAINER_STATUS_LABELS,
  type RetainerPeriodLabel,
  type RetainerRow,
} from '@/lib/data/retainer-views';

export const RETAINER_TONE: Record<RetainerStatus, BadgeProps['tone']> = {
  scheduled: 'info',
  active: 'success',
  paused: 'warning',
  ended: 'neutral',
};

export const PERIOD_TONE: Record<RetainerPeriodLabel, BadgeProps['tone']> = {
  upcoming: 'outline',
  ready: 'brand',
  free: 'neutral',
  paused: 'neutral',
  draft: 'neutral',
  sent: 'info',
  overdue: 'danger',
  part_paid: 'info',
  paid: 'success',
};

/** Retainers in a list: who it's for, what it costs, when it's billed next and where it stands. */
export function RetainerList({
  rows,
  base,
  showClient = true,
}: {
  rows: RetainerRow[];
  /** "/w/<slug>/retainers". */
  base: string;
  showClient?: boolean;
}) {
  return (
    <ul className="grid divide-y divide-border p-0">
      {rows.map((r) => (
        <li key={r.id}>
          <Link
            href={`${base}/${r.id}`}
            className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-3 text-foreground no-underline hover:bg-accent max-sm:px-4"
          >
            <span className="grid min-w-0">
              <span className="text-body font-medium [overflow-wrap:anywhere]">{r.name}</span>
              <span className="text-body-sm text-muted-foreground">
                {showClient ? `${r.client} · ` : ''}
                {r.price}
              </span>
            </span>
            <span className="flex flex-wrap items-center gap-x-3 gap-y-2">
              {r.ready === 0 && r.nextOn && r.status !== 'paused' ? (
                <span className="text-body-sm text-muted-foreground">
                  Next billing day {formatDate(r.nextOn)}
                </span>
              ) : null}
              {r.ready > 0 ? <Badge tone="brand">{r.ready} ready to bill</Badge> : null}
              <Badge dot tone={RETAINER_TONE[r.status]}>
                {RETAINER_STATUS_LABELS[r.status]}
              </Badge>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** For a role that can't open this page: why, and where to go. */
export function NoRetainerAccess({ slug, write }: { slug: string; write?: boolean }) {
  return (
    <>
      <PageHeader title={write ? 'New retainer' : 'Retainers'} className="mb-4" />
      <div className="rounded-lg border border-border bg-card">
        <EmptyState
          icon={LockSimple}
          title={write ? 'You can’t create retainers' : 'You don’t have access to retainers'}
          action={
            <Link href={`/w/${slug}`} className={buttonVariants({})}>
              Go to Today
            </Link>
          }
        >
          {write
            ? 'Your role can’t write invoices. Ask an owner or admin to do it, or to change your role.'
            : 'Your role doesn’t include invoices. Ask an owner or admin if you need them.'}
        </EmptyState>
      </div>
    </>
  );
}
