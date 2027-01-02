import { formatDate, retainerStatus } from '@agency-os/core';
import { Alert, buttonVariants, PageHeader } from '@agency-os/ui';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { NoRetainerAccess } from '@/components/workspace/retainer-bits';
import { currentPrice, priceDates, retainerPriceText } from '@/lib/data/retainer-views';
import { getRetainer, retainerRights } from '@/lib/data/retainers';
import { typedAmount } from '@/lib/data/views';
import { PriceForm } from './price-form';

export const metadata = { title: 'Change price · Agency OS' };

export default async function ChangePricePage({
  params,
}: {
  params: Promise<{ workspace: string; id: string }>;
}) {
  const { workspace, id } = await params;
  const rights = await retainerRights(workspace);
  if (!rights.write) return <NoRetainerAccess slug={workspace} write={rights.read} />;
  const found = await getRetainer(id, workspace);
  if (!found) notFound();
  const { retainer: r, today } = found;
  const back = `/w/${workspace}/retainers/${r.id}`;
  const dates = priceDates(r, today);
  const price = currentPrice(r, today);
  if (retainerStatus(r.terms, today) === 'ended' || !dates.length)
    return (
      <div className="grid gap-6">
        <PageHeader title="Change price" />
        <Alert
          tone="info"
          title={`${r.name} has no periods left to price`}
          action={
            <Link href={back} className={buttonVariants({ variant: 'primary' })}>
              Open retainer
            </Link>
          }
        >
          {r.terms.endsOn
            ? `It ends on ${formatDate(r.terms.endsOn)}. Start a new retainer to bill more work.`
            : 'Resume it first, then change the price.'}
        </Alert>
      </div>
    );
  return (
    <div className="mx-auto grid max-w-3xl gap-4">
      <PageHeader
        title="Change price"
        subtitle={`${r.name} for ${r.clientName}, now ${retainerPriceText(r, price.amountMinor)} before GST.`}
      />
      <PriceForm
        slug={workspace}
        id={r.id}
        currency={r.currency}
        every={r.terms.every}
        dates={dates}
        // The first period that hasn't begun, so what is under way keeps its price.
        defaultFrom={dates.find((d) => d.value > today)?.value ?? dates[0]!.value}
        lines={price.lines.map((l) => ({
          description: l.description,
          sac: l.sac ?? '',
          quantity: l.quantity,
          rate: typedAmount(l.rateMinor, r.currency),
        }))}
        cancelHref={back}
      />
    </div>
  );
}
