import { after } from 'next/server';
import { callerIp } from '@/lib/origin';
import { allow } from '@/lib/rate-limit';
import { errorReportsOn, sendProblem } from '@/lib/telemetry/error-report';
import { ownBody } from '@/lib/telemetry/own-request';
import { routePattern } from '@/lib/telemetry/route-pattern';

const done = () => new Response(null, { status: 204 });

/** An error in a visitor's browser. It is scrubbed here, before it goes to Sentry. */
export async function POST(request: Request) {
  if (!errorReportsOn()) return done();
  const text = await ownBody(request, 32_000);
  if (!text || !(await allow('errorReports', await callerIp()))) return done();
  let sent: unknown;
  try {
    sent = JSON.parse(text);
  } catch {
    return done();
  }
  if (!sent || typeof sent !== 'object') return done();
  const { type, message, stack, path } = sent as Record<string, unknown>;
  after(() =>
    sendProblem({
      where: 'browser',
      type,
      message,
      stack: typeof stack === 'string' ? stack : undefined,
      route: typeof path === 'string' ? routePattern(path) : undefined,
    }),
  );
  return done();
}
