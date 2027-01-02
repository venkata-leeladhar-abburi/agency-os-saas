// The example workspace's retainers: one ready to bill with a price change coming, one billed
// each quarter in dollars after the work, and one paused. Example data, labelled so on screen.
import { retainerAmount, type RetainerLine } from '@agency-os/core';
import type { Retainer } from './retainer-types';

const line = (description: string, rateMinor: bigint): RetainerLine => ({
  description,
  sac: '998314',
  quantity: '1',
  rateMinor,
  taxRateBp: 1800,
});

const price = (fromOn: string, lines: RetainerLine[], tellClient = false) => ({
  fromOn,
  lines,
  amountMinor: retainerAmount(lines),
  tellClient,
});

const dayOf = (date: string) => Number(date.slice(8));

/** `date` and `iso` count days from today, like the rest of the example data. */
export function exampleRetainers(
  date: (offset: number) => string,
  iso: (offset: number) => string,
): Retainer[] {
  const care = [line('Website care', 12_000_00n), line('Content updates', 3_000_00n)];
  const posts = [line('Social media posts', 8_000_00n)];
  const support = [line('App support', 600_00n)];
  return [
    {
      id: 'acme-care',
      clientId: 'acme',
      projectId: null,
      name: 'Website care',
      currency: 'INR',
      terms: {
        startsOn: date(-3),
        endsOn: null,
        billingDay: dayOf(date(-3)),
        every: 'month',
        timing: 'advance',
        first: 'days',
        pausedOn: null,
        pauses: [],
      },
      prices: [
        price(date(-3), care),
        price(
          date(75),
          [line('Website care', 15_000_00n), line('Content updates', 3_000_00n)],
          true,
        ),
      ],
      billed: [],
      createdAt: iso(-6),
    },
    {
      id: 'northwind-support',
      clientId: 'northwind',
      projectId: null,
      name: 'App support',
      currency: 'USD',
      terms: {
        startsOn: date(-20),
        endsOn: null,
        billingDay: dayOf(date(-20)),
        every: 'quarter',
        timing: 'after',
        first: 'days',
        pausedOn: null,
        pauses: [],
      },
      prices: [price(date(-20), support)],
      billed: [],
      createdAt: iso(-22),
    },
    {
      id: 'mitra-social',
      clientId: 'mitra',
      projectId: null,
      name: 'Social media posts',
      currency: 'INR',
      terms: {
        startsOn: date(-10),
        endsOn: null,
        billingDay: dayOf(date(-10)),
        every: 'month',
        timing: 'after',
        first: 'days',
        pausedOn: date(-2),
        pauses: [],
      },
      prices: [price(date(-10), posts)],
      billed: [],
      createdAt: iso(-12),
    },
  ];
}
