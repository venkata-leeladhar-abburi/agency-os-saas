import type { Question, QuestionnaireAsk, QuestionnaireContent } from './questionnaires';

/**
 * The built-in questionnaires (M21), one for each kind of work. A workspace can change each one;
 * its own copy is kept under the same key. Proposed wording for the founder to review.
 */
export const QUESTIONNAIRE_KEYS = ['website', 'branding', 'app', 'marketing'] as const;
export type QuestionnaireKey = (typeof QUESTIONNAIRE_KEYS)[number];

export type BuiltInQuestionnaire = {
  key: QuestionnaireKey;
  name: string;
  /** One line that says when to use it. */
  about: string;
  content: QuestionnaireContent;
};

type Extra = Partial<Pick<Question, 'help' | 'options'>>;
const must = (id: string, kind: Question['kind'], label: string, extra: Extra = {}): Question => ({
  id,
  kind,
  label,
  required: true,
  ...extra,
});
const may = (id: string, kind: Question['kind'], label: string, extra: Extra = {}): Question => ({
  id,
  kind,
  label,
  required: false,
  ...extra,
});
const upload = (id: string, title: string, detail?: string): QuestionnaireAsk => ({
  id,
  kind: 'upload',
  title,
  ...(detail ? { detail } : {}),
});
const todo = (id: string, title: string, detail?: string): QuestionnaireAsk => ({
  ...upload(id, title, detail),
  kind: 'do',
});

export const BUILT_IN_QUESTIONNAIRES: readonly BuiltInQuestionnaire[] = [
  {
    key: 'website',
    name: 'Website questionnaire',
    about: 'For a new website, a redesign, a landing page or an online store.',
    content: {
      v: 1,
      questions: [
        must('business', 'long', 'What does your business do, and who do you sell to?', {
          help: 'Two or three sentences, as you would tell a new customer.',
        }),
        must('goal', 'choice', 'What should the website do for you first?', {
          options: [
            'Bring enquiries or calls',
            'Sell online',
            'Take bookings',
            'Show our work',
            'Give information to customers we already have',
          ],
        }),
        must('visitor-action', 'short', 'What is the one thing you want a visitor to do?', {
          help: 'For example: call us, fill in the form, or buy.',
        }),
        may('current-site', 'link', 'What is your website address today?', {
          help: 'Leave this empty if you don’t have one.',
        }),
        may('current-problems', 'long', 'What works on it, and what doesn’t?'),
        must('pages', 'long', 'Which pages do you need?', {
          help: 'For example: Home, About, Services, Prices, Contact.',
        }),
        must('content', 'choice', 'Who writes the text for the pages?', {
          options: ['We have it ready', 'We will write it', 'We need you to write it'],
        }),
        may('features', 'choices', 'What does the website need to do?', {
          options: [
            'Enquiry form',
            'WhatsApp button',
            'Online payments',
            'Bookings',
            'Blog or news',
            'More than one language',
            'Customer login',
          ],
        }),
        may('liked-sites', 'long', 'Which websites do you like, and what do you like about them?', {
          help: 'Two or three links are enough.',
        }),
        may('competitors', 'long', 'Who are your main competitors?'),
        must('approver', 'short', 'Who gives the final yes on the design?', {
          help: 'One person’s name and role.',
        }),
        may('deadline', 'date', 'Is there a date it has to be live by?'),
      ],
      asks: [
        upload(
          'logo',
          'Send your logo',
          'The original file if you have it: AI, SVG, PDF or a large PNG.',
        ),
        upload('photos', 'Send photos of your work, team or place'),
        todo(
          'domain',
          'Find out where your domain and hosting are',
          'Tell us the company you bought them from. Don’t send any passwords.',
        ),
      ],
    },
  },
  {
    key: 'branding',
    name: 'Branding questionnaire',
    about: 'For a new brand, a new logo or a refresh.',
    content: {
      v: 1,
      questions: [
        must('name', 'short', 'What exact name should the brand use?', {
          help: 'Spelling and capital letters as they should appear.',
        }),
        must('business', 'long', 'What do you do, and why do customers choose you?'),
        must('customers', 'long', 'Who are your best customers?', {
          help: 'Who they are, where they are and what matters to them.',
        }),
        must('reason', 'choice', 'Why are you doing this now?', {
          options: [
            'It is a new business',
            'The brand looks old',
            'We have changed what we do',
            'We want to reach different customers',
          ],
        }),
        must('feel', 'choices', 'How should people feel about your brand?', {
          help: 'Pick up to three.',
          options: [
            'Friendly',
            'Serious',
            'Premium',
            'Simple',
            'Bold',
            'Traditional',
            'Modern',
            'Caring',
          ],
        }),
        may('keep', 'long', 'Is there anything we must keep?', {
          help: 'For example a colour, a symbol or a line people know you by.',
        }),
        may('avoid', 'long', 'Is there anything we should avoid?', {
          help: 'Colours, symbols or words that are wrong for you or your customers.',
        }),
        may('liked-brands', 'long', 'Which brands do you like, and why?', {
          help: 'They don’t have to be in your line of work.',
        }),
        may('competitors', 'long', 'Who do your customers compare you with?'),
        must('uses', 'choices', 'Where will you use the brand first?', {
          options: [
            'Website',
            'Social media',
            'Packaging',
            'Shop or office signs',
            'Visiting cards and letterheads',
            'Uniforms',
            'Vehicles',
          ],
        }),
        may('languages', 'short', 'Which languages and scripts does the name need to work in?'),
        must('approver', 'short', 'Who gives the final yes on the design?', {
          help: 'One person’s name and role.',
        }),
      ],
      asks: [
        upload('current', 'Send your current logo and anything you print or post today'),
        upload('examples', 'Send pictures of designs you like'),
      ],
    },
  },
  {
    key: 'app',
    name: 'App questionnaire',
    about: 'For a mobile app, a web app or a tool for your team.',
    content: {
      v: 1,
      questions: [
        must('problem', 'long', 'What problem should the app solve, and for whom?'),
        must('today', 'long', 'How do people do this today?', {
          help: 'For example on paper, in a spreadsheet, on WhatsApp or in another app.',
        }),
        must('users', 'long', 'Who will use it, and about how many people?', {
          help: 'List each kind of user, such as customers, staff and managers.',
        }),
        must('first-version', 'long', 'What must the first version do?', {
          help: 'Three to five things. The rest can come later.',
        }),
        must('platforms', 'choices', 'Where should it work?', {
          options: ['Android phones', 'iPhones', 'Web browser', 'Tablets'],
        }),
        may('sign-in', 'choices', 'How should people sign in?', {
          options: ['Phone number', 'Email', 'Google', 'No sign-in needed', 'Not sure'],
        }),
        may('payments', 'yes_no', 'Will people pay inside the app?'),
        may('connects', 'long', 'Which tools does it need to work with?', {
          help: 'For example your accounts software, a payment service or a website.',
        }),
        may(
          'similar',
          'long',
          'Which apps do something similar, and what would you do differently?',
        ),
        must('success', 'long', 'How will you know it is working six months after launch?'),
        must('approver', 'short', 'Who decides what goes in and what stays out?', {
          help: 'One person’s name and role.',
        }),
        may('deadline', 'date', 'Is there a date the first version has to be ready by?'),
      ],
      asks: [
        upload('notes', 'Send any notes, sketches or screens you already have'),
        todo(
          'stores',
          'Check whether your company has app store accounts',
          'Google Play and Apple accounts should be in your company’s name.',
        ),
      ],
    },
  },
  {
    key: 'marketing',
    name: 'Marketing questionnaire',
    about: 'For SEO, ads or social media.',
    content: {
      v: 1,
      questions: [
        must('offer', 'long', 'What do you want to sell more of?', {
          help: 'The product or service, and its usual price.',
        }),
        must('goal', 'choice', 'What matters most in the next three months?', {
          options: [
            'More enquiries',
            'More online sales',
            'More visits to our shop or office',
            'More people knowing our name',
          ],
        }),
        must('customers', 'long', 'Who buys it?', {
          help: 'Their age, work, city and what they worry about before buying.',
        }),
        must('areas', 'short', 'Which cities, states or countries do you serve?'),
        must('worth', 'short', 'What is a new customer worth to you?', {
          help: 'A rough amount for the first year is fine.',
        }),
        must('budget', 'short', 'What can you spend on ads each month?', {
          help: 'Write 0 if you don’t plan to run ads.',
        }),
        may('tried', 'long', 'What have you tried before, and how did it go?'),
        may('channels', 'choices', 'Which of these do you use now?', {
          options: [
            'Google Business Profile',
            'Google Ads',
            'Instagram',
            'Facebook',
            'LinkedIn',
            'YouTube',
            'WhatsApp',
            'Email newsletter',
          ],
        }),
        may('website', 'link', 'What is your website address?'),
        must('follow-up', 'short', 'Who answers new enquiries, and how quickly?'),
        may('limits', 'long', 'Is there anything we can’t say or promise?', {
          help: 'For example rules for your industry, or offers that have ended.',
        }),
        may('season', 'long', 'When are your busy and quiet months?'),
      ],
      asks: [
        upload('material', 'Send photos, videos and offers we can use'),
        todo(
          'access',
          'Invite us to your ad and analytics accounts',
          'Add us as a user from each account’s settings. Don’t send any passwords.',
        ),
      ],
    },
  },
];

export const builtInQuestionnaire = (key: string): BuiltInQuestionnaire | null =>
  BUILT_IN_QUESTIONNAIRES.find((t) => t.key === key) ?? null;

/**
 * The questionnaire that fits a service the agency offers, by the words in its name ("Brand
 * identity", "Web app or SaaS", "Online store"), or null when none clearly does.
 */
export function questionnaireForService(service: string): QuestionnaireKey | null {
  const s = service.toLowerCase();
  if (/\b(brand|branding|logo|identity)\b/.test(s)) return 'branding';
  if (/\b(seo|ads?|marketing|social|campaigns?|advertising)\b/.test(s)) return 'marketing';
  if (/\b(apps?|saas|erp|software|internal tool|dashboard|portal)\b/.test(s)) return 'app';
  if (/\b(web ?sites?|landing page|online store|shop|e-?commerce|web)\b/.test(s)) return 'website';
  return null;
}
