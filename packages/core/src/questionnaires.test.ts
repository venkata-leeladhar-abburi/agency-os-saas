import { describe, expect, it } from 'vitest';
import {
  answeredCount,
  answerProblems,
  answerText,
  asWebLink,
  checkQuestionnaire,
  cleanAnswers,
  QUESTIONNAIRE_LIMITS,
  readQuestionnaire,
  type Question,
} from './questionnaires';
import {
  BUILT_IN_QUESTIONNAIRES,
  builtInQuestionnaire,
  QUESTIONNAIRE_KEYS,
  questionnaireForService,
} from './questionnaire-templates';
import { DEFAULT_SERVICES } from './leads';

const questions: Question[] = [
  { id: 'name', kind: 'short', label: 'Name', required: true },
  { id: 'about', kind: 'long', label: 'About', required: false },
  { id: 'goal', kind: 'choice', label: 'Goal', required: true, options: ['Sell', 'Show'] },
  { id: 'needs', kind: 'choices', label: 'Needs', required: true, options: ['Form', 'Blog'] },
  { id: 'pay', kind: 'yes_no', label: 'Pay', required: false },
  { id: 'by', kind: 'date', label: 'By', required: false },
  { id: 'site', kind: 'link', label: 'Site', required: false },
];
const full = { name: 'Kite', goal: 'Sell', needs: ['Form'] };

describe('built-in questionnaires', () => {
  it('has one for each kind of work, each ready to send as it is', () => {
    expect(BUILT_IN_QUESTIONNAIRES.map((t) => t.key)).toEqual([...QUESTIONNAIRE_KEYS]);
    for (const t of BUILT_IN_QUESTIONNAIRES) {
      expect(checkQuestionnaire(t.name, t.content)).toBeNull();
      // Reading it back changes nothing, so no id is repeated and nothing is dropped.
      expect(readQuestionnaire(JSON.parse(JSON.stringify(t.content)))).toEqual(t.content);
      const words = JSON.stringify(t);
      expect(words).not.toMatch(/!/);
    }
    expect(builtInQuestionnaire('branding')?.name).toBe('Branding questionnaire');
    expect(builtInQuestionnaire('plumbing')).toBeNull();
  });

  it('finds the one for a service', () => {
    const found = Object.fromEntries(DEFAULT_SERVICES.map((s) => [s, questionnaireForService(s)]));
    expect(found).toEqual({
      Website: 'website',
      'Landing page': 'website',
      'Brand identity': 'branding',
      'UI/UX design': null,
      'Mobile app': 'app',
      'Web app or SaaS': 'app',
      'Online store': 'website',
      'ERP or internal tool': 'app',
      SEO: 'marketing',
      Ads: 'marketing',
      Automation: null,
      Maintenance: null,
    });
  });
});

describe('reading and checking a questionnaire', () => {
  it('drops what isn’t a question and tidies the rest', () => {
    expect(readQuestionnaire(null)).toEqual({ v: 1, questions: [], asks: [] });
    expect(readQuestionnaire([])).toEqual({ v: 1, questions: [], asks: [] });
    const read = readQuestionnaire({
      v: 9,
      questions: [
        {
          id: 'a',
          kind: 'short',
          label: '  Your   name ',
          help: ' As on   the card ',
          required: 1,
        },
        { id: 'a', kind: 'short', label: 'Same id' },
        { id: '__proto__', kind: 'short', label: 'Bad id' },
        { id: 'b', kind: 'file', label: 'Unknown kind' },
        { id: 'c', kind: 'choice', label: 'Pick', options: ['One', 'One', ' ', 2, 'Two'] },
        { id: 'd', kind: 'choices', label: 'No list' },
        'text',
      ],
      asks: [
        { id: 'logo', title: ' Your logo ', detail: '' },
        { id: 'pay', kind: 'do', title: 'Check', detail: 'Soon' },
        { id: 'a', title: 'Id already used' },
        null,
      ],
    });
    expect(read.questions).toEqual([
      { id: 'a', kind: 'short', label: 'Your name', help: 'As on the card', required: false },
      { id: 'c', kind: 'choice', label: 'Pick', required: false, options: ['One', 'Two'] },
      { id: 'd', kind: 'choices', label: 'No list', required: false, options: [] },
    ]);
    expect(read.asks).toEqual([
      { id: 'logo', kind: 'upload', title: 'Your logo' },
      { id: 'pay', kind: 'do', title: 'Check', detail: 'Soon' },
    ]);
  });

  it('says what to fix, question by question', () => {
    const long = 'x'.repeat(301);
    const p = checkQuestionnaire(' ', {
      v: 1,
      questions: [
        { id: 'a', kind: 'short', label: '', required: true },
        { id: 'b', kind: 'choice', label: long, help: long, required: false, options: ['One'] },
        {
          id: 'c',
          kind: 'choices',
          label: 'C',
          required: false,
          options: Array.from({ length: 21 }, (_, i) => `${i}`),
        },
        { id: 'd', kind: 'choice', label: 'D', required: false, options: ['x', 'y'.repeat(101)] },
        { id: 'ok', kind: 'short', label: 'Fine', required: false },
      ],
      asks: [
        { id: 'e', kind: 'upload', title: '' },
        { id: 'f', kind: 'upload', title: long },
      ],
    })!;
    expect(p.name).toBe('Give the questionnaire a name.');
    expect(Object.keys(p.each)).toEqual(['a', 'b', 'c', 'd']);
    expect(Object.keys(p.each.b!)).toEqual(['label', 'help', 'options']);
    expect(Object.keys(p.asks)).toEqual(['e', 'f']);
    expect(checkQuestionnaire('x'.repeat(81), { v: 1, questions: [], asks: [] })).toMatchObject({
      name: 'Keep the name under 80 characters.',
      questions: 'Add at least one question.',
    });
    const q = (i: number): Question => ({
      id: `q${i}`,
      kind: 'short',
      label: 'Q',
      required: false,
    });
    const many = Array.from({ length: QUESTIONNAIRE_LIMITS.questions + 1 }, (_, i) => q(i));
    expect(checkQuestionnaire('Long', { v: 1, questions: many, asks: [] })?.questions).toMatch(
      /50 questions/,
    );
    const asks = Array.from({ length: 21 }, (_, i) => ({
      id: `k${i}`,
      kind: 'do' as const,
      title: 'T',
    }));
    expect(checkQuestionnaire('Asks', { v: 1, questions: [q(1)], asks })?.questions).toMatch(/20/);
  });
});

describe('answers', () => {
  it('keeps only answers to these questions', () => {
    expect(cleanAnswers(questions, 'nope')).toEqual({});
    expect(
      cleanAnswers(questions, {
        name: 'x'.repeat(6000),
        about: 5,
        goal: 'Steal',
        needs: ['Blog', 'Other', 'Form'],
        pay: 'Maybe',
        other: 'x',
      }),
    ).toEqual({
      name: 'x'.repeat(5000),
      about: '',
      goal: '',
      // In the questions' own order.
      needs: ['Form', 'Blog'],
      pay: '',
    });
    expect(cleanAnswers(questions, { needs: 'Form', pay: 'No' })).toEqual({ needs: [], pay: 'No' });
    expect(cleanAnswers([{ ...questions[2]!, options: undefined }], { goal: 'Sell' })).toEqual({
      goal: '',
    });
    expect(cleanAnswers([{ ...questions[3]!, options: undefined }], { needs: ['x'] })).toEqual({
      needs: [],
    });
  });

  it('asks for what’s missing and checks links and dates', () => {
    expect(Object.keys(answerProblems(questions, {}))).toEqual(['name', 'goal', 'needs']);
    expect(answerProblems(questions, full)).toEqual({});
    expect(answerProblems(questions, { ...full, name: '  ' })).toHaveProperty('name');
    expect(
      Object.keys(answerProblems(questions, { ...full, site: 'not a link', by: '2026-02-30' })),
    ).toEqual(['by', 'site']);
    expect(answerProblems(questions, { ...full, by: 'soon' })).toHaveProperty('by');
    expect(answerProblems(questions, { ...full, site: 'kite.in', by: '2028-02-29' })).toEqual({});
  });

  it('reads links the way people type them, and only web ones', () => {
    expect(asWebLink(' kite.in/work ')).toBe('https://kite.in/work');
    expect(asWebLink('http://kite.in')).toBe('http://kite.in');
    for (const bad of ['', 'kite', 'javascript:alert(1)', 'mailto:a@b.in', 'https://', 'a b.in'])
      expect(asWebLink(bad)).toBeNull();
  });

  it('counts and prints them', () => {
    expect(answeredCount(questions, { ...full, about: ' ', pay: 'Yes' })).toBe(4);
    expect(answerText(['Form', 'Blog'])).toBe('Form, Blog');
    expect(answerText(' Kite ')).toBe('Kite');
    expect(answerText(undefined)).toBe('');
    expect(answerText([])).toBe('');
  });
});
