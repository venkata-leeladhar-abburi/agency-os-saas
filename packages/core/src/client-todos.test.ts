import { describe, expect, it } from 'vitest';
import { questionnaireReminderDue, sortTodos, todoDueWords, todoLate } from './client-todos';

const today = '2026-12-31';
const t = (dueOn: string | null, done = false, createdAt = '2026-12-01') => ({
  dueOn,
  done,
  createdAt,
});

describe('client to-dos', () => {
  it('is late only after its date, and never once done', () => {
    expect(todoLate(t('2026-12-30'), today)).toBe(true);
    expect(todoLate(t(today), today)).toBe(false);
    expect(todoLate(t(null), today)).toBe(false);
    expect(todoLate(t('2026-12-01', true), today)).toBe(false);
  });

  it('says how late, across a month and a year’s end', () => {
    expect(todoDueWords(t('2026-12-30'), today)).toBe('1 day late');
    expect(todoDueWords(t('2026-11-30'), today)).toBe('31 days late');
    expect(todoDueWords(t(today), today)).toBe('Due today');
    expect(todoDueWords(t('2027-01-01'), today)).toBe('Due tomorrow');
    expect(todoDueWords(t('2027-01-02'), today)).toBeNull();
    expect(todoDueWords(t(null), today)).toBeNull();
    expect(todoDueWords(t('2026-12-01', true), today)).toBeNull();
  });

  it('puts the earliest date first and done ones last', () => {
    const a = t('2027-01-05');
    const b = t('2027-01-01');
    const c = t(null);
    const d = t('2026-01-01', true);
    const e = t(null, false, '2026-11-01');
    expect(sortTodos([d, c, a, b, e])).toEqual([b, a, e, c, d]);
  });

  it('reminds about a questionnaire once, from 2 days after its date', () => {
    const r = { status: 'sent', dueOn: '2026-12-29', remindedAt: null };
    expect(questionnaireReminderDue(r, today)).toBe(true);
    expect(questionnaireReminderDue({ ...r, status: 'in_progress' }, today)).toBe(true);
    expect(questionnaireReminderDue({ ...r, dueOn: '2026-12-30' }, today)).toBe(false);
    expect(questionnaireReminderDue({ ...r, dueOn: null }, today)).toBe(false);
    expect(questionnaireReminderDue({ ...r, status: 'submitted' }, today)).toBe(false);
    expect(questionnaireReminderDue({ ...r, remindedAt: '2026-12-31' }, today)).toBe(false);
  });
});
