import { Button, cn } from '@agency-os/ui';
import { analyticsAnswer, analyticsTarget, type AnalyticsTarget } from '@/lib/telemetry/analytics';
import { chooseAnalyticsAction } from './actions';
import { PageViews } from './page-views';

/**
 * Asks once whether usage may be counted, and counts only after a yes. It needs no script to
 * ask: both answers are buttons of one plain form. Nothing at all while analytics are off.
 */
export async function UsageAnalytics({ place }: { place: 'page' | 'app' }) {
  const target = analyticsTarget();
  if (!target) return null;
  const answer = await analyticsAnswer();
  if (answer?.choice === 'yes') return <PageViews />;
  return answer ? null : <ConsentNotice place={place} region={target.region} />;
}

/** At the foot of a public page; above the content inside the app, where it covers nothing. */
function ConsentNotice({
  place,
  region,
}: {
  place: 'page' | 'app';
  region: AnalyticsTarget['region'];
}) {
  return (
    <section
      aria-labelledby="usage-analytics"
      className={cn(
        'border-border bg-card text-card-foreground',
        place === 'page' ? 'sticky bottom-0 z-40 border-t shadow-lg' : 'mb-4 rounded-lg border',
      )}
    >
      <div
        className={cn(
          'flex flex-wrap items-center justify-between gap-x-12 gap-y-3',
          place === 'page' ? 'mx-auto max-w-content px-4 py-4 sm:px-8' : 'px-5 py-4 max-sm:px-4',
        )}
      >
        <div className="grid max-w-prose gap-1">
          <h2 id="usage-analytics" className="text-title-sm">
            Allow usage analytics?
          </h2>
          <p className="text-body text-pretty text-muted-foreground">
            They count which pages and features are used, to show what to improve. Names, client
            details, amounts and links are never sent.
          </p>
          <details className="text-body text-muted-foreground">
            <summary className="w-fit cursor-pointer py-1 font-medium text-foreground">
              What is sent
            </summary>
            <p className="pb-1 text-pretty">
              The kind of page, like “a lead”, the kind of action, like “invoice issued”, and a
              random number kept in a cookie for six months. It goes to PostHog
              {region ? `, in the ${region}` : ''}. You can change your answer at any time at the
              bottom of the public pages, or in Settings, Your profile.
            </p>
          </details>
        </div>
        {/* The same size and weight, side by side: no is as easy as yes. */}
        <form action={chooseAnalyticsAction} className="grid grid-cols-2 gap-2 max-sm:w-full">
          <Button type="submit" size="xl" name="analytics" value="no">
            Don’t allow
          </Button>
          <Button type="submit" size="xl" name="analytics" value="yes">
            Allow
          </Button>
        </form>
      </div>
    </section>
  );
}
