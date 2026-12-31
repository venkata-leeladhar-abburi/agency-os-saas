import { PageHeader } from '@agency-os/ui';
import { BilledNotice, StartNotice } from '@/components/workspace/start-notice';
import { clientOptions, people, projectStart, workspaceToday, type ProjectStart } from '@/lib/data';
import { istDateIn, typedAmount } from '@/lib/data/views';
import { NewProjectForm } from './new-project-form';

export const metadata = { title: 'New project · Agency OS' };

export default async function NewProjectPage({
  params,
  searchParams,
}: {
  params: Promise<{ workspace: string }>;
  searchParams: Promise<{ client?: string; proposal?: string; quote?: string }>;
}) {
  const [{ workspace }, { client, proposal, quote }] = await Promise.all([params, searchParams]);
  const from = proposal ? { proposalId: proposal } : quote ? { quoteId: quote } : null;
  const start = from ? await projectStart(from, workspace) : null;
  if (from && (!start || start.existing || start.blocked || !start.clientId))
    return (
      <div className="mx-auto grid max-w-3xl gap-6">
        <PageHeader title="New project" />
        <StartNotice slug={workspace} start={start} />
      </div>
    );
  const clients = await clientOptions(workspace);
  const startOn = start ? await workspaceToday(workspace) : istDateIn(0);
  return (
    <div className="mx-auto grid max-w-3xl gap-6">
      <PageHeader
        title="New project"
        subtitle={
          start
            ? `Filled in from ${sourceOf(start)} for ${start.clientName}. Check it, then create the project.`
            : 'Start from your usual process. You can change phases later.'
        }
      />
      <BilledNotice slug={workspace} start={start} making="project" />
      <NewProjectForm
        slug={workspace}
        clients={clients}
        people={await people(workspace)}
        from={from}
        filled={
          start
            ? {
                clientName: start.clientName,
                currency: start.currency,
                scope: start.scope,
              }
            : undefined
        }
        defaults={{
          clientId: clients.some((c) => c.id === client) ? client : undefined,
          name: start?.name,
          budget: start ? typedAmount(start.budgetMinor, start.currency) : undefined,
          startOn,
          dueOn: start ? daysAfter(startOn, 56) : istDateIn(56),
        }}
      />
    </div>
  );
}

function sourceOf(start: ProjectStart) {
  return start.proposalId
    ? `the signed proposal (quote ${start.quoteNumber})`
    : `quote ${start.quoteNumber}`;
}

function daysAfter(day: string, days: number) {
  return new Date(Date.parse(day) + days * 86_400_000).toISOString().slice(0, 10);
}
