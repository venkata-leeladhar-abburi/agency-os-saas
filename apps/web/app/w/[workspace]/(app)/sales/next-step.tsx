import { buttonVariants, Card } from '@agency-os/ui';
import Link from 'next/link';

/** What to do once the work is agreed: start its project, or open the one already started. */
export function NextStep({
  slug,
  project,
  startHref,
  invoiceHref,
  retainerHref,
}: {
  slug: string;
  project: { id: string; name: string } | null;
  /** New project, filled in from the quote or proposal. */
  startHref: string;
  /** A one-off invoice instead, for a client's quote. */
  invoiceHref?: string;
  /** A retainer instead, when the quote's price is for every month, quarter or year. */
  retainerHref?: string;
}) {
  if (project)
    return (
      <Card title="The project has started" description={project.name}>
        <Link
          href={`/w/${slug}/projects/${project.id}`}
          className={buttonVariants({ variant: 'primary' })}
        >
          Open project
        </Link>
      </Card>
    );
  return (
    <Card
      title="Next: start the project"
      description="The client, budget, scope and payment schedule are filled in for you."
    >
      <div className="flex flex-wrap gap-2">
        <Link href={startHref} className={buttonVariants({ variant: 'primary' })}>
          Start the project
        </Link>
        {invoiceHref ? (
          <Link href={invoiceHref} className={buttonVariants({})}>
            Create invoice
          </Link>
        ) : null}
        {retainerHref ? (
          <Link href={retainerHref} className={buttonVariants({})}>
            Bill it as a retainer
          </Link>
        ) : null}
      </div>
    </Card>
  );
}
