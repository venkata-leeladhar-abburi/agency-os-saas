import { PageHeader } from '@agency-os/ui';
import { NoRetainerAccess } from '@/components/workspace/retainer-bits';
import { BilledNotice, StartNotice } from '@/components/workspace/start-notice';
import { clientOptions, projects, projectStart, workspaceToday } from '@/lib/data';
import { retainerRights } from '@/lib/data/retainers';
import { getQuote } from '@/lib/data/sales';
import { invoiceLinesOfQuote } from '@/lib/data/views';
import { RetainerForm } from './retainer-form';

export const metadata = { title: 'New retainer · Agency OS' };

export default async function NewRetainerPage({
  params,
  searchParams,
}: {
  params: Promise<{ workspace: string }>;
  searchParams: Promise<{ client?: string; quote?: string }>;
}) {
  const [{ workspace }, { client, quote }] = await Promise.all([params, searchParams]);
  if (!(await retainerRights(workspace)).write) return <NoRetainerAccess slug={workspace} write />;
  const start = quote ? await projectStart({ quoteId: quote }, workspace) : null;
  if (quote && (!start || start.existing || start.blocked || !start.clientId))
    return (
      <div className="grid gap-6">
        <PageHeader title="New retainer" />
        <StartNotice slug={workspace} start={start} />
      </div>
    );
  const [options, mine, today, found] = await Promise.all([
    clientOptions(workspace),
    projects(workspace),
    workspaceToday(workspace),
    start ? getQuote(start.quoteId, workspace) : null,
  ]);
  const wanted = start?.clientId ?? client;
  // A quote is billed in its own currency.
  const clients = options
    .filter((c) => !start || c.id === start.clientId)
    .map((c) => ({ id: c.id, name: c.name, currency: start?.currency ?? c.currency }));
  return (
    <>
      <PageHeader
        title="New retainer"
        subtitle={
          start
            ? `Filled in from quote ${start.quoteNumber}, which stays as it is. Check how often its price is billed.`
            : 'Work a client pays for every month, quarter or year.'
        }
        className="mb-4"
      />
      <div className="mb-4 empty:hidden">
        <BilledNotice slug={workspace} start={start} making="retainer" />
      </div>
      <RetainerForm
        slug={workspace}
        quoteId={start?.quoteId ?? null}
        clients={clients}
        projects={mine.map((p) => ({ id: p.id, name: p.name, clientId: p.clientId }))}
        today={today}
        cancelHref={
          start ? `/w/${workspace}/sales/quotes/${start.quoteId}` : `/w/${workspace}/retainers`
        }
        defaults={{
          clientId: clients.some((c) => c.id === wanted) ? wanted : undefined,
          name: found?.quote.lines[0]?.description.slice(0, 80),
          lines: found ? invoiceLinesOfQuote(found.quote, found.totals) : undefined,
        }}
      />
    </>
  );
}
