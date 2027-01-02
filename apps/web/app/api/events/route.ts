import { callerIp } from '@/lib/origin';
import { allow } from '@/lib/rate-limit';
import { analyticsTarget, trackPage } from '@/lib/telemetry/analytics';
import { ownBody } from '@/lib/telemetry/own-request';

const done = () => new Response(null, { status: 204 });

/** A page of this site was opened. The answer is always the same, whether it was counted or not. */
export async function POST(request: Request) {
  if (!analyticsTarget()) return done();
  const path = await ownBody(request, 2_000);
  if (path?.startsWith('/') && (await allow('pageViews', await callerIp()))) await trackPage(path);
  return done();
}
