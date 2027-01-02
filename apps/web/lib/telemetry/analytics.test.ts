import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ANALYTICS_COOKIE, readAnswer, writeAnswer } from './consent';
import { allowedProps, EVENTS, type EventName } from './events';

const jar = new Map<string, string>();
const sent = new Map<string, string>();
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { value: jar.get(name) } : undefined),
  }),
  headers: async () => new Headers([...sent]),
}));
vi.mock('next/server', () => ({ after: (run: () => unknown) => run() }));

const { analyticsAnswer, analyticsTarget, track, trackPage } = await import('./analytics');

const VISITOR = '0b9f3c1e-1111-4222-8333-444455556666';
const fetch = vi.fn();
const bodies = () => fetch.mock.calls.map(([, init]) => JSON.parse(init.body));

beforeEach(() => {
  jar.clear();
  sent.clear();
  fetch.mockReset().mockResolvedValue(new Response());
  vi.stubGlobal('fetch', fetch);
  vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', 'phc_test');
  vi.stubEnv('NEXT_PUBLIC_POSTHOG_HOST', '');
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://app.example');
});

describe('where events go', () => {
  it('is nowhere without a key', () => {
    expect(analyticsTarget({})).toBeNull();
    expect(analyticsTarget({ NEXT_PUBLIC_POSTHOG_KEY: ' ' })).toBeNull();
  });
  it('is the EU unless a host is set', () => {
    expect(analyticsTarget({ NEXT_PUBLIC_POSTHOG_KEY: 'k' })).toEqual({
      key: 'k',
      url: 'https://eu.i.posthog.com/i/v0/e/',
      region: 'EU',
    });
    const us = {
      NEXT_PUBLIC_POSTHOG_KEY: 'k',
      NEXT_PUBLIC_POSTHOG_HOST: 'https://us.i.posthog.com/',
    };
    expect(analyticsTarget(us)).toMatchObject({
      url: 'https://us.i.posthog.com/i/v0/e/',
      region: 'US',
    });
  });
  it('is nowhere when the host is mistyped', () => {
    expect(
      analyticsTarget({ NEXT_PUBLIC_POSTHOG_KEY: 'k', NEXT_PUBLIC_POSTHOG_HOST: 'eu posthog' }),
    ).toBeNull();
  });
});

describe('consent', () => {
  it('remembers a yes with a random visitor, and a no with nothing', () => {
    expect(readAnswer(writeAnswer(true, VISITOR))).toEqual({ choice: 'yes', visitor: VISITOR });
    expect(writeAnswer(false, VISITOR)).toBe('no');
    expect(readAnswer('no')).toEqual({ choice: 'no' });
  });
  it('treats anything else as no answer', () => {
    for (const c of [undefined, '', 'yes', 'yes.kiran@kite.in', `yes.${VISITOR}x`, 'true'])
      expect(readAnswer(c)).toBeNull();
  });
  it('takes a browser’s privacy signal as a no, until the person says otherwise', async () => {
    expect(await analyticsAnswer()).toBeNull();
    sent.set('sec-gpc', '1');
    expect(await analyticsAnswer()).toEqual({ choice: 'no' });
    jar.set(ANALYTICS_COOKIE, writeAnswer(true, VISITOR));
    expect(await analyticsAnswer()).toMatchObject({ choice: 'yes' });
  });
  it('counts nothing before an answer, or after a no', async () => {
    await track('task_created', {});
    await trackPage('/pricing');
    jar.set(ANALYTICS_COOKIE, 'no');
    await track('task_created', {});
    await trackPage('/pricing');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('counts nothing after a yes while there is no key', async () => {
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', '');
    jar.set(ANALYTICS_COOKIE, writeAnswer(true, VISITOR));
    await track('task_created', {});
    await trackPage('/pricing');
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('what is sent after a yes', () => {
  beforeEach(() => jar.set(ANALYTICS_COOKIE, writeAnswer(true, VISITOR)));

  it('is the kind of page, never its address', async () => {
    await trackPage('/w/kite-and-co/leads/kiran-kumar?email=kiran@kite.in');
    expect(bodies()).toEqual([
      {
        api_key: 'phc_test',
        event: '$pageview',
        distinct_id: VISITOR,
        timestamp: expect.any(String),
        properties: {
          $current_url: 'https://app.example/w/[workspace]/leads/[id]',
          $pathname: '/w/[workspace]/leads/[id]',
          $process_person_profile: false,
          $geoip_disable: true,
        },
      },
    ]);
  });
  it('is nothing at all for pages an agency’s clients open', async () => {
    for (const p of ['/p/kite', '/pay/Zk3x', '/proposal/Zk3x', '/invite/Zk3x', '/f/kite'])
      await trackPage(p);
    expect(fetch).not.toHaveBeenCalled();
  });
  it('leaves out every value that isn’t on the event’s list', async () => {
    await track('lead_created', { source: 'referral', via: 'Kite & Co' });
    await track('payment_received', {
      currency: 'INR',
      partial: false,
      ...{ amount: 48600000n.toString(), client: 'Kite & Co', email: 'kiran@kite.in' },
    });
    expect(bodies().map((b) => b.properties)).toEqual([
      { source: 'referral', $process_person_profile: false, $geoip_disable: true },
      { currency: 'INR', partial: false, $process_person_profile: false, $geoip_disable: true },
    ]);
  });
  it('can’t carry a name, an email or an amount in any event', () => {
    const loose = { name: 'Kiran', email: 'kiran@kite.in', amount: 486000, __proto__: null };
    for (const event of Object.keys(EVENTS) as EventName[]) {
      const every = Object.fromEntries(Object.keys(EVENTS[event]).map((k) => [k, 'Kite & Co']));
      expect(allowedProps(event, { ...loose, ...every })).toEqual({});
    }
  });
  it('never fails an action when PostHog can’t be reached', async () => {
    fetch.mockRejectedValue(new Error('down'));
    await expect(track('task_created', {})).resolves.toBeUndefined();
  });
});
