import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { SIZES } from './helpers';

// The public pages: home, pricing and the legal pages. They need no keys and no example mode.
const PAGES = ['/', '/pricing', '/terms', '/privacy', '/refunds', '/no-such-page'];

async function clean(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
}

for (const [size, device] of Object.entries(SIZES)) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`public pages are accessible and fit, ${size}, ${colorScheme}`, async ({ browser }) => {
      const context = await browser.newContext({ ...device, colorScheme });
      const page = await context.newPage();
      for (const path of PAGES) {
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
        await clean(page);
        const wider = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(wider, path).toBeLessThanOrEqual(0);
      }
      await context.close();
    });
  }
}

test('the home page fits a 320px phone', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 320, height: 700 } });
  const page = await context.newPage();
  for (const path of ['/', '/pricing']) {
    await page.goto(path);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  }
  await context.close();
});

test('the GST example follows the client’s place, from the keyboard and without a script', async ({
  browser,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto('/');
  await expect(page.getByText('CGST and SGST, half each')).toBeVisible();
  await page.getByRole('radio', { name: 'Your state' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('radio', { name: 'Another state' })).toBeChecked();
  await expect(page.getByText('IGST, because the client is in another state.')).toBeVisible();
  await expect(page.getByText('CGST and SGST, half each')).toBeHidden();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByText('export under LUT').first()).toBeVisible();
  await context.close();
});

test('the prices on the page are the ones a workspace is offered', async ({ page }) => {
  await page.goto('/pricing');
  const head = page.getByRole('table', { name: 'Plans, prices and limits' });
  for (const price of ['₹0', '₹1,499', '₹3,499', '₹7,999']) await expect(head).toContainText(price);
});

test('each page names itself to search engines and link previews', async ({ page, request }) => {
  for (const path of ['/', '/pricing']) {
    await page.goto(path);
    const content = (selector: string) => page.locator(selector).first().getAttribute('content');
    expect((await content('meta[name="description"]'))!.length).toBeGreaterThan(60);
    expect(await content('meta[property="og:title"]')).toBe(await page.title());
    expect(
      new URL((await page.locator('link[rel="canonical"]').getAttribute('href'))!).pathname,
    ).toBe(path);
    await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
    const image = new URL((await content('meta[property="og:image"]'))!);
    const res = await request.get(image.pathname + image.search);
    expect(res.headers()['content-type']).toBe('image/png');
  }
});

test('a legal page without its text says so, and search engines are kept out', async ({
  page,
  request,
}) => {
  for (const path of ['/terms', '/privacy', '/refunds']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: 'This page is being prepared' })).toBeVisible();
    await expect(page.locator('meta[name="robots"]').first()).toHaveAttribute('content', /noindex/);
  }
  expect(await (await request.get('/sitemap.xml')).text()).not.toMatch(/terms|privacy|refunds/);
});

test('with no analytics key nobody is asked, and no page calls another site', async ({ page }) => {
  test.skip(Boolean(process.env.TELEMETRY_SINK), 'This run has keys');
  const others: string[] = [];
  page.on('request', (r) => {
    if (new URL(r.url()).hostname !== 'localhost') others.push(r.url());
  });
  for (const path of ['/', '/pricing']) {
    await page.goto(path, { waitUntil: 'load' });
    await expect(page.getByText('Allow usage analytics?')).toHaveCount(0);
  }
  expect(others).toEqual([]);
});
