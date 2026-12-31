import { PageHeader } from '@agency-os/ui';
import { SetupArea } from '@/components/workspace/setup-area';
import { Empty } from '@/components/workspace/page-bits';
import { TodayList } from '@/components/workspace/overview';
import { today, type TodayItem } from '@/lib/data';
import { greeting } from '@/lib/data/greeting';

export const metadata = { title: 'Today · Agency OS' };

const GROUPS: TodayItem['group'][] = ['Follow-ups', 'Tasks', 'Approvals waiting', 'Invoices'];

export default async function TodayPage({ params }: { params: Promise<{ workspace: string }> }) {
  const { workspace } = await params;
  const items = await today(workspace);
  const hello = await greeting(workspace);
  return (
    <>
      <PageHeader
        greeting
        title={hello.title}
        subtitle={`${hello.date} · ${items.length === 0 ? 'nothing due' : `${items.length} ${items.length === 1 ? 'thing' : 'things'} today`}`}
        className="mb-4"
      />
      <SetupArea slug={workspace} />
      {items.length === 0 ? (
        <Empty
          icon="today"
          title="You’re all caught up"
          text="Follow-ups, tasks, approvals and invoices due today appear here."
        />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {GROUPS.map((group) => {
            const list = items.filter((i) => i.group === group);
            if (list.length === 0) return null;
            return (
              <section key={group} className="rounded-lg border border-border bg-card">
                <h2 className="border-b border-border bg-muted px-3 py-2 text-caption text-muted-foreground">
                  {group} · {list.length}
                </h2>
                <div className="p-1">
                  <TodayList items={list} />
                </div>
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}
