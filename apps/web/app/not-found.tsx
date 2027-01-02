import { buttonVariants, Logo } from '@agency-os/ui';
import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = { title: 'Page not found · Agency OS' };

/** An address that leads nowhere, outside a workspace or a portal (status 404). */
export default function NotFound() {
  return (
    <main className="mx-auto grid min-h-dvh w-full max-w-md content-center justify-items-start gap-4 px-4 py-10">
      <Logo />
      <h1 className="text-title-lg">There’s no page at this address</h1>
      <p className="text-body-lg text-muted-foreground">
        The link may be old, or a letter may be missing. Check the address, or start from the home
        page.
      </p>
      <Link href="/" className={buttonVariants({ variant: 'primary', size: 'xl' })}>
        Go to the home page
      </Link>
    </main>
  );
}
