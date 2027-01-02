import { Alert, buttonVariants } from '@agency-os/ui';
import Link from 'next/link';
import type { ProjectStart } from '@/lib/data';

const BLOCKED = {
  not_signed: {
    title: 'The proposal isn’t signed yet',
    text: 'You can start the project and bill it once the client signs.',
  },
  declined: {
    title: 'The client declined this proposal',
    text: 'Work starts and gets billed once the client agrees to it. Make a new quote with what they want.',
  },
  no_client: {
    title: 'This quote has no client yet',
    text: 'Mark the lead as won to make them a client, then come back to this quote.',
  },
} as const;

/** Why a quote or proposal can't be carried forward, with the way on. */
export function StartNotice({ slug, start }: { slug: string; start: ProjectStart | null }) {
  const base = `/w/${slug}`;
  if (!start)
    return (
      <Alert
        tone="warning"
        title="That quote or proposal isn’t here"
        action={<Action href={`${base}/sales`}>Open quotes and proposals</Action>}
      >
        It may have been deleted, or you don’t have access to it.
      </Alert>
    );
  if (start.existing)
    return (
      <Alert
        tone="info"
        title={`Quote ${start.quoteNumber} already has a project`}
        action={<Action href={`${base}/projects/${start.existing.id}`}>Open project</Action>}
      >
        {start.existing.name} was started from it. Bill it from the project’s billing plan.
      </Alert>
    );
  const reason = BLOCKED[start.blocked ?? 'no_client'];
  return (
    <Alert
      tone="warning"
      title={reason.title}
      action={
        start.proposalId ? (
          <Action href={`${base}/sales/proposals/${start.proposalId}`}>Open proposal</Action>
        ) : (
          <Action href={`${base}/sales/quotes/${start.quoteId}`}>Open quote</Action>
        )
      }
    >
      {reason.text}
    </Alert>
  );
}

/** The quote is billed already: say so before a second invoice, or a plan that bills it again. */
export function BilledNotice({
  slug,
  start,
  making,
}: {
  slug: string;
  start: ProjectStart | null;
  making: 'project' | 'invoice' | 'retainer';
}) {
  if (!start?.invoice) return null;
  const { id, number } = start.invoice;
  return (
    <Alert
      tone="warning"
      title={`Quote ${start.quoteNumber} already has ${number ? `invoice ${number}` : 'a draft invoice'}`}
      action={
        <Link href={`/w/${slug}/invoices/${id}`} className={buttonVariants({})}>
          {number ? 'Open invoice' : 'Open draft'}
        </Link>
      }
    >
      {making === 'project'
        ? `The project’s billing plan covers the whole quote, so it would bill this work again. ${number ? 'Cancel that invoice first if it hasn’t been paid.' : 'Delete that draft first.'}`
        : `Check that this ${making} doesn’t bill the same work again.`}
    </Alert>
  );
}

function Action({ href, children }: { href: string; children: string }) {
  return (
    <Link href={href} className={buttonVariants({ variant: 'primary' })}>
      {children}
    </Link>
  );
}
