import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { SIZES, sound } from './helpers';

// The critical paths of docs/04-engineering/testing.md that need no keys, in example mode
// (EXAMPLE_MODE=true). Path 4, the proposal, is in carry-forward.spec.ts. Waiting for a key or an
// account: path 1 and the signed-in half of 10 (Supabase), 8 (Razorpay), 9's attachment (Storage).
// They change the example data in the server's memory, so each run needs a fresh server.
test.skip(process.env.EXAMPLE_MODE !== 'true', 'Needs a server in example mode');
test.describe.configure({ mode: 'serial' });

const ws = '/w/one-stop';
const main = (page: Page) => page.getByRole('main');
/** Today where the workspace is, as a date field holds it. */
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

/** Opens a new tab as a client in the portal; the last argument is the client's id. */
async function asClient(page: Page, client: string) {
  await page.goto(`/p/one-stop/as/${client}`);
  await expect(page).toHaveURL(/\/p\/one-stop$/);
}

async function newLead(page: Page, name: string, followUpOn?: string) {
  await page.goto(`${ws}/leads/new`);
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByLabel(/^Company/).fill(`${name} Studio`);
  await page.getByLabel(/^Phone or email/).fill('asha@example.com');
  await page.getByLabel(/^Value/).fill('80,000');
  if (followUpOn) await page.getByLabel('Follow-up').fill(followUpOn);
  await sound(page);
  await page.getByRole('button', { name: 'Add lead' }).click();
  await page.waitForURL(/\/leads\/(?!new)[\w-]+$/);
}

async function newInvoice(page: Page, client: RegExp, item: string, rate: string, fx?: string) {
  await page.goto(`${ws}/invoices/new`);
  const select = page.getByLabel(/^Client/);
  const name = (await select.locator('option').allInnerTexts()).find((t) => client.test(t))!;
  await select.selectOption({ label: name });
  if (fx) await page.getByLabel('Exchange rate on invoice date').fill(fx);
  await page.getByRole('textbox', { name: 'Item' }).fill(item);
  await page.getByRole('textbox', { name: 'Rate', exact: true }).fill(rate);
  await sound(page);
  await page.getByRole('button', { name: 'Issue invoice' }).click();
  await page.waitForURL(/\/invoices\/(?!new)[\w-]+$/);
  const number = /OSS\/\d\d-\d\d\/(\d+)/.exec(await main(page).innerText());
  expect(number).not.toBeNull();
  return { number: number![0], sequence: Number(number![1]) };
}

for (const [size, device] of Object.entries(SIZES)) {
  test.describe(size, () => {
    test.use(device);

    test('3: a lead moves along, with a note and a follow-up that reaches Today', async ({
      page,
    }) => {
      const name = `Asha ${size}`;
      await newLead(page, name);
      await page.getByLabel('Add a note').fill('Wants a booking page');
      await page.getByRole('button', { name: 'Add note' }).click();
      await expect(main(page).getByText('Wants a booking page')).toBeVisible();
      await page.getByRole('button', { name: 'Contacted', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Contacted', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await page.getByLabel('Next follow-up').fill(today());
      await page.getByRole('button', { name: 'Save follow-up' }).click();
      await expect(page.getByText('Follow-up saved.')).toBeVisible();
      await sound(page);
      await page.goto(ws);
      await expect(main(page).getByRole('link', { name: new RegExp(name) })).toBeVisible();
      await sound(page);
    });

    test('5: a won lead becomes a client, then a project in seven phases', async ({ page }) => {
      const name = `Meera ${size}`;
      await newLead(page, name);
      await page.getByRole('button', { name: 'Mark as won' }).click();
      await page.waitForURL(/\/clients\/[\w-]+\?from=lead$/);
      await expect(page.getByText(/is now a client/)).toBeVisible();
      await sound(page);
      await page.getByRole('link', { name: 'New project' }).click();
      await page.waitForURL(/\/projects\/new\?client=/);
      await expect(page.getByRole('radio', { name: /Seven phases/ })).toBeChecked();
      await page.getByLabel(/^Project name/).fill(`${name} website`);
      await page.getByRole('button', { name: 'Create project' }).click();
      await page.waitForURL(/\/projects\/(?!new)[\w-]+$/);
      const phases = page.getByRole('list', { name: 'Project phases' });
      await expect(phases.getByRole('listitem')).toHaveCount(7);
      await sound(page);
    });

    test('7: a GST invoice and an export invoice, numbered one after the other', async ({
      page,
    }) => {
      const home = await newInvoice(page, /Mitra/, `Website ${size}`, '40,000');
      await expect(main(page)).toContainText('CGST 9%');
      await expect(main(page)).toContainText('₹47,200.00');
      await expect(main(page)).toContainText('Rupees Forty Seven Thousand Two Hundred Only');
      await sound(page);
      const abroad = await newInvoice(page, /Northwind/, `App ${size}`, '2,000', '84.20');
      await expect(main(page)).toContainText('$2,000.00');
      await expect(main(page)).toContainText(/export under LUT/i);
      await sound(page);
      expect(abroad.sequence).toBe(home.sequence + 1);
    });

    test('9: a bank transfer is recorded in two parts, and the invoice is paid', async ({
      page,
    }) => {
      await newInvoice(page, /Mitra/, `Support ${size}`, '10,000');
      const pay = async (amount: string | null, reference: string) => {
        await page.getByRole('button', { name: 'Record payment' }).click();
        const dialog = page.getByRole('dialog');
        if (amount) await dialog.getByLabel('Amount').fill(amount);
        await dialog.getByLabel('Method').selectOption('bank_transfer');
        await dialog.getByLabel(/^Reference/).fill(reference);
        await sound(page);
        await dialog.getByRole('button', { name: 'Record payment' }).click();
        await expect(dialog).toBeHidden();
      };
      await pay('5,000', 'UTR-EXAMPLE-1');
      await expect(main(page)).toContainText('₹6,800.00');
      await pay(null, 'UTR-EXAMPLE-2');
      await expect(page.getByRole('button', { name: 'Record payment' })).toHaveCount(0);
      await expect(main(page).getByText('Paid').first()).toBeVisible();
      await sound(page);
    });
  });
}

test.describe('on a phone', () => {
  test.use(SIZES.phone);

  test('6: the client is asked about the designs, and approves in the portal', async ({ page }) => {
    await page.goto(`${ws}/projects/clinic-web`);
    await page.getByRole('button', { name: 'Request approval' }).click();
    await expect(page.getByRole('button', { name: 'Request approval' })).toBeHidden();
    await asClient(page, 'mitra');
    await sound(page);
    await page.goto('/p/one-stop/projects/clinic-web');
    await sound(page);
    await page.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(page.getByText(/Approved/).first()).toBeVisible();
    await sound(page);
  });

  test('13: a daily update reaches the team', async ({ page }) => {
    await page.goto(`${ws}/team`);
    await page.getByLabel('Done').fill('Booking form, first version');
    await page.getByLabel('Next').fill('Reminder emails');
    await page.getByRole('button', { name: /my update|my day/ }).click();
    await expect(page.getByText('Update posted.')).toBeVisible();
    await sound(page);
    await page.reload();
    const posted = page.getByRole('article').filter({ hasText: 'Booking form, first version' });
    await expect(posted).toContainText('Reminder emails');
  });
});

test.describe('on a desktop', () => {
  test.use(SIZES.desktop);

  test('10, without signing in: an invite as project lead, accepted', async ({ page }) => {
    await page.goto(`${ws}/settings/members`);
    await page.getByLabel('Email', { exact: true }).fill('nila@example.com');
    await page.getByLabel('Role', { exact: true }).selectOption('project_lead');
    await page.getByRole('button', { name: 'Invite member' }).click();
    const link = await page.getByLabel('Invite link').inputValue();
    await sound(page);
    await page.goto(new URL(link).pathname);
    await expect(page.getByText(/You’ll join as Project lead/)).toBeVisible();
    await sound(page);
    await page.getByLabel('Your name').fill('Nila Example');
    await page.getByRole('button', { name: 'Accept invite' }).click();
    await page.goto(`${ws}/team`);
    const member = main(page).getByRole('listitem').filter({ hasText: 'Nila Example' });
    await expect(member).toContainText('Project lead');
  });

  test('11: from the keyboard alone, open an invoice and add a lead', async ({ page }) => {
    await page.goto(ws);
    const search = page.getByRole('combobox');
    await expect(async () => {
      await page.keyboard.press('ControlOrMeta+k');
      await expect(search).toBeFocused({ timeout: 1_000 });
    }).toPass();
    await page.keyboard.type('OSS/26-27/014');
    await expect(page.getByRole('option', { name: /014/ }).first()).toBeVisible();
    await sound(page);
    await page.keyboard.press('Enter');
    await page.waitForURL(/\/invoices\/[\w-]+$/);
    await expect(main(page)).toContainText('OSS/26-27/014');

    await page.keyboard.press('ControlOrMeta+k');
    await expect(search).toBeFocused();
    await page.keyboard.type('new lead');
    await expect(page.getByRole('option', { name: /New lead/ })).toBeVisible();
    await page.keyboard.press('Enter');
    await page.waitForURL(/\/leads\/new$/);
    const name = page.getByLabel('Name', { exact: true });
    for (let i = 0; i < 60 && !(await name.evaluate((el) => el === document.activeElement)); i++)
      await page.keyboard.press('Tab');
    await expect(name).toBeFocused();
    await page.keyboard.type('Ravi Keyboard');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await page.keyboard.type('ravi@example.com');
    await page.keyboard.press('Enter');
    await page.waitForURL(/\/leads\/(?!new)[\w-]+$/);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Ravi Keyboard');
  });

  test('12: everything in the workspace downloads as one file', async ({ page }) => {
    await page.goto(`${ws}/settings/export`);
    await sound(page);
    const download = page.waitForEvent('download');
    await page.getByRole('link', { name: 'Download everything (JSON)' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe(`agency-os-export-${today()}.json`);
    const text = await readFile(await file.path(), 'utf8');
    expect(Object.keys(JSON.parse(text) as object).length).toBeGreaterThan(5);
    // What this run added is in it too.
    for (const added of ['Ravi Keyboard', 'Nila Example', 'Booking form, first version'])
      expect(text).toContain(added);
    await page.goto(`${ws}/settings/audit`);
    await expect(main(page)).toContainText('Everything (JSON)');
  });

  // Last, because it takes the examples the other paths use.
  test('2: example data is labelled, leaves in one step and can come back', async ({ page }) => {
    await page.goto(ws);
    await expect(page.getByText('You’re looking at example data')).toBeVisible();
    await sound(page);
    await page.getByRole('button', { name: 'Remove it' }).click();
    await page.getByRole('button', { name: 'Remove example data' }).click();
    await expect(page.getByText(/^Example data removed \(\d+ records\)/)).toBeVisible();
    await page.goto(`${ws}/leads?view=table`);
    await expect(main(page)).toContainText('Ravi Keyboard');
    await expect(main(page)).not.toContainText('Kite & Co');
  });
});
