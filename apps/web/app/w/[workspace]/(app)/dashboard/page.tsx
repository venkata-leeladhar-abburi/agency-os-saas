import { ArrowRight } from '@phosphor-icons/react/dist/ssr';
import { Card, PageHeader } from '@agency-os/ui';
import { Empty, LinkButton } from '@/components/workspace/page-bits';
import { SetupArea } from '@/components/workspace/setup-area';
import Link from 'next/link';
import { LeadsBoard } from '@/components/workspace/boards';
import { DashboardMetrics, TeamLoad, TodayList } from '@/components/workspace/overview';
import { RiskTable } from '@/components/workspace/tables';
import { dashboard, leads, today } from '@/lib/data';
import { monthlyMetric } from '@/lib/data/retainer-views';
import { monthlyMoney } from '@/lib/data/retainers';

export const metadata = { title: 'Dashboard · Agency OS' };

function More({ href, children }: { href: string; children: string }) {
  return (
    <Link href={href} className="inline-flex items-center gap-1 text-body-sm font-medium">
      {children} <ArrowRight size={14} aria-hidden="true" />
    </Link>
  );
}

export default async function DashboardPage({
  params,
}: {
  params: Promise<{ workspace: string }>;
}) {
  const { workspace } = await params;
  const ws = (p: string) => `/w/${workspace}${p}`;
  const [{ metrics, atRisk, teamLoad, unconverted, empty }, { board }, items, monthly] =
    await Promise.all([
      dashboard(workspace),
      leads(workspace),
      today(workspace),
      monthlyMoney(workspace),
    ]);
  return (
    <>
      <PageHeader
        title="Dashboard"
        subtitle="How the agency is doing this month"
        className="mb-4"
      />
      <SetupArea slug={workspace} />
      {empty ? (
        <div className="mb-4">
          <Empty
            icon="today"
            title="Your numbers start here"
            text="Send your first quote or invoice and this page fills in."
            action={
              <LinkButton href={ws('')} primary>
                Finish setting up
              </LinkButton>
            }
          />
        </div>
      ) : (
        <>
          <DashboardMetrics
            metrics={metrics}
            monthly={monthly && monthlyMetric(monthly)}
            base={ws('')}
          />
          {unconverted ? (
            <p className="-mt-2 mb-4 text-body-sm text-muted-foreground">
              {unconverted} {unconverted === 1 ? 'invoice' : 'invoices'} in another currency
              {unconverted === 1 ? ' has' : ' have'} no exchange rate, so{' '}
              {unconverted === 1 ? 'it isn’t' : 'they aren’t'} counted above.
            </p>
          ) : null}
        </>
      )}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <div className="grid min-w-0 content-start gap-4">
          <Card
            title="Leads pipeline"
            description="Open leads by stage"
            actions={<More href={ws('/leads')}>Open pipeline</More>}
          >
            <LeadsBoard columns={board.slice(0, 4)} base={ws('/leads')} size="sm" />
          </Card>
          <Card
            title="Projects at risk"
            description={
              atRisk.length ? `${atRisk.length} need attention` : 'All projects on track'
            }
            flush
          >
            {atRisk.length ? (
              <RiskTable rows={atRisk} base={ws('/projects')} />
            ) : (
              <p className="px-5 pb-5 text-body-sm text-muted-foreground">Nothing at risk.</p>
            )}
          </Card>
        </div>
        <div className="grid min-w-0 content-start gap-4">
          <Card title="Today" actions={<More href={ws('')}>Open Today</More>}>
            {items.length ? (
              <TodayList items={items} limit={5} />
            ) : (
              <p className="text-body-sm text-muted-foreground">Nothing due today.</p>
            )}
          </Card>
          <Card title="Team load" description="Open tasks per person">
            <TeamLoad rows={teamLoad} base={ws('/tasks')} />
          </Card>
        </div>
      </div>
    </>
  );
}
