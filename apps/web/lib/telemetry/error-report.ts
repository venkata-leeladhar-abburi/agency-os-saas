// Server only. Errors go to Sentry from here and nowhere else: the browser sends its errors to
// /api/errors on this site, so no other company's script or address is on a page. Off without
// SENTRY_DSN. Sent as an envelope over HTTPS, which is all Sentry needs:
// https://develop.sentry.dev/sdk/foundations/envelopes/
import { errorCode, scrubMessage, scrubStack, scrubType, type Frame } from './scrub';

// Read when asked, not when built, so a key added later needs no new build.
const env = () => process.env;

export type SentryTarget = { url: string; key: string };

/** Where a DSN points: {protocol}://{key}@{host}{path}/{project}. Null when it isn't one. */
export function parseDsn(dsn: string | undefined): SentryTarget | null {
  if (!dsn) return null;
  try {
    const u = new URL(dsn.trim());
    const at = u.pathname.lastIndexOf('/');
    const project = u.pathname.slice(at + 1);
    if (!/^https?:$/.test(u.protocol) || !u.username || !/^\d+$/.test(project)) return null;
    return {
      url: `${u.origin}${u.pathname.slice(0, at)}/api/${project}/envelope/`,
      key: u.username,
    };
  } catch {
    return null;
  }
}

export const errorReportsOn = () => parseDsn(env().SENTRY_DSN) !== null;

export type Problem = {
  where: 'browser' | 'server';
  type: unknown;
  message: unknown;
  stack?: string;
  /** The kind of page, never its address. */
  route?: string;
  /** What was running: render, route, action, proxy or job. */
  during?: string;
  /** Next's own id for a server error; the full message is beside it in the server's log. */
  digest?: unknown;
  code?: string;
};

type SentryEvent = {
  event_id: string;
  timestamp: number;
  platform: 'javascript' | 'node';
  level: 'error';
  environment: string;
  release?: string;
  transaction?: string;
  tags: Record<string, string>;
  exception: {
    values: {
      type: string;
      value: string;
      mechanism: { type: 'generic'; handled: false };
      stacktrace?: { frames: Frame[] };
    }[];
  };
  sdk: { name: string; version: string };
};

/**
 * The whole report. It is built field by field from scrubbed parts, so it can't pick up a
 * user, a cookie, a header, an IP address, a form value or an address bar by accident.
 */
export function errorEvent(problem: Problem, now = new Date()): SentryEvent {
  const frames = scrubStack(problem.stack);
  const route = problem.route && /^[\w/[\]().@-]{1,200}$/.test(problem.route) ? problem.route : '';
  const digest = /^[\w@;-]{1,64}$/.test(String(problem.digest ?? '')) ? String(problem.digest) : '';
  const tags: Record<string, string> = {
    where: problem.where,
    ...(route ? { route } : {}),
    ...(problem.during && /^[a-z]{1,20}$/.test(problem.during) ? { during: problem.during } : {}),
    ...(digest && digest !== 'undefined' ? { digest } : {}),
    ...(problem.code ? { code: problem.code } : {}),
  };
  const release = env().VERCEL_GIT_COMMIT_SHA;
  return {
    event_id: crypto.randomUUID().replaceAll('-', ''),
    timestamp: now.getTime() / 1000,
    platform: problem.where === 'browser' ? 'javascript' : 'node',
    level: 'error',
    environment: env().VERCEL_ENV ?? env().NODE_ENV ?? 'development',
    ...(release ? { release } : {}),
    ...(route ? { transaction: route } : {}),
    tags,
    exception: {
      values: [
        {
          type: scrubType(problem.type),
          value: scrubMessage(typeof problem.message === 'string' ? problem.message : ''),
          mechanism: { type: 'generic', handled: false },
          ...(frames.length ? { stacktrace: { frames } } : {}),
        },
      ],
    },
    sdk: { name: 'agency-os.reports', version: '1' },
  };
}

/** Sends a report. Never throws and never waits long: a lost report mustn't cost a request. */
export async function sendProblem(problem: Problem): Promise<void> {
  const target = parseDsn(env().SENTRY_DSN);
  if (!target) return;
  const event = errorEvent(problem);
  const body = [
    { event_id: event.event_id, sent_at: new Date().toISOString() },
    { type: 'event' },
    event,
  ]
    .map((part) => JSON.stringify(part))
    .join('\n');
  try {
    await fetch(target.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-sentry-envelope',
        'X-Sentry-Auth': `Sentry sentry_version=7, sentry_client=agency-os/1, sentry_key=${target.key}`,
      },
      body: `${body}\n`,
      signal: AbortSignal.timeout(3_000),
    });
  } catch {
    // Sentry can't be reached. The error is still in the server's own log.
  }
}

/** An error caught on the server. */
export async function reportServerError(
  error: unknown,
  at: { route?: string; during?: string } = {},
): Promise<void> {
  const e = (error && typeof error === 'object' ? error : { message: error }) as {
    name?: unknown;
    message?: unknown;
    stack?: unknown;
    digest?: unknown;
  };
  await sendProblem({
    where: 'server',
    type: e.name,
    message: e.message,
    stack: typeof e.stack === 'string' ? e.stack : undefined,
    digest: e.digest,
    code: errorCode(error),
    ...at,
  });
}
