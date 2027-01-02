import { formatMoney, limitOf } from '@agency-os/core';
import {
  buttonVariants,
  Card,
  cn,
  ExampleBadge,
  GateCard,
  InvoiceSummary,
  Mark,
  PhaseStepper,
} from '@agency-os/ui';
import { SealCheck } from '@phosphor-icons/react/dist/ssr';
import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { GstExample } from '@/components/marketing/gst-example';
import { MarkStep } from '@/components/marketing/mark-step';
import { ScheduleTable } from '@/components/workspace/schedule-table';
import { planPrice } from '@/lib/data/plan';
import { billing, byPlace, DEAL, partInvoice, quote, schedule } from '@/lib/marketing/example-deal';
import { offeredPlans } from '@/lib/marketing/plans';
import { publicMetadata } from '@/lib/marketing/metadata';
import { BillingCard } from '../w/[workspace]/(app)/projects/[id]/billing-card';

export const metadata: Metadata = publicMetadata({
  path: '/',
  title: 'Agency OS: write the quote once, get paid from it',
  description:
    'Agency OS turns a signed proposal into the project, the approvals and every GST invoice. For agencies and freelancers in India and their clients anywhere.',
});

/** What works today (docs/00-plan/handover.md, "What is built"). Add a line only when it does. */
const BUILT: [name: string, what: string][] = [
  [
    'Leads',
    'A board with stages and follow-ups, the reason for every lost deal, CSV in and out, and an enquiry form to share.',
  ],
  [
    'Quotes and proposals',
    'GST, discounts and a payment schedule. A link that shows when it was opened, a signature with its record, and PDFs.',
  ],
  [
    'Projects',
    'Seven phases or a blank start, a checklist in each, and client sign-offs that can’t be skipped.',
  ],
  ['Tasks and team', 'Board, table and calendar, mentions, daily updates, and six roles.'],
  [
    'Invoices',
    'Tax invoices, exports under LUT and bills of supply. Part payments, and yearly numbers with no gaps.',
  ],
  [
    'Client portal',
    'Progress, sign-offs, invoices, messages and guides, in your colours. No password to remember.',
  ],
  [
    'Knowledge base',
    'Your processes, prompts, tools and templates, kept private, for the team or for clients.',
  ],
  ['Your data', 'Export all of it as CSV or JSON, on every plan. An audit log says who did what.'],
];

export default function HomePage() {
  const cheapestPaid = offeredPlans().find((p) => p.priceMinor)!;
  const free = (resource: 'quotes_per_month' | 'invoices_per_month') => limitOf('free', resource);
  return (
    <>
      <section className="mx-auto grid w-full max-w-content items-center gap-x-16 gap-y-10 px-4 pt-10 pb-16 sm:px-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:pt-16 lg:pb-24">
        <div className="grid min-w-0 justify-items-start gap-6">
          <h1 className="text-display text-balance sm:text-display-lg">
            <span className="block">Write the quote once.</span>{' '}
            <span className="block">Get paid from it.</span>
          </h1>
          <p className="max-w-lg text-body-lg text-pretty text-muted-foreground">
            Agency OS turns a signed proposal into the project, the approvals and every GST invoice,
            so nobody types the same deal twice. For agencies and freelancers.
          </p>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
            <Link href="/sign-in" className={buttonVariants({ variant: 'primary', size: 'xl' })}>
              Start free
            </Link>
            <p className="text-body text-muted-foreground">Sign up with your email. No card.</p>
          </div>
        </div>
        <div className="min-w-0 rounded-xl bg-primary p-3 sm:p-8 lg:p-10">
          <figure className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-lg bg-background p-3 text-foreground sm:p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <p className="text-title-sm">Proposal for {DEAL.client}</p>
              <ExampleBadge label="Example" />
            </div>
            <ScheduleTable schedule={schedule} totals={quote} />
            <figcaption className="flex items-center gap-2.5 px-1 text-body">
              <SealCheck size={20} aria-hidden="true" className="shrink-0 text-success" />
              <span>
                Signed by <span className="font-medium">{DEAL.signer}</span>, 3 Nov, for{' '}
                <span className="font-medium tabular-nums">
                  {formatMoney(quote.total.amountMinor, 'INR')}
                </span>
              </span>
            </figcaption>
          </figure>
        </div>
      </section>

      <section aria-labelledby="deal" className="border-t border-border bg-card">
        <div className="mx-auto w-full max-w-content px-4 py-16 sm:px-8 lg:py-24">
          <div className="grid justify-items-start gap-3">
            <h2 id="deal" className="max-w-2xl text-title-xl text-balance">
              What happens to that signature
            </h2>
            <p className="max-w-prose text-body-lg text-muted-foreground">
              The same example deal, followed to the money. These are the product’s own screens.
            </p>
          </div>
          <ol className="mt-12 grid gap-14 p-0 lg:gap-20">
            <Step
              step={2}
              title="It becomes the project"
              text="Start the project from the signed proposal. The client, budget, dates, scope and billing plan are already in it. When a phase needs a yes, your client gives it in their own portal, with no password."
            >
              <Screen of="In your workspace">
                <Card title={DEAL.project} description="From the signed proposal of 3 Nov" as="h4">
                  <PhaseStepper current={3} compact />
                </Card>
              </Screen>
              <Screen of="In your client’s portal">
                <div
                  role="img"
                  aria-label={`${DEAL.signer} is asked to approve the homepage design, with the buttons Ask for changes and Approve.`}
                >
                  {/* A picture of the card: its buttons belong to the example, not to this page. */}
                  <div inert>
                    <GateCard
                      view="client"
                      phase="Design"
                      title="Homepage design"
                      description="After you approve, the team starts building the pages."
                      approver={DEAL.signer}
                    />
                  </div>
                </div>
              </Screen>
            </Step>
            <Step
              step={3}
              title="The approval readies the invoice"
              text="Approving the designs makes that part of the payment schedule ready to bill. The lines, the GST and the client’s details are filled in. Check the due date and issue it."
            >
              <Screen of="In your workspace">
                <GateCard
                  phase="Design"
                  title="Homepage design"
                  status="approved"
                  approver={DEAL.signer}
                  when="20 Nov"
                />
                <InvoiceSummary
                  type="Tax invoice"
                  number="EXS/26-27/015"
                  status="due"
                  statusText="Due 27 Nov"
                  totals={partInvoice}
                />
              </Screen>
            </Step>
            <Step
              step={4}
              title="The payment closes that part"
              text="Record the transfer against the invoice, in full or in part. The project shows what’s paid, what’s ready and what comes later, and the parts always add up to the quote, to the paisa."
            >
              <Screen of="In your workspace">
                <BillingCard slug="example" billing={billing} primary={false} />
              </Screen>
            </Step>
          </ol>
        </div>
      </section>

      <section
        aria-labelledby="gst"
        className="mx-auto grid w-full max-w-content gap-x-16 gap-y-8 px-4 py-16 sm:px-8 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)] lg:py-24"
      >
        <div className="grid content-start justify-items-start gap-3 lg:order-last">
          <h2 id="gst" className="text-title-xl text-balance">
            The right GST, from where your client is
          </h2>
          <p className="max-w-lg text-body-lg text-pretty text-muted-foreground">
            You enter the price. Agency OS works out the tax from your state and your client’s, and
            writes the total in words. Change where the client is and see.
          </p>
          <ExampleBadge label="Example" />
        </div>
        <GstExample totals={byPlace} />
      </section>

      <section aria-labelledby="built" className="border-t border-border bg-card">
        <div className="mx-auto grid w-full max-w-content gap-x-16 gap-y-8 px-4 py-16 sm:px-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] lg:py-24">
          <div className="grid content-start gap-3">
            <h2 id="built" className="text-title-xl text-balance">
              What’s in it today
            </h2>
            <p className="text-body-lg text-pretty text-muted-foreground">
              One workspace, from the first enquiry to the last invoice.
            </p>
          </div>
          <div>
            <dl className="border-t border-border-strong">
              {BUILT.map(([name, what]) => (
                <div
                  key={name}
                  className="grid gap-x-6 gap-y-1 border-b border-border py-4 sm:grid-cols-[11rem_minmax(0,1fr)]"
                >
                  <dt className="text-title-sm">{name}</dt>
                  <dd className="text-body-lg text-muted-foreground">{what}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-6 text-body-lg text-muted-foreground">
              <span className="font-medium text-foreground">Not here yet:</span> paying an invoice
              online by UPI or card, and uploading files. Until then an invoice shows your bank
              details, and you record the payment.
            </p>
          </div>
        </div>
      </section>

      <section aria-labelledby="start" className="mx-auto w-full max-w-content sm:px-8 sm:py-16">
        <div className="flex flex-wrap items-end justify-between gap-x-16 gap-y-10 bg-primary px-4 py-12 text-primary-foreground sm:rounded-xl sm:p-12 lg:p-16">
          <div className="grid max-w-prose justify-items-start gap-5">
            <h2 id="start" className="text-display text-balance">
              Start with one deal
            </h2>
            <p className="text-body-lg text-pretty">
              Free includes {free('quotes_per_month')} quotes and {free('invoices_per_month')}{' '}
              invoices a month, for one person. Plans for teams start at{' '}
              {planPrice(cheapestPaid.id)}.
            </p>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
              <Link
                href="/sign-in"
                className={cn(buttonVariants({ size: 'xl' }), 'focus-visible:outline-current')}
              >
                Start free
              </Link>
              <Link
                href="/pricing"
                className="inline-flex min-h-control-xl items-center font-medium text-primary-foreground underline decoration-1 underline-offset-3 focus-visible:outline-current"
              >
                See the plans
              </Link>
            </div>
          </div>
          <Mark size={160} className="text-highlight max-md:hidden" />
        </div>
      </section>
    </>
  );
}

/** One step of the deal: the mark so far and what happens, beside the screen it happens on. */
function Step({
  step,
  title,
  text,
  children,
}: {
  step: 2 | 3 | 4;
  title: string;
  text: string;
  children: ReactNode;
}) {
  return (
    <li className="grid gap-x-16 gap-y-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <div className="grid content-start gap-3 lg:sticky lg:top-16 lg:self-start">
        <MarkStep step={step} />
        <h3 className="mt-1 text-title-lg text-balance">{title}</h3>
        <p className="max-w-lg text-body-lg text-pretty text-muted-foreground">{text}</p>
      </div>
      <div className="grid min-w-0 content-start gap-6">{children}</div>
    </li>
  );
}

/** A piece of the product, labelled with who sees it and as an example. */
function Screen({ of, children }: { of: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <div className="flex items-center justify-between gap-3">
        <p className="text-body-medium text-muted-foreground">{of}</p>
        <ExampleBadge label="Example" />
      </div>
      {children}
    </div>
  );
}
