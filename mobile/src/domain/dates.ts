/** A calendar date, `YYYY-MM-DD`. Dates in this form sort and compare correctly as strings. */
export type CalendarDate = string;

/** A calendar month, `YYYY-MM`. */
export type Month = string;

/** Month M is `[M-01, M+1-01)` (ADR-004). */
export type MonthRange = { start: CalendarDate; endExclusive: CalendarDate };

// Asia/Colombo is UTC+05:30 with no daylight saving (SPEC §5).
const COLOMBO_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Today in Asia/Colombo, whatever the phone's time zone. */
export function today(now: Date = new Date()): CalendarDate {
  return new Date(now.getTime() + COLOMBO_OFFSET_MS).toISOString().slice(0, 10);
}

/** Milliseconds until the next midnight in Asia/Colombo. */
export function untilTomorrow(now: Date = new Date()): number {
  return DAY_MS - ((now.getTime() + COLOMBO_OFFSET_MS) % DAY_MS);
}

export function previousDay(date: CalendarDate): CalendarDate {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - 1);
  return day.toISOString().slice(0, 10);
}

const MONTH_NAMES =
  'January February March April May June July August September October November December'.split(
    ' ',
  );

/** `25 Dec 2026`, whatever the phone's locale. */
export function formatDate(date: CalendarDate): string {
  const [year, month, day] = date.split('-').map(Number);
  return `${day} ${MONTH_NAMES[month - 1].slice(0, 3)} ${year}`;
}

export function monthOf(date: CalendarDate): Month {
  return date.slice(0, 7);
}

export function monthRange(month: Month): MonthRange {
  const [year, monthNumber] = month.split('-').map(Number);
  // Date.UTC counts months from 0, so this is the first day of the next month.
  const next = new Date(Date.UTC(year, monthNumber, 1));
  return { start: `${month}-01`, endExclusive: next.toISOString().slice(0, 10) };
}

export function nextMonth(month: Month): Month {
  return monthOf(monthRange(month).endExclusive);
}

export function previousMonth(month: Month): Month {
  return monthOf(previousDay(monthRange(month).start));
}

/** `December 2026`, whatever the phone's locale. */
export function formatMonth(month: Month): string {
  const [year, monthNumber] = month.split('-').map(Number);
  return `${MONTH_NAMES[monthNumber - 1]} ${year}`;
}
