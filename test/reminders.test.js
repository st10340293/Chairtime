import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reminderTimes } from '../src/reminders.js';

const now = new Date('2026-12-07T08:00:00Z');
const hoursAhead = (h) => new Date(now.getTime() + h * 3_600_000).toISOString();

test('booking far ahead gets both reminders', () => {
  const r = reminderTimes(hoursAhead(72), now);
  assert.deepEqual(r.map((x) => x.type), ['24h', '2h']);
  assert.equal(r[0].sendAt, hoursAhead(48));
  assert.equal(r[1].sendAt, hoursAhead(70));
});

test('booking inside 24h gets only the 2h reminder', () => {
  const r = reminderTimes(hoursAhead(10), now);
  assert.deepEqual(r.map((x) => x.type), ['2h']);
});

test('booking inside 2h gets none', () => {
  assert.deepEqual(reminderTimes(hoursAhead(1), now), []);
});
