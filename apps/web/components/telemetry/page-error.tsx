'use client';

import { Alert, Button } from '@agency-os/ui';
import { useEffect } from 'react';
import { reportProblem } from '@/lib/telemetry/browser-errors';

/** What every error page shows: that the page didn't load, what to do, and one button. */
export function PageError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => reportProblem(error), [error]);
  return (
    <Alert tone="danger" title="This page didn’t load">
      <p className="mb-3">Check your connection, then try again.</p>
      <Button size="lg" onClick={retry}>
        Try again
      </Button>
    </Alert>
  );
}
