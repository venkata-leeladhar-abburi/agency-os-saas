import { formatDate } from '@agency-os/core';
import type { Metadata } from 'next';
import Link from 'next/link';
import { legalPage, published, type LegalPage } from '@/lib/marketing/legal';
import { publicMetadata } from '@/lib/marketing/metadata';

export function legalMetadata(href: string): Metadata {
  const page = legalPage(href);
  return {
    ...publicMetadata({
      path: page.href,
      title: `${page.title} · Agency OS`,
      description: `Agency OS: ${page.about}.`,
    }),
    // A page without its text has nothing to find.
    ...(published(page) ? {} : { robots: { index: false, follow: true } }),
  };
}

/** One legal page: its text when the lawyer has approved it, or that it is being prepared. */
export function Legal({ page }: { page: LegalPage }) {
  return (
    <div className="mx-auto grid w-full max-w-content gap-x-16 gap-y-8 px-4 pt-10 pb-16 sm:px-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] lg:pt-16 lg:pb-24">
      <div className="grid content-start gap-3">
        <h1 className="text-display text-balance">{page.title}</h1>
        {published(page) ? (
          <p className="text-body text-muted-foreground">In effect from {formatDate(page.from!)}</p>
        ) : null}
      </div>
      {published(page) ? (
        <div className="grid max-w-prose gap-8">
          {page.sections.map((s) => (
            <section key={s.heading} className="grid gap-3">
              <h2 className="text-title-md">{s.heading}</h2>
              {s.paragraphs.map((text) => (
                <p key={text} className="text-body-lg text-pretty">
                  {text}
                </p>
              ))}
            </section>
          ))}
        </div>
      ) : (
        <div className="grid max-w-prose justify-items-start gap-3 lg:pt-2">
          <h2 className="text-title-lg">This page is being prepared</h2>
          <p className="text-body-lg text-pretty text-muted-foreground">
            It will set out {page.about}. The text comes from a lawyer, and it will be here before
            Agency OS opens to everyone.
          </p>
          <Link
            href="/"
            className="mt-2 inline-flex min-h-control-xl items-center font-medium text-link underline decoration-1 underline-offset-3"
          >
            Go to the home page
          </Link>
        </div>
      )}
    </div>
  );
}
