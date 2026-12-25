import { formatDate, monthOf, monthRange, previousDay, today } from './dates';
import { fixtures } from './testFixtures';

test.each(fixtures.today)('at $instant, today in Colombo is $date', ({ instant, date }) => {
  expect(today(new Date(instant))).toBe(date);
});

test.each(fixtures.months)('$month runs from $start to before $endExclusive', (c) => {
  expect(monthRange(c.month)).toEqual({ start: c.start, endExclusive: c.endExclusive });
});

test('a date belongs to its calendar month', () => {
  expect(monthOf('2026-12-01')).toBe('2026-12');
  expect(monthOf('2026-12-31')).toBe('2026-12');
});

test.each([
  ['2026-12-25', '2026-12-24'],
  ['2026-12-01', '2026-11-30'],
  ['2027-01-01', '2026-12-31'],
  ['2028-03-01', '2028-02-29'],
])('the day before %s is %s', (date, previous) => {
  expect(previousDay(date)).toBe(previous);
});

test.each([
  ['2026-12-25', '25 Dec 2026'],
  ['2027-01-05', '5 Jan 2027'],
])('%s shows as "%s"', (date, text) => {
  expect(formatDate(date)).toBe(text);
});
