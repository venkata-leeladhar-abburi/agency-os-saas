// The plans the public pages show, always from packages/core/src/plans.ts: a price, a limit or
// a plan changed there changes here too.
import {
  LIMITED_RESOURCES,
  PLAN_DETAILS,
  PLANS,
  type LimitedResource,
  type Plan,
  type PlanDetails,
} from '@agency-os/core';

export type OfferedPlan = PlanDetails & { id: Plan };

/** Cheapest first. A plan without a price, or not offered yet, isn't shown. */
export function offeredPlans(): OfferedPlan[] {
  return PLANS.map((id) => ({ id, ...PLAN_DETAILS[id] })).filter(
    (p) => p.offered && p.priceMinor !== null,
  );
}

const UNLIMITED = 'Unlimited';

const ROW_LABELS: Record<LimitedResource, string> = {
  members: 'Members',
  portal_clients: 'Clients with a portal',
  open_leads: 'Open leads',
  quotes_per_month: 'Quotes a month',
  proposals_per_month: 'Proposals a month',
  invoices_per_month: 'Invoices a month',
};

export type PlanRow = { label: string; value: (plan: OfferedPlan) => string };

/** The same rows for a phone: what has a number, then everything without a limit in one line. */
export function shortRows(plan: OfferedPlan): { label: string; value: string }[] {
  const rows = PLAN_ROWS.map((row) => ({ label: row.label, value: row.value(plan) }));
  const open = rows
    .filter((r) => r.value === UNLIMITED)
    .map((r) => r.label.replace(/ a month$/, ''));
  const last = open.pop();
  const list = open.length ? `${open.join(', ')} and ${last}` : last;
  return [
    ...rows.filter((r) => r.value !== UNLIMITED),
    ...(list ? [{ label: UNLIMITED, value: sentence(list) }] : []),
  ];
}

/** "Open leads, Quotes and Invoices" → "Open leads, quotes and invoices". */
const sentence = (text: string) => text.charAt(0) + text.slice(1).toLowerCase();

export const PLAN_ROWS: PlanRow[] = [
  ...LIMITED_RESOURCES.map((resource) => ({
    label: ROW_LABELS[resource],
    value: (p: OfferedPlan) => {
      const limit = p.limits[resource];
      return limit === null ? UNLIMITED : String(limit);
    },
  })),
  {
    label: 'Name on the client portal',
    value: (p) => (p.ownBranding ? 'Yours only' : 'Yours, with “Powered by Agency OS”'),
  },
];
