import { describe, expect, it } from 'vitest';
import { greetingAt } from './greeting';

describe('greetingAt', () => {
  // 02:30 UTC on Monday 26 Oct: 8:00 am in Kolkata, still Sunday evening in New York.
  const now = new Date('2026-10-26T02:30:00Z');
  it('uses the workspace’s time of day and date', () => {
    expect(greetingAt('Kiran Rao', 'Asia/Kolkata', now)).toEqual({
      title: 'Good morning, Kiran',
      date: 'Monday, 26 Oct',
    });
    expect(greetingAt('Sarah Lee', 'America/New_York', now)).toEqual({
      title: 'Good evening, Sarah',
      date: 'Sunday, 25 Oct',
    });
  });
  it('greets someone without a name yet', () => {
    expect(greetingAt(null, 'Asia/Kolkata', now).title).toBe('Good morning');
    expect(greetingAt('  ', 'Asia/Kolkata', now).title).toBe('Good morning');
  });
});
