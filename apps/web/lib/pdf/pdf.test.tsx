import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cancelInvoice, getInvoice, settings } from '../data';
import { resetExampleStore } from '../data/example-store';
import { portalInvoice } from '../data/portal';
import { acceptProposal, getProposal, getQuote, proposalHash, startSigning } from '../data/sales';
import { extractPdfText } from './extract-text';
import { InvoicePdf } from './invoice';
import { ProposalPdf } from './proposal';
import { QuotePdf } from './quote';
import { pdfBrand, pdfFileName, pdfResponse } from './render';

// These run the example store's flows; outside example mode they would go to the database.
beforeAll(() => {
  vi.stubEnv('EXAMPLE_MODE', 'true');
});
afterAll(() => {
  vi.unstubAllEnvs();
});

beforeEach(() => {
  resetExampleStore();
});

async function render(el: React.ReactElement) {
  const res = await pdfResponse(el, 'test');
  const bytes = Buffer.from(await res.arrayBuffer());
  const text = bytes.toString('latin1');
  return {
    res,
    bytes,
    head: text.slice(0, 5),
    // pdfkit writes page objects uncompressed.
    pages: text.match(/\/Type \/Page\b/g)?.length ?? 0,
  };
}

describe('PDFs', () => {
  it('names files safely', () => {
    expect(pdfFileName('OSS/26-27/017')).toBe('OSS-26-27-017.pdf');
    expect(pdfFileName('quote-Q/26-27/003')).toBe('quote-Q-26-27-003.pdf');
    expect(pdfFileName('"; rm -rf /')).toBe('rm--rf.pdf');
    expect(pdfFileName('///')).toBe('document.pdf');
  });

  it('renders an invoice as a private download', async () => {
    const found = (await getInvoice('inv-14'))!;
    const { res, head, pages } = await render(
      <InvoicePdf {...found} brand={pdfBrand(found.settings)} />,
    );
    expect(head).toBe('%PDF-');
    expect(pages).toBe(1);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('cache-control')).toBe('private, no-store');
  });

  it('says when an invoice was cancelled, and stops asking for payment', async () => {
    const id = 'inv-15';
    const words = async () => {
      const found = (await getInvoice(id))!;
      const props = { ...found, brand: pdfBrand(found.settings) };
      expect((await render(<InvoicePdf {...props} />)).pages).toBe(1);
      return JSON.stringify(InvoicePdf(props), (_, v: unknown) =>
        typeof v === 'bigint' ? String(v) : v,
      );
    };
    const before = await words();
    expect(before).toContain('Pay by bank transfer');
    expect(before).not.toContain('Cancelled');
    await cancelInvoice(id);
    const after = await words();
    expect(after).toContain('"Cancelled"');
    expect(after).toContain('This invoice was cancelled.');
    expect(after).not.toContain('Pay by bank transfer');
  });

  it('renders a draft invoice and a quote', async () => {
    const draft = (await getInvoice('inv-draft'))!;
    expect((await render(<InvoicePdf {...draft} brand={pdfBrand(draft.settings)} />)).head).toBe(
      '%PDF-',
    );
    const q = (await getQuote('q-northwind'))!;
    const s = await settings();
    // With its payment schedule, and without one as on older quotes.
    for (const schedule of [q.quote.schedule, null])
      expect(
        (
          await render(
            <QuotePdf
              quote={{ ...q.quote, schedule }}
              totals={q.totals}
              settings={s}
              brand={pdfBrand(s)}
            />,
          )
        ).pages,
      ).toBe(1);
  });

  it('keeps every letter when its text is copied, in both fonts and every weight', async () => {
    const words = 'Office staff workflow, affluent efficient offline first -> fjord';
    const f = (await getInvoice('inv-14'))!;
    const line = { ...f.totals.lines[0]!, description: words, sac: words };
    const invoice = await render(
      <InvoicePdf
        {...f}
        totals={{ ...f.totals, lines: [line] }}
        brand={{ ...pdfBrand(f.settings), name: words }}
      />,
    );
    // Long text wraps, so compare without the breaks between lines.
    const flat = (s: string) => s.replace(/\s+/g, '');
    const copied = flat(extractPdfText(invoice.bytes));
    // The agency's name, the line, and its SAC in Geist Mono.
    expect(copied.split(flat(words)).length - 1).toBeGreaterThanOrEqual(3);
    expect(copied).toContain('TAXINVOICE');

    const q = (await getQuote('q-northwind'))!;
    const s = await settings();
    const quote = { ...q.quote, lines: [{ ...q.quote.lines[0]!, description: words }] };
    const totals = { ...q.totals, lines: [{ ...q.totals.lines[0]!, description: words }] };
    const doc = <QuotePdf quote={quote} totals={totals} settings={s} brand={pdfBrand(s)} />;
    expect(flat(extractPdfText((await render(doc)).bytes))).toContain(flat(words));

    const p = (await getProposal('p-northwind'))!;
    const proposal = (
      <ProposalPdf
        proposal={{ ...p.proposal, title: words }}
        quote={p.quote}
        totals={p.totals}
        status={p.status}
        settings={p.settings}
        brand={pdfBrand(p.settings)}
        currentHash={proposalHash(p.proposal, p.quote)}
      />
    );
    expect(flat(extractPdfText((await render(proposal)).bytes))).toContain(flat(words));
  });

  it('adds the signing record page once a proposal is signed', async () => {
    const token = 'example-northwind-7Hq2xP9';
    const before = (await getProposal('p-northwind'))!;
    const doc = (f: typeof before) => (
      <ProposalPdf
        proposal={f.proposal}
        quote={f.quote}
        totals={f.totals}
        status={f.status}
        settings={f.settings}
        brand={pdfBrand(f.settings)}
        currentHash={proposalHash(f.proposal, f.quote)}
      />
    );
    const unsigned = (await render(doc(before))).pages;

    const started = await startSigning(token);
    await acceptProposal(token, {
      name: 'Sarah Lee',
      code: started.code!,
      ip: '203.0.113.7',
      userAgent: 'Test browser',
    });
    const after = (await getProposal('p-northwind'))!;
    expect(after.proposal.signature).toMatchObject({
      method: 'email_code',
      userAgent: 'Test browser',
      documentHash: proposalHash(after.proposal, after.quote),
    });
    expect((await render(doc(after))).pages).toBe(unsigned + 1);
  });

  it('gives the portal only issued invoices, with the client for the PDF', async () => {
    expect(await portalInvoice('mitra', 'inv-draft')).toBeNull();
    const own = await portalInvoice('acme', 'inv-14');
    expect(own?.client.id).toBe('acme');
    expect(await portalInvoice('northwind', 'inv-14')).toBeNull();
  });
});

describe('proposalHash', () => {
  it('changes when the price, the text or the payment schedule changes', async () => {
    const f = (await getProposal('p-northwind'))!;
    const hash = proposalHash(f.proposal, f.quote);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(proposalHash(f.proposal, f.quote)).toBe(hash);
    const cheaper = { ...f.quote, discountMinor: f.quote.discountMinor + 100n };
    expect(proposalHash(f.proposal, cheaper)).not.toBe(hash);
    expect(proposalHash({ ...f.proposal, title: 'Other' }, f.quote)).not.toBe(hash);
    expect(proposalHash(f.proposal, { ...f.quote, schedule: null })).not.toBe(hash);
  });
});
