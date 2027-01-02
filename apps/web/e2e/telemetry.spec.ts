import { createServer, type Server } from 'node:http';
import { expect, test, type Page } from '@playwright/test';
import { SIZES, sound } from './helpers';

// Usage analytics and error reports, sent to a stand-in for PostHog and Sentry on this computer.
// Run with the keys pointing at it (TELEMETRY_SINK is its port):
//   EXAMPLE_MODE=true TELEMETRY_SINK=3990 NEXT_PUBLIC_POSTHOG_KEY=phc_test \
//   NEXT_PUBLIC_POSTHOG_HOST=http://127.0.0.1:3990 SENTRY_DSN=http://test@127.0.0.1:3990/1 \
//   pnpm exec playwright test e2e/telemetry.spec.ts
const port = Number(process.env.TELEMETRY_SINK);
test.skip(!port, 'Needs the stand-in and its keys');
test.describe.configure({ mode: 'serial' });

let sink: Server;
let got: { url: string; body: string }[] = [];
const events = () =>
  got
    .filter((g) => g.url === '/i/v0/e/')
    .map(
      (g) =>
        JSON.parse(g.body) as {
          event: string;
          distinct_id: string;
          properties: Record<string, unknown>;
        },
    );
const reports = () => got.filter((g) => g.url === '/api/1/envelope/').map((g) => g.body);

test.beforeAll(async () => {
  sink = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += String(d)));
    req.on('end', () => {
      got.push({ url: req.url!, body });
      res.end('{}');
    });
  });
  await new Promise<void>((ready) => sink.listen(port, '127.0.0.1', ready));
});
test.afterAll(() => new Promise((done) => sink.close(done)));
test.beforeEach(() => {
  got = [];
});

const notice = (page: Page) => page.getByRole('region', { name: 'Allow usage analytics?' });
/** Long enough for an event that should not come to have come. */
const settle = (page: Page) => page.waitForTimeout(800);

for (const [size, device] of Object.entries(SIZES)) {
  test.describe(size, () => {
    test.use(device);

    test('asks once; no is as easy as yes, is kept, and sends nothing', async ({ page }) => {
      await page.goto('/');
      await expect(notice(page)).toBeVisible();
      await sound(page);
      const no = await page.getByRole('button', { name: 'Don’t allow' }).boundingBox();
      const yes = await page.getByRole('button', { name: 'Allow', exact: true }).boundingBox();
      expect([no!.width, no!.height]).toEqual([yes!.width, yes!.height]);
      expect(no!.height).toBeGreaterThanOrEqual(44);
      await page.getByRole('button', { name: 'Don’t allow' }).click();
      await expect(notice(page)).toBeHidden();
      await page.goto('/pricing');
      await expect(notice(page)).toBeHidden();
      await expect(page.getByText('Usage analytics are off.')).toBeVisible();
      await page.goto('/w/one-stop');
      await expect(notice(page)).toBeHidden();
      await settle(page);
      expect(events()).toEqual([]);
      const kept = (await page.context().cookies()).find((c) => c.name === 'aos_analytics')!;
      expect(kept).toMatchObject({ value: 'no', httpOnly: true, sameSite: 'Lax' });
    });

    test('in the app it asks above the page, and covers nothing', async ({ page }) => {
      await page.goto('/w/one-stop');
      await expect(notice(page)).toBeVisible();
      await sound(page);
    });
  });
}

test('the answer works without a script', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto('/');
  await page.getByRole('button', { name: 'Don’t allow' }).click();
  await expect(notice(page)).toBeHidden();
  await context.close();
});

test('after a yes it counts kinds of pages and actions, and stops when told to', async ({
  page,
}) => {
  await page.goto('/');
  await settle(page);
  expect(events()).toEqual([]);
  await page.getByRole('button', { name: 'Allow', exact: true }).click();
  await expect(notice(page)).toBeHidden();
  await expect.poll(() => events().map((e) => e.properties.$pathname)).toEqual(['/']);

  await page.goto('/w/one-stop/leads/new');
  await page.getByLabel('Name', { exact: true }).fill('Kiran Secret');
  await page.getByLabel(/^Phone or email/).fill('kiran.secret@example.com');
  await page.getByLabel(/^Value/).fill('4,86,000');
  await page.getByRole('button', { name: 'Add lead' }).click();
  await page.waitForURL(/\/leads\/(?!new)[\w-]+$/);
  await expect
    .poll(() => events().find((e) => e.event === 'lead_created')?.properties)
    .toMatchObject({ source: 'referral', via: 'manual' });
  await expect
    .poll(() => events().map((e) => e.properties.$pathname))
    .toContain('/w/[workspace]/leads/[id]');
  expect(JSON.stringify(got)).not.toMatch(/kiran|secret|4,?86,?000|one-stop/i);
  expect(new Set(events().map((e) => e.distinct_id)).size).toBe(1);

  await page.goto('/w/one-stop/settings/profile');
  await sound(page);
  await page.getByRole('button', { name: 'Turn off usage analytics' }).click();
  await expect(page.getByText('Usage analytics are off.')).toBeVisible();
  await settle(page);
  const before = events().length;
  await page.goto('/w/one-stop/leads');
  await settle(page);
  expect(events()).toHaveLength(before);
});

test('pages an agency’s clients open never ask and never count', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Allow', exact: true }).click();
  await expect.poll(() => events().length).toBe(1);
  await page.goto('/p/one-stop/as/mitra');
  await page.goto('/p/one-stop/payments');
  await page.goto('/f/one-stop');
  await settle(page);
  expect(events()).toHaveLength(1);
  await page.context().clearCookies({ name: 'aos_analytics' });
  await page.goto('/p/one-stop/projects');
  await expect(notice(page)).toHaveCount(0);
});

test('a browser error reaches Sentry scrubbed, once, through this site only', async ({ page }) => {
  const others: string[] = [];
  page.on('request', (r) => {
    if (new URL(r.url()).hostname !== 'localhost') others.push(r.url());
  });
  await page.goto('/w/one-stop/leads/kite');
  await page.evaluate(() => {
    for (let i = 0; i < 3; i++)
      setTimeout(() => {
        throw new TypeError('Client Kite & Co not found for kiran@kite.example, ₹4,86,000');
      });
  });
  await expect.poll(() => reports().length).toBe(1);
  await settle(page);
  expect(reports()).toHaveLength(1);
  const event = JSON.parse(reports()[0]!.split('\n')[2]!) as {
    tags: object;
    exception: { values: { type: string; value: string }[] };
  };
  expect(event.exception.values[0]).toMatchObject({
    type: 'TypeError',
    value: 'Client … not found for …',
  });
  expect(event.tags).toEqual({ where: 'browser', route: '/w/[workspace]/leads/[id]' });
  expect(reports()[0]).not.toMatch(/kite|kiran|4,86|one-stop/i);
  expect(others).toEqual([]);
});
