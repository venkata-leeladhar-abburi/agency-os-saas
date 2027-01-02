/** What the agency is waiting for from a client (M21): the to-do list in their portal. */
export const TODO_KINDS = ['upload', 'answer', 'approve', 'do'] as const;
export type TodoKind = (typeof TODO_KINDS)[number];

/** What the team picks from when adding one. Questionnaires make their own "answer" to-dos. */
export const TODO_KIND_LABELS: Record<TodoKind, string> = {
  upload: 'Send files',
  answer: 'Answer questions',
  approve: 'Approve something',
  do: 'Do something',
};

export const TODO_TITLE_MAX = 160;
export const TODO_DETAIL_MAX = 1000;

export type TodoState = { done: boolean; dueOn: string | null };

/** Late when its date has passed in the workspace's time zone ("today" is that date). */
export const todoLate = (t: TodoState, today: string) =>
  !t.done && t.dueOn !== null && t.dueOn < today;

/** Whole days from one calendar date to another (negative when it's in the past). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** "3 days late", "Due today", "Due tomorrow", or null when a plain date says it better. */
export function todoDueWords(t: TodoState, today: string): string | null {
  if (t.done || !t.dueOn) return null;
  const days = daysBetween(today, t.dueOn);
  if (days < 0) return days === -1 ? '1 day late' : `${-days} days late`;
  if (days === 0) return 'Due today';
  return days === 1 ? 'Due tomorrow' : null;
}

/** Still to do first, the earliest date first, then those without a date; done ones last. */
export function sortTodos<T extends TodoState & { createdAt: string }>(todos: readonly T[]): T[] {
  return [...todos].sort(
    (a, b) =>
      Number(a.done) - Number(b.done) ||
      (a.dueOn ?? '9999').localeCompare(b.dueOn ?? '9999') ||
      a.createdAt.localeCompare(b.createdAt),
  );
}

/** A questionnaire's reminder (automation 12) is due 2 days after its date, once. */
export const QUESTIONNAIRE_REMINDER_DAYS = 2;
export const questionnaireReminderDue = (
  r: { status: string; dueOn: string | null; remindedAt: string | Date | null },
  today: string,
) =>
  (r.status === 'sent' || r.status === 'in_progress') &&
  r.dueOn !== null &&
  r.remindedAt === null &&
  daysBetween(r.dueOn, today) >= QUESTIONNAIRE_REMINDER_DAYS;
