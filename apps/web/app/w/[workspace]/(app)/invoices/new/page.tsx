import { formatPercentBp, billingInvoiceLines } from '@agency-os/core';
import { Alert, buttonVariants, PageHeader } from '@agency-os/ui';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { BilledNotice, StartNotice } from '@/components/workspace/start-notice';
import { billingPart, clientOptions, nextInvoiceNumber, projectStart, settings } from '@/lib/data';
import { getQuote } from '@/lib/data/sales';
import { invoiceLinesOfQuote, istDateIn } from '@/lib/data/views';
import { InvoiceEditor } from './invoice-editor';

export const metadata = { title: 'New invoice · Agency OS' };

export default async function NewInvoicePage({
  params,
  searchParams,
}: {
  params: Promise<{ workspace: string }>;
  searchParams: Promise<{ client?: string; part?: string; quote?: string }>;
}) {
  const [{ workspace }, { client, part, quote }] = await Promise.all([params, searchParams]);
  if (part) return <PartInvoice slug={workspace} id={part} />;
  const start = quote ? await projectStart({ quoteId: quote }, workspace) : null;
  if (quote && (!start || start.existing || start.blocked || !start.clientId))
    return (
      <div className="grid gap-6">
        <PageHeader title="New invoice" />
        <StartNotice slug={workspace} start={start} />
      </div>
    );
  const [options, s, nextNumber, lines] = await Promise.all([
    clientOptions(workspace),
    settings(workspace),
    nextInvoiceNumber(workspace),
    start ? quoteLines(start.quoteId, workspace) : undefined,
  ]);
  const wanted = start?.clientId ?? client;
  // A quote is billed in its own currency.
  const clients = options.map((o) =>
    start && o.id === start.clientId ? { ...o, currency: start.currency } : o,
  );
  return (
    <>
      <PageHeader
        title="New invoice"
        subtitle={
          start
            ? `Filled in from quote ${start.quoteNumber}. Number ${nextNumber} is given when you issue it`
            : `Number ${nextNumber} is given when you issue it`
        }
        className="mb-4"
      />
      <div className="mb-4 empty:hidden">
        <BilledNotice slug={workspace} start={start} making="invoice" />
      </div>
      <InvoiceEditor
        slug={workspace}
        clients={clients}
        settings={{ stateCode: s.stateCode, lutArn: s.lutArn }}
        nextNumber={nextNumber}
        from={start ? { quote: start.quoteId } : null}
        cancelHref={start ? `/w/${workspace}/sales/quotes/${start.quoteId}` : undefined}
        defaults={{
          clientId: clients.some((o) => o.id === wanted) ? wanted : undefined,
          dueOn: istDateIn(s.paymentTermsDays),
          lines,
        }}
      />
    </>
  );
}

/** The quote's lines, ready to edit. */
async function quoteLines(id: string, slug: string) {
  const found = await getQuote(id, slug);
  return found ? invoiceLinesOfQuote(found.quote, found.totals) : undefined;
}

/** An invoice for one part of a project's billing plan: only the dates are left to check. */
async function PartInvoice({ slug, id }: { slug: string; id: string }) {
  const found = await billingPart(id, slug);
  if (!found) notFound();
  const { part, projectName, clientName, clientId } = found;
  if (part.invoiceId)
    return (
      <div className="grid gap-6">
        <PageHeader title="New invoice" />
        <Alert
          tone="info"
          title={`${part.label} already has ${part.invoiceNumber ? `invoice ${part.invoiceNumber}` : 'a draft invoice'}`}
          action={
            <Link
              href={`/w/${slug}/invoices/${part.invoiceId}`}
              className={buttonVariants({ variant: 'primary' })}
            >
              {part.invoiceNumber ? 'Open invoice' : 'Open draft'}
            </Link>
          }
        >
          Each part of {projectName} is billed once.
        </Alert>
      </div>
    );
  const [options, s, nextNumber] = await Promise.all([
    clientOptions(slug),
    settings(slug),
    nextInvoiceNumber(slug),
  ]);
  const client = options.find((o) => o.id === clientId) ?? {
    id: clientId,
    name: clientName,
    country: 'IN',
    stateCode: null,
  };
  return (
    <>
      <PageHeader
        title="New invoice"
        subtitle={`${part.label}, ${formatPercentBp(part.percentBp)} of ${projectName}`}
        className="mb-4"
      />
      <InvoiceEditor
        slug={slug}
        clients={[{ ...client, currency: part.currency }]}
        settings={{ stateCode: s.stateCode, lutArn: s.lutArn }}
        nextNumber={nextNumber}
        from={{ part: part.id }}
        fixedLines={billingInvoiceLines(part.lines, part)}
        cancelHref={`/w/${slug}/projects/${part.projectId}`}
        defaults={{ clientId, dueOn: istDateIn(s.paymentTermsDays) }}
      />
    </>
  );
}
