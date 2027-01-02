import { afterEach, describe, expect, it } from 'vitest';
import sitemap from '@/app/sitemap';
import { legalMetadata } from '@/components/marketing/legal';
import { LEGAL_PAGES } from './legal';
import { offeredPlans, shortRows } from './plans';

describe('legal pages', () => {
  const terms = LEGAL_PAGES[0]!;
  const before = { ...terms };
  afterEach(() => void Object.assign(terms, before));

  it('stay out of search engines and the sitemap until there is text', () => {
    expect(legalMetadata('/terms').robots).toEqual({ index: false, follow: true });
    expect(sitemap().map((p) => new URL(p.url).pathname)).toEqual(['/', '/pricing']);
  });
  it('open up once the text and its date are in', () => {
    terms.from = '2027-02-01';
    expect(legalMetadata('/terms').robots).toBeDefined();
    terms.sections = [{ heading: 'Example', paragraphs: ['Example.'] }];
    expect(legalMetadata('/terms').robots).toBeUndefined();
    expect(sitemap().map((p) => new URL(p.url).pathname)).toContain('/terms');
  });
});

describe('the plans on a phone', () => {
  it('put everything without a limit in one line', () => {
    const [free, starter] = offeredPlans();
    expect(shortRows(free!).some((r) => r.label === 'Unlimited')).toBe(false);
    expect(shortRows(starter!)).toEqual([
      { label: 'Members', value: '5' },
      { label: 'Clients with a portal', value: '10' },
      { label: 'Name on the client portal', value: 'Yours only' },
      { label: 'Unlimited', value: 'Open leads, quotes, proposals and invoices' },
    ]);
  });
});
