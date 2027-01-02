import { buttonVariants, cn, Logo } from '@agency-os/ui';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { AnalyticsLine } from '@/components/telemetry/analytics-choice';
import { UsageAnalytics } from '@/components/telemetry/usage-analytics';
import { LEGAL_PAGES } from '@/lib/marketing/legal';
import { ThemeSwitch } from '../theme-switch';

/** The public pages: home, pricing and the legal pages. */
export default function MarketingLayout({ children }: { children: ReactNode }) {
  return (
    // data-client: body text is 16px on phones, as on the other pages people open from a link.
    <div data-client className="flex min-h-dvh flex-col">
      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-card px-3 py-2 text-body-medium shadow-md focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to content
      </a>
      <header className="border-b border-border">
        <div className="mx-auto flex h-16 w-full max-w-content items-center justify-between gap-4 px-4 sm:px-8">
          <Link
            href="/"
            className="inline-flex min-h-control-xl items-center no-underline"
            aria-label="Agency OS, home"
          >
            <Logo />
          </Link>
          <nav aria-label="Main" className="flex items-center gap-1">
            <Link
              href="/pricing"
              className="inline-flex min-h-control-xl items-center px-3 text-body-medium text-foreground no-underline hover:underline"
            >
              Pricing
            </Link>
            <Link href="/sign-in" className={cn(buttonVariants({ size: 'lg' }))}>
              Sign in
            </Link>
          </nav>
        </div>
      </header>
      <main id="main" tabIndex={-1} className="flex-1 outline-none">
        {children}
      </main>
      <footer className="border-t border-border">
        <div className="mx-auto flex w-full max-w-content flex-wrap items-start justify-between gap-x-8 gap-y-6 px-4 py-8 sm:px-8">
          <div className="grid gap-2">
            <nav aria-label="Footer">
              <ul className="-mx-3 flex flex-wrap p-0">
                {[{ href: '/pricing', title: 'Pricing' }, ...LEGAL_PAGES].map(({ href, title }) => (
                  <li key={href}>
                    <Link
                      href={href}
                      className="inline-flex min-h-control-xl items-center px-3 text-body text-foreground no-underline hover:underline"
                    >
                      {title}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
            <p className="text-body text-muted-foreground">
              Agency OS is built by One Stop Solutions.
            </p>
            <AnalyticsLine />
          </div>
          <div className="pt-1.5">
            <ThemeSwitch />
          </div>
        </div>
      </footer>
      <UsageAnalytics place="page" />
    </div>
  );
}
