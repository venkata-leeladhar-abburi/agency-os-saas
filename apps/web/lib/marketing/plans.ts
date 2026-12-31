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

const ROW_LABELS: Record<LimitedResource, string> = {
  members: 'Members',
  portal_clients: 'Clients with a portal',
  open_leads: 'Open leads',
  quotes_per_month: 'Quotes a month',
  proposals_per_month: 'Proposals a month',
  invoices_per_month: 'Invoices a month',
};

export type PlanRow = { label: string; value: (plan: OfferedPlan) => string };

export const PLAN_ROWS: PlanRow[] = [
  ...LIMITED_RESOURCES.map((resource) => ({
    label: ROW_LABELS[resource],
    value: (p: OfferedPlan) => {
      const limit = p.limits[resource];
      return limit === null ? 'Unlimited' : String(limit);
    },
  })),
  {
    label: 'Name on the client portal',
    value: (p) => (p.ownBranding ? 'Yours only' : 'Yours, with “Powered by Agency OS”'),
  },
];
