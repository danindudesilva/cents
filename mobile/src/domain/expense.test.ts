import { today } from './dates';
import {
  changedElsewhere,
  currentVersion,
  deletedElsewhere,
  type ExpenseDetails,
  type ExpenseForm,
  noteCounter,
  validateExpense,
} from './expense';

const TODAY = '2026-12-21';

const form: ExpenseForm = {
  amountText: '12500',
  category: 'TRANSPORT',
  date: TODAY,
  note: 'Bus',
};

const validate = (changes: Partial<ExpenseForm>, now = TODAY) =>
  validateExpense({ ...form, ...changes }, now);

test('a valid form gives an expense', () => {
  expect(validate({})).toEqual({
    expense: {
      amount: { amountMinor: 1_250_000, currency: 'LKR' },
      category: 'TRANSPORT',
      date: TODAY,
      note: 'Bus',
    },
  });
});

test.each(['0', '-5', '12.50', '10000001'])('AC-EXP-02: amount "%s" is refused', (amountText) => {
  expect(validate({ amountText })).toEqual({
    errors: { amount: 'Enter a whole amount between Rs 1 and Rs 10,000,000' },
  });
});

describe('AC-EXP-03: date', () => {
  test.each(['2026-12-22', '2027-01-01'])('%s is in the future', (date) => {
    expect(validate({ date })).toEqual({ errors: { date: "Date can't be in the future" } });
  });

  test.each([TODAY, '2026-12-20', '2025-12-31'])('%s is accepted', (date) => {
    expect(validate({ date })).toHaveProperty('expense.date', date);
  });

  test('a date stops being in the future at midnight in Colombo', () => {
    const date = '2026-12-22';

    expect(validate({ date }, today(new Date('2026-12-21T18:29:59Z')))).toHaveProperty('errors');
    expect(validate({ date }, today(new Date('2026-12-21T18:30:00Z')))).toHaveProperty('expense');
  });
});

test('AC-EXP-04: a category is required', () => {
  expect(validate({ category: null })).toEqual({ errors: { category: 'Choose a category' } });
});

test('reports every invalid field at once', () => {
  expect(validate({ amountText: '', category: null, date: '2026-12-22' })).toEqual({
    errors: {
      amount: 'Enter a whole amount between Rs 1 and Rs 10,000,000',
      category: 'Choose a category',
      date: "Date can't be in the future",
    },
  });
});

describe('AC-EXP-05: note', () => {
  test.each([
    ['  Bus to Kandy  ', 'Bus to Kandy'],
    ['   ', ''],
    ['', ''],
    ['x'.repeat(200), 'x'.repeat(200)],
  ])('"%s" is saved trimmed', (note, saved) => {
    expect(validate({ note })).toHaveProperty('expense.note', saved);
  });

  test('a note the input should have stopped is never saved', () => {
    expect(() => validate({ note: 'x'.repeat(201) })).toThrow(RangeError);
  });

  test('the counter shows the length out of 200', () => {
    expect(noteCounter('')).toBe('0/200');
    expect(noteCounter('x'.repeat(200))).toBe('200/200');
  });
});

describe('messages about another device', () => {
  const expense: ExpenseDetails = {
    amount: { amountMinor: 1_250_000, currency: 'LKR' },
    category: 'FOOD_GROCERIES',
    date: '2026-12-05',
    note: 'Lunch',
  };

  test('AC-EXP-10: changed', () => {
    expect(changedElsewhere(expense)).toBe(
      "'Food & Groceries Rs 12,500 on 5 Dec 2026' was changed on another device. Your change wasn't saved.",
    );
  });

  test('AC-EXP-11: deleted', () => {
    expect(deletedElsewhere(expense)).toBe(
      "'Food & Groceries Rs 12,500 on 5 Dec 2026' was deleted on another device.",
    );
  });

  test.each<[string, Partial<ExpenseDetails>]>([
    ['Now: Rs 900', { amount: { amountMinor: 90_000, currency: 'LKR' } }],
    ['Now: Transport', { category: 'TRANSPORT' }],
    ['Now: 4 Dec 2026', { date: '2026-12-04' }],
    ['Now: note "Dinner"', { note: 'Dinner' }],
    ['Now: no note', { note: '' }],
    [`Now: note "${'😀'.repeat(40)}"`, { note: '😀'.repeat(40) }],
    // A whole note could push the notice's buttons off a small screen.
    [`Now: note "${'😀'.repeat(40)}…"`, { note: '😀'.repeat(41) }],
    [
      'Now: Transport Rs 900 on 4 Dec 2026, note "Bus"',
      {
        amount: { amountMinor: 90_000, currency: 'LKR' },
        category: 'TRANSPORT',
        date: '2026-12-04',
        note: 'Bus',
      },
    ],
    ['It already matches your change.', {}],
  ])('%s', (text, changes) => {
    expect(currentVersion(expense, { ...expense, ...changes })).toBe(text);
  });
});
