import { zonedTime } from '../leads';
import {
  automation,
  type AutomationKey,
  type AutomationMode,
  type FactsOf,
  type PreparedStep,
} from './catalogue';

export type AutomationPlan =
  { act: 'nothing'; reason: string } | { act: 'do' | 'ask'; step: PreparedStep; did: string };

/**
 * What one automation does about an event: nothing (and why), the step itself, or a step that
 * waits for a person. Pure: the setting and the facts are read when the event is run, not when it
 * happened, so switching off or doing it by hand in between stops it.
 */
export function plan<K extends AutomationKey>(
  key: K,
  mode: AutomationMode,
  facts: FactsOf<K>,
): AutomationPlan {
  if (mode === 'off') return { act: 'nothing', reason: 'This automation is off.' };
  const a = automation(key);
  const reason = a.settled(facts);
  if (reason) return { act: 'nothing', reason };
  const step = a.prepare(facts);
  return { act: step.needsPerson ? 'ask' : mode, step, did: a.did(facts) };
}

/** Approvals in a row, unedited, before offering to do it without asking. */
export const APPROVALS_BEFORE_OFFER = 5;

/** Someone's decisions about one automation's steps, newest first. */
export type Decision = { approved: boolean; edited: boolean };

/** Whether to offer switching from Ask me first to Do it. Nothing ever switches by itself. */
export function offersDoIt(mode: AutomationMode, decisions: readonly Decision[]): boolean {
  const last = decisions.slice(0, APPROVALS_BEFORE_OFFER);
  return (
    mode === 'ask' &&
    last.length === APPROVALS_BEFORE_OFFER &&
    last.every((d) => d.approved && !d.edited)
  );
}

// ---- Kind to clients ----

/** Automatic messages reach clients from 09:00 until 19:00 where they are. */
export const CONTACT_HOURS = { from: 9, to: 19 } as const;

function localParts(at: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
  }).formatToParts(at);
  const get = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour') };
}

/**
 * When an automatic message may go to a contact: now, within their hours and if they had none
 * today; otherwise 09:00 on the first day that fits.
 */
export function contactTime(now: Date, timeZone: string, lastSentAt: Date | null = null): Date {
  const today = localParts(now, timeZone);
  const nine = (addDays: number) =>
    zonedTime({ ...today, day: today.day + addDays, hour: CONTACT_HOURS.from }, timeZone);
  const last = lastSentAt && localParts(lastSentAt, timeZone);
  const hadOne =
    last && last.year === today.year && last.month === today.month && last.day === today.day;
  if (hadOne || today.hour >= CONTACT_HOURS.to) return nine(1);
  return today.hour < CONTACT_HOURS.from ? nine(0) : now;
}

// ---- What comes next, on a record ----

/**
 * One line for a record: "When Acme signs, the project is created. A ₹50,000 invoice will be
 * ready for you." Null when nothing follows.
 */
export function nextLine(when: string, does: string[], prepares: string[]): string | null {
  const join = (list: string[]) =>
    list.length < 2 ? (list[0] ?? '') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`;
  if (does.length && prepares.length)
    return `${when}, ${join(does)}. Then ${join(prepares)} will be ready for you.`;
  if (does.length) return `${when}, ${join(does)}.`;
  if (prepares.length) return `${when}, ${join(prepares)} will be ready for you.`;
  return null;
}
