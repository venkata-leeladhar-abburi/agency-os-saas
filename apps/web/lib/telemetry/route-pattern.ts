// Addresses in Agency OS hold link tokens, workspace names and record ids. What leaves for
// analytics or error tracking is only the kind of page: /w/[workspace]/leads/[id].

/** What follows these first words is always somebody's: a workspace, a link's token. */
const OWNED: Record<string, string> = {
  w: '[workspace]',
  p: '[workspace]',
  f: '[workspace]',
  pay: '[token]',
  proposal: '[token]',
  invite: '[token]',
  prototype: '[screen]',
};

/** Every fixed part of an address in app/. route-pattern.test.ts compares it with the folders. */
const KNOWN = new Set(
  `w p f pay proposal invite prototype home setup sign-in two-factor auth callback api health
   inngest webhooks razorpay events errors pricing terms privacy refunds account knowledge
   messages payments projects pdf clients new dashboard invoices reminder leads import
   notifications sales proposals quotes settings audit branding data members plan profile tasks
   team edit export as folders help template`.split(/\s+/),
);

/** The page's kind, from its address. Anything not known by name becomes [id]. */
export function routePattern(path: string): string {
  const parts = (path.split(/[?#]/, 1)[0] ?? '').split('/').filter(Boolean);
  const shown = parts.map((part, i) => {
    const before = parts[i - 1];
    if (i === 1 && before && OWNED[before]) return OWNED[before];
    if (i === 3 && before === 'as') return '[client]';
    return KNOWN.has(part) ? part : '[id]';
  });
  return `/${shown.join('/')}`;
}

/**
 * Pages opened by an agency's clients and leads: the portal, pay links, proposals, invitations
 * and the enquiry form. Usage is never measured there, so nobody is asked about it either.
 */
export function clientFacing(pattern: string): boolean {
  return /^\/(p|f|pay|proposal|invite)(\/|$)/.test(pattern);
}
