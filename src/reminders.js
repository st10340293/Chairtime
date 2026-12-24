// Reminder schedule for a booking: 24h and 2h before start.
// A reminder whose send time is already past is skipped, so a booking made
// 10 hours ahead gets only the 2h reminder.

const HOUR = 3_600_000;

export const REMINDER_TYPES = [
  { type: '24h', beforeMs: 24 * HOUR },
  { type: '2h', beforeMs: 2 * HOUR },
];

export function reminderTimes(startsAt, now = new Date()) {
  const start = new Date(startsAt).getTime();
  const nowMs = new Date(now).getTime();
  return REMINDER_TYPES.map(({ type, beforeMs }) => ({
    type,
    sendAt: new Date(start - beforeMs).toISOString(),
  })).filter((r) => new Date(r.sendAt).getTime() > nowMs);
}
