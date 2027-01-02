'use client';

import { PageError } from '@/components/telemetry/page-error';
import { GeistMono, GeistSans } from './fonts';
import './globals.css';

/** When the root layout itself fails. It replaces the whole document, so it brings its own. */
export default function GlobalError(props: { error: unknown; retry: () => void }) {
  return (
    <html lang="en-IN" className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <body>
        <title>This page didn’t load · Agency OS</title>
        <main className="mx-auto grid min-h-dvh w-full max-w-md content-center px-4 py-10">
          <PageError {...props} />
        </main>
      </body>
    </html>
  );
}
