import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateSlots, toUtc, overlaps } from '../src/slots.js';

const DAY = '2026-12-14'; // Monday
const NOW = new Date('2026-12-07T08:00:00Z');
const at = (hhmm, date = DAY) => toUtc(date, hhmm);
const hours = [{ weekday: 1, start: '09:00', end: '12:00' }];
const labels = (slots) => slots.map((s) => s.label);

const base = { date: DAY, service: { durationMin: 30 }, workingHours: hours, now: NOW };

test('converts local time to UTC (UTC+2)', () => {
  const slots = generateSlots(base);
  assert.equal(slots[0].startsAt, '2026-12-14T07:00:00.000Z');
  assert.equal(slots[0].label, '09:00');
});

test('15-minute grid, last slot ends at closing time', () => {
  const slots = generateSlots(base);
  assert.equal(slots.length, 11);
  assert.equal(slots.at(-1).label, '11:30');
});

test('buffer counts toward fitting inside working hours', () => {
  const slots = generateSlots({ ...base, service: { durationMin: 30, bufferMin: 15 } });
  assert.equal(slots.at(-1).label, '11:15');
  assert.equal(slots.length, 10);
});

test('confirmed booking blocks overlapping slots only', () => {
  const bookings = [
    { startsAt: at('10:00').toISOString(), endsAt: at('10:30').toISOString(), status: 'confirmed' },
  ];
  const l = labels(generateSlots({ ...base, bookings }));
  for (const gone of ['09:45', '10:00', '10:15']) assert.ok(!l.includes(gone), gone);
  for (const kept of ['09:30', '10:30']) assert.ok(l.includes(kept), kept);
});

test('cancelled and no-show bookings do not block', () => {
  const mk = (status) => ({
    startsAt: at('10:00').toISOString(),
    endsAt: at('10:30').toISOString(),
    status,
  });
  for (const status of ['cancelled', 'no_show', 'completed']) {
    const l = labels(generateSlots({ ...base, bookings: [mk(status)] }));
    assert.ok(l.includes('10:00'), status);
  }
});

test("existing booking's buffer blocks the next slot", () => {
  // booking 10:00-10:30 with 15 min buffer, so blocking end is 10:45
  const bookings = [
    { startsAt: at('10:00').toISOString(), endsAt: at('10:45').toISOString() },
  ];
  const l = labels(generateSlots({ ...base, bookings }));
  assert.ok(!l.includes('10:30'));
  assert.ok(l.includes('10:45'));
});

test('break between two working windows leaves no straddling slot', () => {
  const workingHours = [
    { weekday: 1, start: '09:00', end: '12:00' },
    { weekday: 1, start: '13:00', end: '15:00' },
  ];
  const l = labels(generateSlots({ ...base, workingHours }));
  assert.ok(l.includes('11:30'));
  assert.ok(!l.includes('11:45'));
  assert.ok(!l.includes('12:30'));
  assert.ok(l.includes('13:00'));
});

test('time off blocks slots', () => {
  const timeOff = [{ startsAt: at('09:00').toISOString(), endsAt: at('11:00').toISOString() }];
  const l = labels(generateSlots({ ...base, timeOff }));
  assert.equal(l[0], '11:00');
});

test('minimum lead time hides near slots', () => {
  const now = toUtc(DAY, '07:30'); // 07:30 local, lead 2h, earliest 09:30
  const l = labels(generateSlots({ ...base, now }));
  assert.equal(l[0], '09:30');
});

test('slot exactly at lead-time boundary is allowed', () => {
  const now = toUtc(DAY, '07:00');
  const l = labels(generateSlots({ ...base, now }));
  assert.equal(l[0], '09:00');
});

test('beyond booking horizon returns nothing', () => {
  const date = '2027-02-01'; // Monday, 56 days out
  const slots = generateSlots({ ...base, date });
  assert.deepEqual(slots, []);
});

test('closed weekday returns nothing', () => {
  assert.deepEqual(generateSlots({ ...base, date: '2026-12-13' }), []); // Sunday
});

test('rejects non-positive duration', () => {
  assert.throws(() => generateSlots({ ...base, service: { durationMin: 0 } }), RangeError);
});

test('overlaps is half-open', () => {
  assert.equal(overlaps(0, 10, 10, 20), false);
  assert.equal(overlaps(0, 10, 9, 20), true);
});
