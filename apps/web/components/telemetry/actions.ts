'use server';

import { cookies, headers } from 'next/headers';
import { ANALYTICS_COOKIE, ANSWER_LASTS_SECONDS, writeAnswer } from '@/lib/telemetry/consent';

/** Keeps the answer to "Allow usage analytics?". Saying no also drops the random visitor id. */
export async function chooseAnalyticsAction(form: FormData) {
  const proto = (await headers()).get('x-forwarded-proto')?.split(',')[0]?.trim();
  (await cookies()).set(
    ANALYTICS_COOKIE,
    writeAnswer(form.get('analytics') === 'yes', crypto.randomUUID()),
    {
      httpOnly: true,
      sameSite: 'lax',
      secure: proto === 'https',
      path: '/',
      maxAge: ANSWER_LASTS_SECONDS,
    },
  );
}
