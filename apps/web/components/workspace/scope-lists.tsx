import type { Project } from '@/lib/data/types';

/** What was agreed: what's included and, when the proposal says so, what isn't. */
export function ScopeLists({ scope }: { scope: NonNullable<Project['scope']> }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {[
        { title: 'Included', items: scope.included },
        { title: 'Not included', items: scope.excluded },
      ].map(({ title, items }) =>
        items.length ? (
          <div key={title}>
            <h3 className="mb-1 text-body-medium">{title}</h3>
            <ul className="grid list-disc gap-1 pl-5 text-body [overflow-wrap:anywhere]">
              {items.map((item, i) => (
                <li key={i}>{item}</li>
              ))}
            </ul>
          </div>
        ) : null,
      )}
    </div>
  );
}
