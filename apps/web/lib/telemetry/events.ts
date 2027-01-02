// What may be counted (docs/02-product/metrics.md). Each property lists its possible values,
// so a name, an email, an amount or an id has nowhere to go: a value that isn't on its list is
// left out before anything is sent.
import { LEAD_SOURCES, SUPPORTED_COUNTRIES } from '@agency-os/core';
import { STAGES } from '../data/types';

const YES_NO = [true, false] as const;
const CURRENCIES = ['INR', 'USD', 'GBP', 'EUR', 'AED', 'SGD', 'AUD', 'CAD'] as const;

export const EVENTS = {
  workspace_created: { country: SUPPORTED_COUNTRIES },
  sample_data_loaded: {},
  sample_data_removed: {},
  lead_created: { source: LEAD_SOURCES, via: ['manual', 'import'] },
  lead_stage_changed: { to: STAGES.map((s) => s.id) },
  proposal_sent: {},
  client_invited: { channel: ['email'] },
  project_created: { from_quote: YES_NO },
  gate_approval_requested: {},
  task_created: {},
  invoice_sent: {},
  payment_received: { currency: CURRENCIES, partial: YES_NO },
  daily_update_posted: {},
} as const satisfies Record<string, Record<string, readonly (string | boolean)[]>>;

export type EventName = keyof typeof EVENTS;
export type EventProps<E extends EventName> = {
  [K in keyof (typeof EVENTS)[E]]?: string | boolean;
};

/** The properties that are on the list, and nothing else. */
export function allowedProps(event: EventName, props: Record<string, unknown>) {
  const allowed: Record<string, readonly (string | boolean)[]> = EVENTS[event];
  return Object.fromEntries(
    Object.entries(props).filter(
      ([key, value]) =>
        Object.hasOwn(allowed, key) && allowed[key]!.includes(value as string | boolean),
    ),
  ) as Record<string, string | boolean>;
}
