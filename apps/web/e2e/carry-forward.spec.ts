import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

// M17: a deal is typed once. The quote, the signed proposal, the project and every invoice are
// made in example mode (EXAMPLE_MODE=true), which keeps its data in the server's memory.
test.skip(process.env.EXAMPLE_MODE !== 'true', 'Needs a server in example mode');
test.describe.configure({ mode: 'serial' });

const SIZES = {
  desktop: { viewport: { width: 1440, height: 900 } },
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
};
const ws = '/w/one-stop';

/** No serious accessibility problem, and nothing that scrolls sideways. */
async function sound(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(
    violations
      .filter((v) => v.impact === 'serious' || v.impact === 'critical')
      .map((v) => `${v.id}: ${v.nodes[0]?.html}`),
  ).toEqual([]);
  const wider = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(wider).toBeLessThanOrEqual(0);
  // Amounts must not hide behind a sideways scroll inside a table either.
  const cut = await page.evaluate(() =>
    [...document.querySelectorAll('table')]
      .filter((t) => t.parentElement && t.scrollWidth > t.parentElement.clientWidth)
      .map((t) => t.innerText.slice(0, 80)),
  );
  expect(cut).toEqual([]);
}

const main = (page: Page) => page.getByRole('main');
const part = (page: Page, n: number) => page.getByRole('group', { name: `Part ${n}`, exact: true });

for (const [size, device] of Object.entries(SIZES)) {
  test.describe(size, () => {
    test.use(device);

    test('from a quote to the first invoice, typing nothing twice', async ({ page, context }) => {
      // The quote, with a schedule that isn't the default one.
      await page.goto(`${ws}/sales/quotes/new`);
      // Not the first lead, so a form that forgets its choice is caught.
      const lead = size === 'phone' ? 'lead:orbit' : 'lead:tara';
      const forWho = page.getByLabel(/^For/);
      await forWho.selectOption(lead);
      await page.getByRole('textbox', { name: 'Item' }).fill(`Website ${size}`);
      await page.getByRole('textbox', { name: 'Rate' }).fill('33,333.33');
      await part(page, 1).getByLabel('Percent').fill('30');
      await expect(page.getByText('Total 80%. Add 20% to make 100%.')).toBeVisible();

      // Saving a schedule that doesn't add up says what to fix and keeps every choice.
      await page.getByRole('button', { name: 'Save quote' }).click();
      await expect(page.getByText('They need to make 100%.')).toBeVisible();
      await expect(forWho).toHaveValue(lead);
      await expect(part(page, 1).getByLabel('Percent')).toHaveValue('30');

      await page.getByRole('button', { name: 'Add part' }).click();
      await expect(part(page, 3).getByLabel('Name')).toBeFocused();
      await part(page, 3).getByLabel('Name').fill('Handover');
      await expect(part(page, 3).getByLabel('Percent')).toHaveValue('20');
      await part(page, 3).getByLabel('Phase').selectOption('Launch');
      await expect(page.getByText('Total 100%')).toBeVisible();
      await sound(page);
      await page.getByRole('button', { name: 'Save and make proposal' }).click();
      await page.waitForURL(/\/sales\/proposals\//);
      await expect(main(page).getByText('Handover').first()).toBeVisible();
      await sound(page);
      const proposalUrl = page.url();

      // Sent, then signed by the client on the public link.
      await page.getByRole('button', { name: 'Send proposal' }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByLabel('To', { exact: true }).fill('client@example.com');
      await dialog.getByRole('button', { name: /^Send/ }).click();
      const link = await dialog.getByLabel('Link for the client').inputValue();
      const client = await context.newPage();
      await client.goto(new URL(link).pathname);
      await expect(client.getByRole('table', { name: 'Payment schedule' })).toBeVisible();
      await sound(client);
      await client.getByLabel('Your full name').fill('Asha Example');
      await client.getByRole('button', { name: 'Email me a code to sign' }).click();
      const shown = await client.getByText(/your code is \d{6}/).innerText();
      const code = /\d{6}/.exec(shown)![0];
      await client.getByLabel('Code from your email').fill(code);
      await client.getByRole('button', { name: 'Accept proposal' }).click();
      await expect(client.getByText(/accepted this proposal|signed/i).first()).toBeVisible();
      await client.close();

      // The project starts with everything filled in.
      await page.goto(proposalUrl);
      await sound(page);
      await page.getByRole('link', { name: 'Start the project' }).click();
      await page.waitForURL(/\/projects\/new\?proposal=/);
      await expect(page.getByLabel(/^Project name/)).not.toHaveValue('');
      await expect(page.getByLabel(/^Budget/)).toHaveValue(/33,?333\.33/);
      await sound(page);
      await page.getByRole('button', { name: 'Create project' }).click();
      await page.waitForURL(/\/projects\/(?!new)[\w-]+$/);
      await sound(page);
      const billing = page.locator('#billing');
      await expect(billing).toContainText('of ₹39,333.33 invoiced');

      // The advance: only the dates are left to check.
      await billing.getByRole('link', { name: /Create invoice/ }).click();
      await page.waitForURL(/\/invoices\/new\?part=/);
      await expect(page.getByLabel('Client', { exact: true })).not.toBeEditable();
      await sound(page);
      await page.getByRole('button', { name: /^Issue/ }).click();
      await page.waitForURL(/\/invoices\/(?!new)[\w-]+$/);
      await expect(main(page)).toContainText('Advance, 30%');
      await sound(page);

      // The proposal now leads to the project, and can't start a second one.
      await page.goto(proposalUrl);
      await expect(page.getByRole('link', { name: 'Open project' })).toBeVisible();
      await page.goto(`${ws}/projects/new?proposal=${proposalUrl.split('/').pop()}`);
      await expect(page.getByText(/already has a project/)).toBeVisible();
    });

    test('a cancelled invoice frees its part', async ({ page }) => {
      await page.goto(`${ws}/projects/clinic-web`);
      const billing = page.locator('#billing');
      await billing.getByRole('link', { name: 'Create invoice for Designs approved' }).click();
      await page.getByRole('button', { name: /^Issue/ }).click();
      await page.waitForURL(/\/invoices\/(?!new)[\w-]+$/);
      await page.getByRole('button', { name: 'Cancel invoice' }).click();
      await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel invoice' }).click();
      await expect(page.getByText('This invoice was cancelled')).toBeVisible();
      await page.goto(`${ws}/projects/clinic-web`);
      await expect(
        billing.getByRole('link', { name: 'Create invoice for Designs approved' }),
      ).toBeVisible();
    });
  });
}

test('the client’s approval readies the last part, and the invoices come to the quote', async ({
  page,
}) => {
  const project = `${ws}/projects/clinic-web`;
  const billing = page.locator('#billing');
  const bill = async (name: string) => {
    await billing.getByRole('link', { name: `Create invoice for ${name}` }).click();
    await page.getByRole('button', { name: /^Issue/ }).click();
    await page.waitForURL(/\/invoices\/(?!new)[\w-]+$/);
    await page.goto(project);
  };
  await page.goto(project);
  await bill('Designs approved');
  await expect(billing.getByRole('link', { name: /Create invoice/ })).toHaveCount(0);

  await page.getByRole('button', { name: 'Request approval' }).click();
  await expect(page.getByRole('button', { name: 'Request approval' })).toBeHidden();
  await page.goto('/p/one-stop/as/mitra');
  await page.goto('/p/one-stop/projects/clinic-web');
  await page.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(page.getByText(/Approved/).first()).toBeVisible();

  await page.goto(project);
  await bill('Before launch');
  await expect(billing).toContainText('₹70,800.00 of ₹70,800.00 invoiced');
});
