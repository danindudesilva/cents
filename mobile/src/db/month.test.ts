import { openDatabaseSync, type SQLiteDatabase } from 'expo-sqlite';

import { CATEGORIES, type CategoryCode } from '../domain/categories';
import type { ExpenseDetails } from '../domain/expense';
import { expenseAmount, money } from '../domain/money';
import { confirmChange, nextBatch } from './changeQueue';
import { createExpense, deleteExpense, updateExpense } from './expenses';
import { migrate } from './migrations';
import { getMonth } from './month';

let db: SQLiteDatabase;

beforeEach(() => {
  db = openDatabaseSync(':memory:');
  migrate(db);
});

afterEach(() => db.closeSync());

function expense(category: CategoryCode, amountMinor: number, date: string): ExpenseDetails {
  return { amount: expenseAmount(amountMinor, 'LKR'), category, date, note: '' };
}

/** As if the server had accepted every change. */
function confirmAll() {
  nextBatch(db).forEach(({ changeId }) => confirmChange(db, changeId, 1));
}

const lkr = (amountMinor: number) => money(amountMinor, 'LKR');
const NOTHING_SPENT = Object.fromEntries(CATEGORIES.map(({ code }) => [code, lkr(0)]));
const dates = (month: string) => getMonth(db, month).expenses.map(({ date }) => date);

test('AC-MON-03: the totals are the sums of the month’s expenses', () => {
  createExpense(db, expense('TRANSPORT', 5_000, '2026-12-03'));
  createExpense(db, expense('TRANSPORT', 7_000, '2026-12-20'));
  createExpense(db, expense('MEDICINE', 120_000, '2026-12-20'));
  const { total, byCategory } = getMonth(db, '2026-12');
  expect(total).toEqual(lkr(132_000));
  expect(byCategory).toEqual({
    ...NOTHING_SPENT,
    TRANSPORT: lkr(12_000),
    MEDICINE: lkr(120_000),
  });
});

test('AC-MON-03: a category with no spending is zero', () => {
  const { expenses, total, byCategory } = getMonth(db, '2026-12');
  expect(expenses).toEqual([]);
  expect(total).toEqual(lkr(0));
  expect(byCategory).toEqual(NOTHING_SPENT);
});

test('AC-MON-03: a month has its first and last day, and nothing from the months beside it', () => {
  for (const date of ['2026-11-30', '2026-12-01', '2026-12-31', '2027-01-01']) {
    createExpense(db, expense('OTHER', 1_000, date));
  }
  expect(dates('2026-12')).toEqual(['2026-12-31', '2026-12-01']);
  expect(getMonth(db, '2026-12').total).toEqual(lkr(2_000));
});

test('AC-MON-03: a total can be larger than 32 bits', () => {
  for (let i = 0; i < 5; i++) {
    createExpense(db, expense('HOUSING_RENT', 1_000_000_000, '2026-12-01'));
  }
  expect(getMonth(db, '2026-12').total).toEqual(lkr(5_000_000_000));
});

test('AC-MON-04: unsynced creates, edits and deletes count', () => {
  const edited = createExpense(db, expense('WATER', 10_000, '2026-12-01'));
  const deleted = createExpense(db, expense('WATER', 20_000, '2026-12-01'));
  confirmAll();
  updateExpense(db, edited, expense('WATER', 15_000, '2026-12-01'));
  deleteExpense(db, deleted);
  createExpense(db, expense('WATER', 1_000, '2026-12-02'));
  const { total, byCategory } = getMonth(db, '2026-12');
  expect(total).toEqual(lkr(16_000));
  expect(byCategory.WATER).toEqual(lkr(16_000));
});

test('an expense is unsynced until the server confirms its last change', () => {
  const id = createExpense(db, expense('PHONE', 10_000, '2026-12-01'));
  const unsynced = () => getMonth(db, '2026-12').expenses.map((e) => e.unsynced);
  expect(unsynced()).toEqual([true]);
  // Sent, but not confirmed yet.
  nextBatch(db);
  expect(unsynced()).toEqual([true]);
  confirmAll();
  expect(unsynced()).toEqual([false]);
  updateExpense(db, id, expense('PHONE', 20_000, '2026-12-01'));
  expect(unsynced()).toEqual([true]);
});

test('lists the newest date first, and the last added first within a date', () => {
  const add = (date: string) => createExpense(db, expense('OTHER', 1_000, date));
  const middle = add('2026-12-10');
  const newest = add('2026-12-25');
  const oldest = add('2026-12-01');
  const middleLater = add('2026-12-10');
  expect(getMonth(db, '2026-12').expenses.map(({ id }) => id)).toEqual([
    newest,
    middleLater,
    middle,
    oldest,
  ]);
});

test('returns each expense’s details', () => {
  const details = { ...expense('EDUCATION', 250_000, '2026-12-05'), note: 'Books' };
  const id = createExpense(db, details);
  expect(getMonth(db, '2026-12').expenses).toEqual([{ id, ...details, unsynced: true }]);
});
