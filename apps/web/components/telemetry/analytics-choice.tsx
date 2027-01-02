import { Button, Card } from '@agency-os/ui';
import { analyticsAnswer, analyticsTarget } from '@/lib/telemetry/analytics';
import { chooseAnalyticsAction } from './actions';

/** Whether usage is counted for this browser; null while analytics are off for everyone. */
async function state(): Promise<{ on: boolean } | null> {
  if (!analyticsTarget()) return null;
  return { on: (await analyticsAnswer())?.choice === 'yes' };
}

/** The footer of the public pages: what was answered, and one button to change it. */
export async function AnalyticsLine() {
  const now = await state();
  if (!now) return null;
  return (
    <form
      action={chooseAnalyticsAction}
      className="flex flex-wrap items-center gap-x-2 text-body text-muted-foreground"
    >
      <span>Usage analytics are {now.on ? 'on' : 'off'}.</span>
      <button
        type="submit"
        name="analytics"
        value={now.on ? 'no' : 'yes'}
        className="inline-flex min-h-control-xl cursor-pointer items-center font-medium text-link underline decoration-1 underline-offset-3"
      >
        {now.on ? 'Turn off usage analytics' : 'Allow usage analytics'}
      </button>
    </form>
  );
}

/** The same choice in Settings, Your profile. */
export async function AnalyticsCard() {
  const now = await state();
  if (!now) return null;
  return (
    <Card
      title="Usage analytics"
      description="Counts which pages and features you use in this browser, to show what to improve. Names, client details, amounts and links are never sent."
    >
      <form action={chooseAnalyticsAction} className="flex flex-wrap items-center gap-3">
        <p className="text-body">Usage analytics are {now.on ? 'on' : 'off'}.</p>
        <Button type="submit" name="analytics" value={now.on ? 'no' : 'yes'}>
          {now.on ? 'Turn off usage analytics' : 'Allow usage analytics'}
        </Button>
      </form>
    </Card>
  );
}
