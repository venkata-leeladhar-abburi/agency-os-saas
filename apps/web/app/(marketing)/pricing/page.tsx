import { formatMoney } from '@agency-os/core';
import { buttonVariants } from '@agency-os/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { publicMetadata } from '@/lib/marketing/metadata';
import { offeredPlans, PLAN_ROWS, shortRows, type OfferedPlan } from '@/lib/marketing/plans';

export const metadata: Metadata = publicMetadata({
  path: '/pricing',
  title: 'Pricing · Agency OS',
  description:
    'Agency OS plans in rupees: a free plan for one person, and monthly plans for teams. One price for the workspace, not per person.',
});

const price = (p: OfferedPlan) => formatMoney(p.priceMinor!, p.currency, { decimals: 0 });

export default function PricingPage() {
  const plans = offeredPlans();
  return (
    <div className="mx-auto w-full max-w-content px-4 pt-10 pb-16 sm:px-8 lg:pt-16 lg:pb-24">
      <div className="grid justify-items-start gap-5">
        <h1 className="max-w-3xl text-display text-balance sm:text-display-lg">
          One price for the workspace, not per person
        </h1>
        <p className="max-w-prose text-body-lg text-pretty text-muted-foreground">
          Every plan has the whole product. What changes is how many people, clients and documents
          it holds. Prices are in Indian rupees, for a month.
        </p>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          <Link href="/sign-in" className={buttonVariants({ variant: 'primary', size: 'xl' })}>
            Start free
          </Link>
          <p className="text-body text-muted-foreground">
            Every workspace starts on Free. Paid plans can’t be bought yet.
          </p>
        </div>
      </div>

      {/* Wide screens compare the plans side by side. */}
      <table className="mt-14 w-full table-fixed border-collapse text-body-lg max-lg:hidden">
        <caption className="sr-only">Plans, prices and limits</caption>
        <thead>
          <tr className="border-b border-border-strong align-bottom">
            <td className="w-1/5" />
            {plans.map((p) => (
              <th key={p.id} scope="col" className="pb-5 pl-4 text-left font-normal">
                <span className="block text-title-sm">{p.name}</span>
                <span className="mt-1 block text-title-xl tabular-nums">{price(p)}</span>
                <span className="block text-body text-muted-foreground">
                  {p.priceMinor ? 'a month' : 'for as long as you like'}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {PLAN_ROWS.map((row) => (
            <tr key={row.label} className="border-b border-border align-top">
              <th scope="row" className="py-3.5 pr-4 text-left font-medium">
                {row.label}
              </th>
              {plans.map((p) => (
                <td key={p.id} className="py-3.5 pl-4 text-muted-foreground tabular-nums">
                  {row.value(p)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>

      {/* Narrower screens read one plan at a time. */}
      <ul className="mt-10 grid gap-10 p-0 sm:grid-cols-2 lg:hidden">
        {plans.map((p) => (
          <li key={p.id} className="border-t border-border-strong pt-4">
            <h2 className="text-title-sm">{p.name}</h2>
            <p className="mt-1 flex items-baseline gap-2">
              <span className="text-title-xl tabular-nums">{price(p)}</span>
              <span className="text-body text-muted-foreground">
                {p.priceMinor ? 'a month' : 'for as long as you like'}
              </span>
            </p>
            <dl className="mt-3">
              {shortRows(p).map((row) => (
                <div
                  key={row.label}
                  className="flex justify-between gap-6 border-t border-border py-2.5 text-body-lg"
                >
                  <dt className="shrink-0">{row.label}</dt>
                  <dd className="text-right text-pretty text-muted-foreground tabular-nums">
                    {row.value}
                  </dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>

      <section aria-labelledby="know" className="mt-16 lg:mt-24">
        <h2 id="know" className="text-title-lg">
          Good to know
        </h2>
        <dl className="mt-6 grid gap-x-16 gap-y-8 lg:grid-cols-3">
          {[
            [
              'Does every plan have every feature?',
              'Yes. Quotes, projects, invoices, the client portal and the knowledge base are in all of them. Paid plans also take “Powered by Agency OS” off your client portal.',
            ],
            [
              'What happens at a limit?',
              'You can’t add more of that one thing until you move up a plan. Monthly limits start again each month. Everything already there stays open, and you can always export it.',
            ],
            [
              'Do clients pay to use the portal?',
              'No. Your clients open their portal from a link in their email, and it’s part of your plan.',
            ],
          ].map(([q, a]) => (
            <div key={q} className="grid content-start gap-1.5">
              <dt className="text-title-sm">{q}</dt>
              <dd className="text-body-lg text-pretty text-muted-foreground">{a}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
