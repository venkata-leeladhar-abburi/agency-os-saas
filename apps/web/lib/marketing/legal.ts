// The legal pages. Their words come from the founder's lawyer (open question 11) and from
// nobody else. To publish one: put the approved text in `sections` with its date, and the page
// shows it, enters the sitemap and opens to search engines.

export type LegalSection = { heading: string; paragraphs: string[] };

export type LegalPage = {
  href: string;
  title: string;
  /** What the page will cover, in plain words. Not legal text. */
  about: string;
  /** The day the text takes effect, "2027-02-01". Null while it is being prepared. */
  from: string | null;
  sections: LegalSection[];
};

export const LEGAL_PAGES: LegalPage[] = [
  {
    href: '/terms',
    title: 'Terms',
    about: 'the agreement between you and One Stop Solutions when you use Agency OS',
    from: null,
    sections: [],
  },
  {
    href: '/privacy',
    title: 'Privacy',
    about: 'what data Agency OS keeps, why, where it is, and what you can ask for',
    from: null,
    sections: [],
  },
  {
    href: '/refunds',
    title: 'Refunds',
    about: 'when a payment for an Agency OS plan can be refunded, and how to ask',
    from: null,
    sections: [],
  },
];

export const legalPage = (href: string) => LEGAL_PAGES.find((p) => p.href === href)!;

/** Ready for the public: there is text, and the day it starts from. */
export const published = (page: LegalPage) => page.from !== null && page.sections.length > 0;
