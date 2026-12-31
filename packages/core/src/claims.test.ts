import { describe, expect, it } from 'vitest';
import { claimPausesUntil, remindersPausedUntil } from './claims';

describe('claims pause reminders for 3 days', () => {
  it('starts again on the third day after', () => {
    expect(claimPausesUntil('2026-12-30')).toBe('2027-01-02');
    const claim = { status: 'open' as const, madeOn: '2026-12-30' };
    expect(remindersPausedUntil(claim, '2026-12-30')).toBe('2027-01-02');
    expect(remindersPausedUntil(claim, '2027-01-01')).toBe('2027-01-02');
    expect(remindersPausedUntil(claim, '2027-01-02')).toBeNull();
  });
  it('holds nothing once decided', () => {
    expect(
      remindersPausedUntil({ status: 'dismissed', madeOn: '2026-12-30' }, '2026-12-30'),
    ).toBeNull();
    expect(
      remindersPausedUntil({ status: 'confirmed', madeOn: '2026-12-30' }, '2026-12-30'),
    ).toBeNull();
    expect(remindersPausedUntil(null, '2026-12-30')).toBeNull();
  });
});
