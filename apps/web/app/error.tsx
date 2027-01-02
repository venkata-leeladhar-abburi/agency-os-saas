'use client';

import { PageError } from '@/components/telemetry/page-error';

/** Any page without an error page of its own: the public pages, sign-in, pay and proposal links. */
export default function RootError(props: { error: unknown; retry: () => void }) {
  return (
    <main className="mx-auto grid min-h-dvh w-full max-w-md content-center px-4 py-10">
      <PageError {...props} />
    </main>
  );
}
