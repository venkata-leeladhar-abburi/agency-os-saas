import { formatDate } from '@agency-os/core';
import { DownloadSimple } from '@phosphor-icons/react/dist/ssr';
import { buttonVariants, InvoiceSummary } from '@agency-os/ui';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { LimitedActionButton } from '@/components/workspace/limited-action';
import { ScheduleTable } from '@/components/workspace/schedule-table';
import { invoiceRights, projectForQuote } from '@/lib/data/billing';
import { getQuote } from '@/lib/data/sales';
import { createProposalAction } from '../../actions';
import { NextStep } from '../../next-step';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ workspace: string; id: string }>;
}) {
  const { workspace, id } = await params;
  const found = await getQuote(id, workspace);
  return { title: `${found?.quote.number ?? 'Quote'} · Agency OS` };
}

export default async function QuotePage({
  params,
}: {
  params: Promise<{ workspace: string; id: string }>;
}) {
  const { workspace, id } = await params;
  const found = await getQuote(id, workspace);
  if (!found) notFound();
  const { quote, totals, proposal } = found;
  const ws = (p: string) => `/w/${workspace}${p}`;
  // A client's quote can go straight to work; a lead's needs a signed proposal first.
  const direct = !proposal && quote.clientId !== null;
  const project = direct ? await projectForQuote(quote.id, workspace) : null;
  const canInvoice = direct && (await invoiceRights(workspace)).write;
  return (
    <div className="grid gap-6">
      <Link href={ws('/sales')} className="text-body-sm text-muted-foreground">
        ← All sales docs
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-title-lg">Quote for {quote.recipient}</h1>
          <p className="text-body text-muted-foreground">
            <span className="font-mono">{quote.number}</span> · valid until{' '}
            {formatDate(quote.validUntil)}
            {quote.leadId ? (
              <>
                {' '}
                · <Link href={ws(`/leads/${quote.leadId}`)}>Open the lead</Link>
              </>
            ) : null}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a href={ws(`/sales/quotes/${quote.id}/pdf`)} download className={buttonVariants({})}>
            <DownloadSimple size={16} aria-hidden="true" />
            Download PDF
          </a>
          {proposal ? (
            <Link
              href={ws(`/sales/proposals/${proposal.id}`)}
              className={buttonVariants({ variant: 'primary' })}
            >
              Open proposal
            </Link>
          ) : project ? null : (
            <LimitedActionButton
              action={createProposalAction.bind(null, workspace, quote.id)}
              slug={workspace}
              variant={direct ? 'secondary' : 'primary'}
            >
              Make a proposal
            </LimitedActionButton>
          )}
        </div>
      </div>
      {direct ? (
        <NextStep
          slug={workspace}
          project={project}
          startHref={ws(`/projects/new?quote=${quote.id}`)}
          invoiceHref={canInvoice ? ws(`/invoices/new?quote=${quote.id}`) : undefined}
          retainerHref={canInvoice ? ws(`/retainers/new?quote=${quote.id}`) : undefined}
        />
      ) : null}
      <InvoiceSummary type="Quote" number={quote.number} totals={totals} className="max-w-3xl" />
      {quote.schedule ? (
        <ScheduleTable schedule={quote.schedule} totals={totals} className="max-w-3xl" />
      ) : null}
    </div>
  );
}
