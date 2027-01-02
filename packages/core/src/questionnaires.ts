/**
 * Questionnaires (M21): the questions an agency asks at the start of a project, and the client's
 * answers. The questions are versioned JSON, copied onto each questionnaire when it's sent, so
 * changing a template never changes one a client already has.
 */

export const QUESTION_KINDS = [
  'short',
  'long',
  'choice',
  'choices',
  'yes_no',
  'date',
  'link',
] as const;
export type QuestionKind = (typeof QUESTION_KINDS)[number];

export const QUESTION_KIND_LABELS: Record<QuestionKind, string> = {
  short: 'Short answer',
  long: 'Long answer',
  choice: 'Pick one',
  choices: 'Pick any',
  yes_no: 'Yes or no',
  date: 'Date',
  link: 'Web link',
};

export type Question = {
  /** Stays the same when the question is edited or moved: answers are kept by it. */
  id: string;
  kind: QuestionKind;
  label: string;
  /** A line under the question that helps the client answer. */
  help?: string;
  required: boolean;
  /** For "pick one" and "pick any". */
  options?: string[];
};

/** Something else to ask the client for when the questionnaire goes out: it joins their to-dos. */
export type QuestionnaireAsk = {
  id: string;
  kind: 'upload' | 'do';
  title: string;
  detail?: string;
};

export type QuestionnaireContent = {
  /** The shape of this JSON, so later shapes can still read today's. */
  v: 1;
  questions: Question[];
  asks: QuestionnaireAsk[];
};

/** A client's answers, by question id. "Pick any" answers are lists, the rest are text. */
export type Answers = Record<string, string | string[]>;

export const QUESTIONNAIRE_LIMITS = {
  name: 80,
  questions: 50,
  asks: 20,
  label: 200,
  help: 300,
  options: 20,
  option: 100,
  /** One answer, in characters. */
  answer: 5000,
} as const;

const hasOptions = (kind: QuestionKind) => kind === 'choice' || kind === 'choices';
const isKind = (x: unknown): x is QuestionKind =>
  (QUESTION_KINDS as readonly unknown[]).includes(x);
const isObject = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);
/** One line: no breaks, no doubled spaces. */
const line = (x: unknown) => (typeof x === 'string' ? x.trim().replace(/\s+/g, ' ') : '');

/** Ids are used as keys, so they are plain: letters, digits, "-" and "_". */
export const isQuestionId = (id: unknown): id is string =>
  typeof id === 'string' && /^[a-z0-9][a-z0-9_-]{0,39}$/i.test(id);

/** Reads stored or submitted JSON into clean content; anything that isn't a question is left out. */
export function readQuestionnaire(json: unknown): QuestionnaireContent {
  const raw = isObject(json) ? json : {};
  const seen = new Set<string>();
  const fresh = (id: unknown): id is string => {
    if (!isQuestionId(id) || seen.has(id)) return false;
    seen.add(id);
    return true;
  };
  const questions = (Array.isArray(raw.questions) ? raw.questions : []).flatMap(
    (q: unknown): Question[] => {
      if (!isObject(q) || !isKind(q.kind) || !fresh(q.id)) return [];
      const help = line(q.help);
      const options = hasOptions(q.kind)
        ? [...new Set((Array.isArray(q.options) ? q.options : []).map(line).filter(Boolean))]
        : undefined;
      return [
        {
          id: q.id,
          kind: q.kind,
          label: line(q.label),
          ...(help ? { help } : {}),
          required: q.required === true,
          ...(options ? { options } : {}),
        },
      ];
    },
  );
  const asks = (Array.isArray(raw.asks) ? raw.asks : []).flatMap(
    (a: unknown): QuestionnaireAsk[] => {
      if (!isObject(a) || !fresh(a.id)) return [];
      const detail = line(a.detail);
      return [
        {
          id: a.id,
          kind: a.kind === 'do' ? 'do' : 'upload',
          title: line(a.title),
          ...(detail ? { detail } : {}),
        },
      ];
    },
  );
  return { v: 1, questions, asks };
}

export type QuestionErrors = { label?: string; help?: string; options?: string };
export type QuestionnaireProblems = {
  name?: string;
  /** About the whole list: none, or too many. */
  questions?: string;
  /** By question id. */
  each: Record<string, QuestionErrors>;
  /** By ask id. */
  asks: Record<string, string>;
};

/** What to fix before a template can be saved or sent; null when it's ready. */
export function checkQuestionnaire(
  name: string,
  content: QuestionnaireContent,
): QuestionnaireProblems | null {
  const max = QUESTIONNAIRE_LIMITS;
  const out: QuestionnaireProblems = { each: {}, asks: {} };
  if (!line(name)) out.name = 'Give the questionnaire a name.';
  else if (line(name).length > max.name) out.name = `Keep the name under ${max.name} characters.`;
  if (content.questions.length === 0) out.questions = 'Add at least one question.';
  else if (content.questions.length > max.questions)
    out.questions = `Keep it to ${max.questions} questions. Short ones get answered.`;
  for (const q of content.questions) {
    const e: QuestionErrors = {};
    if (!q.label) e.label = 'Write the question.';
    else if (q.label.length > max.label)
      e.label = `Keep the question under ${max.label} characters.`;
    if (q.help && q.help.length > max.help) e.help = `Keep the help under ${max.help} characters.`;
    if (hasOptions(q.kind)) {
      const options = q.options ?? [];
      if (options.length < 2) e.options = 'Add at least two choices, one on each line.';
      else if (options.length > max.options) e.options = `Keep it to ${max.options} choices.`;
      else if (options.some((o) => o.length > max.option))
        e.options = `Keep each choice under ${max.option} characters.`;
    }
    if (Object.keys(e).length) out.each[q.id] = e;
  }
  if (content.asks.length > max.asks)
    out.questions ??= `Ask for up to ${max.asks} other things at once.`;
  for (const a of content.asks) {
    if (!a.title) out.asks[a.id] = 'Say what you need.';
    else if (a.title.length > max.label) out.asks[a.id] = `Keep it under ${max.label} characters.`;
  }
  const clean =
    !out.name && !out.questions && !Object.keys(out.each).length && !Object.keys(out.asks).length;
  return clean ? null : out;
}

const isBlank = (a: string | string[] | undefined) =>
  a === undefined || (Array.isArray(a) ? a.length === 0 : !a.trim());

/**
 * The answers that belong to these questions, as they'd be saved while the client is typing:
 * unknown questions and choices are left out, and long text is cut at the limit.
 */
export function cleanAnswers(questions: readonly Question[], raw: unknown): Answers {
  if (!isObject(raw)) return {};
  const out: Answers = {};
  for (const q of questions) {
    if (!Object.hasOwn(raw, q.id)) continue;
    const value = raw[q.id];
    if (q.kind === 'choices') {
      const picked = Array.isArray(value) ? value : [];
      out[q.id] = (q.options ?? []).filter((o) => picked.includes(o));
      continue;
    }
    const text = typeof value === 'string' ? value.slice(0, QUESTIONNAIRE_LIMITS.answer) : '';
    if (q.kind === 'choice') out[q.id] = q.options?.includes(text) ? text : '';
    else if (q.kind === 'yes_no') out[q.id] = text === 'Yes' || text === 'No' ? text : '';
    else out[q.id] = text;
  }
  return out;
}

const REAL_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
function isRealDate(text: string) {
  const m = REAL_DATE.exec(text);
  if (!m) return false;
  const at = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === text;
}

/** A typed web address, with https:// added when it was left out; null when it isn't one. */
export function asWebLink(text: string): string | null {
  const typed = text.trim();
  if (!typed || /\s/.test(typed)) return null;
  const full = /^[a-z][a-z0-9+.-]*:/i.test(typed) ? typed : `https://${typed}`;
  try {
    const url = new URL(full);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return url.hostname.includes('.') ? full : null;
  } catch {
    return null;
  }
}

/** What's wrong with the answers, by question id, before they're sent. Empty: ready to send. */
export function answerProblems(
  questions: readonly Question[],
  answers: Answers,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const q of questions) {
    const a = Object.hasOwn(answers, q.id) ? answers[q.id] : undefined;
    if (isBlank(a)) {
      if (q.required)
        out[q.id] =
          q.kind === 'choice' || q.kind === 'yes_no'
            ? 'Pick one to continue.'
            : q.kind === 'choices'
              ? 'Pick at least one.'
              : 'Add an answer. A short one is fine.';
      continue;
    }
    if (q.kind === 'link' && !asWebLink(a as string))
      out[q.id] = 'Check the link. It should look like www.example.com.';
    if (q.kind === 'date' && !isRealDate(a as string)) out[q.id] = 'Choose a date.';
  }
  return out;
}

/** How many questions have an answer, for "4 of 9 answered". */
export function answeredCount(questions: readonly Question[], answers: Answers): number {
  return questions.filter((q) => Object.hasOwn(answers, q.id) && !isBlank(answers[q.id])).length;
}

/** An answer as one piece of text, for the team's view and the data export. */
export function answerText(answer: string | string[] | undefined): string {
  if (isBlank(answer)) return '';
  return Array.isArray(answer) ? answer.join(', ') : answer!.trim();
}

export const QUESTIONNAIRE_STATUSES = ['sent', 'in_progress', 'submitted', 'cancelled'] as const;
export type QuestionnaireStatus = (typeof QUESTIONNAIRE_STATUSES)[number];

/** What the team reads. */
export const QUESTIONNAIRE_STATUS_LABELS: Record<QuestionnaireStatus, string> = {
  sent: 'Not started',
  in_progress: 'Started',
  submitted: 'Answered',
  cancelled: 'Cancelled',
};
