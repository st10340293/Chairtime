// Slot availability. Pure functions, no I/O.
// South Africa has no daylight saving, so a fixed UTC+2 offset is correct.
// If the app ever supports other zones, replace SA_OFFSET_MIN with a tz library.

export const SA_OFFSET_MIN = 120;
const MIN = 60_000;
const DAY = 86_400_000;

const ms = (v) => new Date(v).getTime();

/** Local date 'YYYY-MM-DD' + local time 'HH:MM' to a UTC Date. */
export function toUtc(dateStr, hhmm) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [h, mi] = hhmm.split(':').map(Number);
  return new Date(Date.UTC(y, m - 1, d, h, mi) - SA_OFFSET_MIN * MIN);
}

/** UTC Date to local 'HH:MM'. */
export function toLocalLabel(date) {
  return new Date(ms(date) + SA_OFFSET_MIN * MIN).toISOString().slice(11, 16);
}

/** Weekday of a local date, 0 = Sunday. */
export function weekdayOf(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** Half-open interval overlap: [aStart, aEnd) vs [bStart, bEnd). */
export function overlaps(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd;
}

/**
 * Free slots for one local date.
 *
 * service:      { durationMin, bufferMin? }
 * workingHours: [{ weekday, start: 'HH:MM', end: 'HH:MM' }]  several rows a day = breaks
 * timeOff:      [{ startsAt, endsAt }]
 * bookings:     [{ startsAt, endsAt, status? }]  endsAt is the BLOCKING end
 *               (start + duration + buffer), same as bookings.ends_at in the DB.
 *               Only status 'confirmed' (or missing) blocks.
 *
 * Returns [{ startsAt, endsAt, label }] sorted by start, ISO strings in UTC.
 */
export function generateSlots({
  date,
  service,
  workingHours,
  timeOff = [],
  bookings = [],
  now = new Date(),
  leadTimeMin = 120,
  horizonDays = 30,
  gridMin = 15,
}) {
  if (!(service.durationMin > 0)) throw new RangeError('durationMin must be positive');
  if (!(gridMin > 0)) throw new RangeError('gridMin must be positive');

  const blockMs = (service.durationMin + (service.bufferMin ?? 0)) * MIN;
  const earliest = ms(now) + leadTimeMin * MIN;
  const latest = ms(now) + horizonDays * DAY;
  const weekday = weekdayOf(date);

  const busy = [
    ...timeOff.map((t) => [ms(t.startsAt), ms(t.endsAt)]),
    ...bookings
      .filter((b) => (b.status ?? 'confirmed') === 'confirmed')
      .map((b) => [ms(b.startsAt), ms(b.endsAt)]),
  ];

  const found = new Map();
  for (const w of workingHours.filter((h) => h.weekday === weekday)) {
    const winStart = toUtc(date, w.start).getTime();
    const winEnd = toUtc(date, w.end).getTime();
    for (let s = winStart; s + blockMs <= winEnd; s += gridMin * MIN) {
      const e = s + blockMs;
      if (s < earliest || s > latest) continue;
      if (busy.some(([bs, be]) => overlaps(s, e, bs, be))) continue;
      found.set(s, {
        startsAt: new Date(s).toISOString(),
        endsAt: new Date(e).toISOString(),
        label: toLocalLabel(new Date(s)),
      });
    }
  }
  return [...found.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v);
}
