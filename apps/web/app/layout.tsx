import type { Metadata } from 'next';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import { resolveAppUrl } from '@/lib/app-url';
import { errorReportsOn } from '@/lib/telemetry/error-report';
import { GeistMono, GeistSans } from './fonts';
import './globals.css';
import { Providers } from './providers';

export const metadata: Metadata = {
  title: 'Agency OS',
  // Makes the public pages' canonical address and link preview absolute.
  metadataBase: new URL(resolveAppUrl() || 'http://localhost:3000'),
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Set by proxy.ts: the theme script runs before the page paints, so it needs the nonce.
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  return (
    <html
      lang="en-IN"
      className={`${GeistSans.variable} ${GeistMono.variable}`}
      // Read by instrumentation-client.ts before the page becomes interactive.
      data-error-reports={errorReportsOn() ? 'on' : undefined}
      suppressHydrationWarning
    >
      <body>
        <Providers nonce={nonce}>{children}</Providers>
      </body>
    </html>
  );
}
