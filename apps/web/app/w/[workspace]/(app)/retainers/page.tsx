import { formatMoney } from '@agency-os/core';
import { Plus } from '@phosphor-icons/react/dist/ssr';
import { buttonVariants, PageHeader } from '@agency-os/ui';
import Link from 'next/link';
import { Empty, LinkButton } from '@/components/workspace/page-bits';
import { NoRetainerAccess, RetainerList } from '@/components/workspace/retainer-bits';
import { monthlyNote } from '@/lib/data/retainer-views';
import { monthlyMoney, retainerRights, retainerRows } from '@/lib/data/retainers';

export const metadata = { title: 'Retainers · Agency OS' };

export default async function RetainersPage({
  params,
}: {
  params: Promise<{ workspace: string }>;
}) {
  const { workspace } = await params;
  const rights = await retainerRights(workspace);
  if (!rights.read) return <NoRetainerAccess slug={workspace} />;
  const [rows, money] = await Promise.all([retainerRows(workspace), monthlyMoney(workspace)]);
  const base = `/w/${workspace}/retainers`;
  const converted = money && monthlyNote(money);
  const ready = rows.reduce((n, r) => n + r.ready, 0);
  return (
    <>
      <PageHeader
        title="Retainers"
        subtitle={[
          money
            ? `${formatMoney(money.total.amountMinor, 'INR')} coming in monthly before GST`
            : null,
          `${ready} ${ready === 1 ? 'period' : 'periods'} ready to bill`,
        ]
          .filter(Boolean)
          .join(' · ')}
        actions={
          rights.write && rows.length ? (
            <Link href={`${base}/new`} className={buttonVariants({ variant: 'primary' })}>
              <Plus size={16} aria-hidden="true" /> New retainer
            </Link>
          ) : undefined
        }
        className="mb-4"
      />
      {rows.length === 0 ? (
        <Empty
          icon="retainers"
          title="No retainers yet"
          text="For work a client pays for every month, quarter or year, like hosting or website care."
          action={
            rights.write ? (
              <LinkButton href={`${base}/new`} primary>
                New retainer
              </LinkButton>
            ) : undefined
          }
        />
      ) : (
        <>
          <div className="overflow-hidden rounded-lg border border-border bg-card">
            <RetainerList rows={rows} base={base} />
          </div>
          <p className="mt-3 text-body-sm text-muted-foreground">
            When a billing day comes, open the retainer and create the draft invoice. Nothing goes
            to the client until you issue it.
          </p>
          {converted ? (
            <p className="mt-1 text-body-sm text-muted-foreground">
              The monthly figure is a month’s share of every active retainer. {converted}
            </p>
          ) : null}
        </>
      )}
    </>
  );
}
