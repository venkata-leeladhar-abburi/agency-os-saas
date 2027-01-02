'use client';

import { useEffect } from 'react';
import { reportProblem } from '@/lib/telemetry/browser-errors';

/**
 * What every error page shows: that the page didn't load, what to do, and one button. Every
 * page carries this code in case it's needed, so it is plain markup in the look of Alert and
 * Button (packages/ui) instead of those components and what they load.
 */
export function PageError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => reportProblem(error), [error]);
  return (
    <div role="alert" className="grid gap-3 rounded-lg bg-danger-soft p-4 text-body">
      <div>
        <h1 className="font-semibold">This page didn’t load</h1>
        <p className="mt-0.5">Check your connection, then try again.</p>
      </div>
      <button
        type="button"
        onClick={retry}
        className="inline-flex h-control-xl cursor-pointer items-center justify-self-start rounded-md border border-border-strong bg-card px-4.5 text-body-medium shadow-xs transition-[background-color] duration-120 hover:bg-accent"
      >
        Try again
      </button>
    </div>
  );
}
