import { CATEGORIES, categoryLabel } from './categories';
import { fixtures } from './testFixtures';

test('has exactly the shared codes, in order', () => {
  expect(CATEGORIES.map((c) => c.code)).toEqual(fixtures.categories);
});

test('has the labels from SPEC §2', () => {
  expect(CATEGORIES.map((c) => c.label)).toEqual([
    'Food & Groceries',
    'Transport',
    'Housing & Rent',
    'Electricity',
    'Water',
    'Internet',
    'Phone',
    'Health & Wellness',
    'Medicine',
    'Education',
    'Household',
    'Entertainment',
    'Other',
  ]);
});

test('finds the label of a code', () => {
  expect(categoryLabel('HOUSING_RENT')).toBe('Housing & Rent');
});
