import { monthOf, monthRange, today } from './dates';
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
