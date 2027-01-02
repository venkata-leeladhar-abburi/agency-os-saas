// Server only. Usage analytics go to PostHog from here and nowhere else: a page tells this site
// its address (/api/events), and only the kind of page goes on. So PostHog never sees a
// visitor's IP address, browser or link, and no outside script runs on a page. Off without
// NEXT_PUBLIC_POSTHOG_KEY, and for everyone who hasn't said yes.
// The capture API: https://posthog.com/docs/api/capture
import { cookies, headers } from 'next/headers';
import { after } from 'next/server';
import { resolveAppUrl } from '../app-url';
import { ANALYTICS_COOKIE, readAnswer, type Answer } from './consent';
import { allowedProps, type EventName, type EventProps } from './events';
import { clientFacing, routePattern } from './route-pattern';

const EU = 'https://eu.i.posthog.com';

// Read when asked, not when built, so a key added later needs no new build.
const env = () => process.env;

export type AnalyticsTarget = { key: string; url: string; region: 'EU' | 'US' | null };

/** Where events go, or null while analytics are off. PostHog's EU cloud unless a host is set. */
export function analyticsTarget(
  e: Record<string, string | undefined> = env(),
): AnalyticsTarget | null {
  const key = e.NEXT_PUBLIC_POSTHOG_KEY?.trim();
  if (!key) return null;
  try {
    const { origin, hostname } = new URL(e.NEXT_PUBLIC_POSTHOG_HOST?.trim() || EU);
    const region = /^eu\.(i\.)?posthog\.com$/.test(hostname)
      ? 'EU'
      : /^(us|app)\.(i\.)?posthog\.com$/.test(hostname)
        ? 'US'
        : null;
    return { key, url: `${origin}/i/v0/e/`, region };
  } catch {
    // A mistyped address must not send events somewhere unexpected.
    return null;
  }
}

/**
 * What this visitor said. A browser that sends the Global Privacy Control signal has already
 * said no, so it isn't asked; an answer given here still comes first.
 */
export async function analyticsAnswer(): Promise<Answer> {
  const given = readAnswer((await cookies()).get(ANALYTICS_COOKIE)?.value);
  if (given) return given;
  return (await headers()).get('sec-gpc') === '1' ? { choice: 'no' } : null;
}

/** One event as PostHog receives it: a random visitor, no profile, no place on the map. */
export function captureBody(
  target: AnalyticsTarget,
  event: EventName | '$pageview',
  visitor: string,
  properties: Record<string, unknown>,
  now = new Date(),
) {
  return {
    api_key: target.key,
    event,
    distinct_id: visitor,
    timestamp: now.toISOString(),
    properties: { ...properties, $process_person_profile: false, $geoip_disable: true },
  };
}

async function send(body: ReturnType<typeof captureBody>, url: string) {
  try {
    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(3_000),
    });
  } catch {
    // A count that gets lost is never worth an error.
  }
}

/** Counts something a member did, from a server action, if they allowed it. Never throws. */
export async function track<E extends EventName>(event: E, props: EventProps<E>): Promise<void> {
  const target = analyticsTarget();
  if (!target) return;
  const answer = await analyticsAnswer();
  if (answer?.choice !== 'yes') return;
  const body = captureBody(target, event, answer.visitor, allowedProps(event, props));
  after(() => send(body, target.url));
}

/** Counts a page view, as the kind of page. Pages an agency's clients open are never counted. */
export async function trackPage(path: string): Promise<void> {
  const target = analyticsTarget();
  const pattern = routePattern(path);
  if (!target || clientFacing(pattern)) return;
  const answer = await analyticsAnswer();
  if (answer?.choice !== 'yes') return;
  const body = captureBody(target, '$pageview', answer.visitor, {
    $current_url: `${resolveAppUrl() || 'http://localhost'}${pattern}`,
    $pathname: pattern,
  });
  after(() => send(body, target.url));
}
