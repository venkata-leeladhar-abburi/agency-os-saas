import {
  addDays,
  formatDate,
  formatMoney,
  formatPeriod,
  nextRetainerPeriod,
  RETAINER_EVERY_LABELS,
  retainerPeriods,
  retainerStatus,
} from '@agency-os/core';
import { CalendarBlank, CurrencyInr, Tag, UsersThree } from '@phosphor-icons/react/dist/ssr';
import { Alert, Badge, buttonVariants, Card, RecordHeader } from '@agency-os/ui';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { NoRetainerAccess, PERIOD_TONE, RETAINER_TONE } from '@/components/workspace/retainer-bits';
import { exampleMode } from '@/lib/data';
import {
  billedTo,
  currentPrice,
  periodRows,
  priceDates,
  RETAINER_FIRST_LABELS,
  RETAINER_PERIOD_LABELS,
  RETAINER_STATUS_LABELS,
  RETAINER_TIMING_LABELS,
  retainerPriceText,
} from '@/lib/data/retainer-views';
import { getRetainer, retainerRights } from '@/lib/data/retainers';
import {
  BillPeriod,
  DeleteRetainer,
  EndRetainer,
  KeepRunning,
  PauseRetainer,
  RemovePrice,
  ResumeRetainer,
} from './retainer-actions';

type Props = {
  params: Promise<{ workspace: string; id: string }>;
  searchParams: Promise<{ periods?: string }>;
};

/** Periods shown before "Show all". */
const RECENT = 12;

export async function generateMetadata({ params }: Props) {
  const { workspace, id } = await params;
  const found = await getRetainer(id, workspace);
  return { title: `${found?.retainer.name ?? 'Retainer'} · Agency OS` };
}

export default async function RetainerPage({ params, searchParams }: Props) {
  const [{ workspace, id }, { periods: show }] = await Promise.all([params, searchParams]);
  const rights = await retainerRights(workspace);
  if (!rights.read) return <NoRetainerAccess slug={workspace} />;
  const found = await getRetainer(id, workspace);
  if (!found) notFound();
  const { retainer: r, today } = found;
  const { terms } = r;
  const base = `/w/${workspace}/retainers`;
  const status = retainerStatus(terms, today);
  const price = currentPrice(r, today);
  const later = r.prices.filter((p) => p.fromOn > price.fromOn);
  const rows = periodRows(r, today);
  const shown = show === 'all' ? rows : rows.filter((p, i) => i < RECENT || p.label === 'ready');
  // The oldest one that is ready is the next thing to do.
  const oldest = rows.findLast((p) => p.label === 'ready')?.id;
  const next = nextRetainerPeriod(terms, today);
  const last = billedTo(r);
  const open = rights.write && status !== 'ended';
  const current = retainerPeriods(terms, today).at(-1);
  const details: [string, string][] = [
    ['Start', formatDate(terms.startsOn)],
    ['End', terms.endsOn ? formatDate(terms.endsOn) : 'Runs until you end it'],
    ['How often', RETAINER_EVERY_LABELS[terms.every]],
    ['Billing day', String(terms.billingDay)],
    ['When to bill', RETAINER_TIMING_LABELS[terms.timing]],
    ...(rows.at(-1)?.partial
      ? [['First days', RETAINER_FIRST_LABELS[terms.first]] as [string, string]]
      : []),
  ];

  return (
    <div className="grid gap-6">
      <Link href={base} className="text-body-sm text-muted-foreground">
        ← All retainers
      </Link>
      <RecordHeader
        title={r.name}
        status={RETAINER_STATUS_LABELS[status]}
        statusTone={RETAINER_TONE[status]}
        meta={[
          {
            icon: UsersThree,
            text: <Link href={`/w/${workspace}/clients/${r.clientId}`}>{r.clientName}</Link>,
          },
          { icon: CurrencyInr, text: `${retainerPriceText(r, price.amountMinor)} before GST` },
          ...(next && status !== 'paused'
            ? [{ icon: CalendarBlank, text: `Next billing day ${formatDate(next.billOn)}` }]
            : []),
          ...(r.example && !exampleMode() ? [{ icon: Tag, text: 'Example' }] : []),
        ]}
        actions={
          open ? (
            <>
              {terms.pausedOn ? (
                <ResumeRetainer slug={workspace} id={r.id} name={r.name} />
              ) : (
                <PauseRetainer slug={workspace} id={r.id} name={r.name} />
              )}
              {priceDates(r, today).length ? (
                <Link href={`${base}/${r.id}/price`} className={buttonVariants({})}>
                  Change price
                </Link>
              ) : null}
              {terms.endsOn ? (
                <KeepRunning slug={workspace} id={r.id} name={r.name} />
              ) : (
                <EndRetainer
                  slug={workspace}
                  id={r.id}
                  name={r.name}
                  startsOn={terms.startsOn}
                  defaultEnd={current?.endsOn ?? addDays(terms.startsOn, 30)}
                />
              )}
            </>
          ) : undefined
        }
      />
      {terms.pausedOn && status === 'paused' ? (
        <Alert tone="warning" title={`Paused since ${formatDate(terms.pausedOn)}`}>
          Periods that start during the pause aren’t billed, now or later.
        </Alert>
      ) : null}
      {terms.endsOn && status !== 'ended' ? (
        <Alert tone="info" title={`It ends on ${formatDate(terms.endsOn)}`}>
          Nothing is billed for periods after that day.
        </Alert>
      ) : null}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <Card
          title="Periods"
          description="Amounts are before GST. Create the draft when a period is ready, then check and issue it."
          className="self-start"
          flush
        >
          <ul className="grid p-0">
            {shown.map((p) => {
              const dates = formatPeriod(p);
              return (
                <li
                  key={p.id}
                  className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-border px-5 py-3 max-sm:px-4"
                >
                  <div className="min-w-0">
                    <p className="text-body font-medium">{dates}</p>
                    <p className="text-body-sm text-muted-foreground">
                      {p.label === 'paused'
                        ? 'Started during a pause, so it isn’t billed'
                        : p.label === 'free'
                          ? 'The first days, not billed'
                          : `Billing day ${formatDate(p.billOn)}`}
                      {p.partial && p.label !== 'free'
                        ? `, ${p.partial.days} of ${p.partial.ofDays} days`
                        : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    {p.amountMinor > 0n ? (
                      <span className="text-body tabular-nums">
                        {formatMoney(p.amountMinor, r.currency)}
                      </span>
                    ) : null}
                    <Badge tone={PERIOD_TONE[p.label]}>{RETAINER_PERIOD_LABELS[p.label]}</Badge>
                    {p.invoice ? (
                      <Link
                        href={`/w/${workspace}/invoices/${p.invoice.id}`}
                        className="text-body-sm"
                      >
                        {p.invoice.number ?? 'Open draft'}
                        <span className="sr-only"> for {dates}</span>
                      </Link>
                    ) : null}
                    {p.label === 'ready' && rights.write ? (
                      <BillPeriod
                        slug={workspace}
                        periodId={p.id}
                        period={dates}
                        currency={r.currency}
                        primary={p.id === oldest}
                      />
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
          {shown.length < rows.length ? (
            <p className="border-t border-border px-5 py-3 text-body-sm max-sm:px-4">
              <Link href={`${base}/${r.id}?periods=all`}>Show all {rows.length} periods</Link>
            </p>
          ) : null}
        </Card>
        <div className="grid content-start gap-4">
          <Card
            title="Price"
            description={`For ${RETAINER_EVERY_LABELS[terms.every].toLowerCase()}, before GST.`}
          >
            <div className="grid gap-4">
              <ul className="grid gap-2 p-0 text-body">
                {price.lines.map((l, i) => (
                  <li key={i} className="flex justify-between gap-3">
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      {l.description}
                      {l.quantity !== '1' ? (
                        <span className="text-muted-foreground"> × {l.quantity}</span>
                      ) : null}
                    </span>
                    <span className="tabular-nums">{formatMoney(l.rateMinor, r.currency)}</span>
                  </li>
                ))}
                <li className="flex justify-between gap-3 border-t border-border pt-2 font-medium">
                  <span>Total</span>
                  <span className="tabular-nums">{formatMoney(price.amountMinor, r.currency)}</span>
                </li>
              </ul>
              {later.length ? (
                <ul
                  className="grid gap-3 border-t border-border p-0 pt-3"
                  aria-label="Later prices"
                >
                  {later.map((p) => (
                    <li
                      key={p.fromOn}
                      className="flex flex-wrap items-center justify-between gap-2"
                    >
                      <span className="grid">
                        <span className="text-body font-medium">
                          {formatMoney(p.amountMinor, r.currency)} from {formatDate(p.fromOn)}
                        </span>
                        <span className="text-body-sm text-muted-foreground">
                          {p.tellClient
                            ? 'The client sees it in their portal'
                            : 'Not shown to the client yet'}
                        </span>
                      </span>
                      {open && (!last || p.fromOn > last) ? (
                        <RemovePrice
                          slug={workspace}
                          id={r.id}
                          fromOn={p.fromOn}
                          from={formatDate(p.fromOn)}
                        />
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          </Card>
          <Card title="Terms">
            <dl className="grid grid-cols-[104px_1fr] gap-x-3 gap-y-1.5 text-body-sm">
              {details.map(([k, text]) => (
                <div key={k} className="contents">
                  <dt className="text-muted-foreground">{k}</dt>
                  <dd>{text}</dd>
                </div>
              ))}
              {r.projectId && r.projectName ? (
                <>
                  <dt className="text-muted-foreground">Project</dt>
                  <dd>
                    <Link href={`/w/${workspace}/projects/${r.projectId}`}>{r.projectName}</Link>
                  </dd>
                </>
              ) : null}
            </dl>
          </Card>
          {rights.write && !r.billed.some((b) => b.invoice) ? (
            <div className="flex flex-wrap justify-end gap-2">
              <DeleteRetainer slug={workspace} id={r.id} name={r.name} />
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
