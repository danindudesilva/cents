import { openDatabaseSync, type SQLiteDatabase } from 'expo-sqlite';

import type { ExpenseDetails } from '../domain/expense';
import { expenseAmount } from '../domain/money';
import { confirmChange, nextBatch } from './changeQueue';
import {
  checkUnchanged,
  createExpense,
  deleteExpense,
  getExpense,
  updateExpense,
} from './expenses';
import { migrate } from './migrations';

const LUNCH: ExpenseDetails = {
  amount: expenseAmount(120000, 'LKR'),
  category: 'FOOD_GROCERIES',
  date: '2026-12-24',
  note: 'Lunch',
};
const BUS: ExpenseDetails = {
  amount: expenseAmount(5000, 'LKR'),
  category: 'TRANSPORT',
  date: '2026-11-30',
  note: '',
};

let db: SQLiteDatabase;

beforeEach(() => {
  db = openDatabaseSync(':memory:');
  migrate(db);
});

afterEach(() => db.closeSync());

function rows() {
  return db.getAllSync(
    'SELECT id, category_code, amount_minor, currency, expense_date, note, version FROM expense',
  );
}

function row(id: string, { amount, category, date, note }: ExpenseDetails, version: number | null) {
  return {
    id,
    category_code: category,
    amount_minor: amount.amountMinor,
    currency: amount.currency,
    expense_date: date,
    note,
    version,
  };
}

function ops() {
  return db.getAllSync<{ op: string }>('SELECT op FROM change_queue').map(({ op }) => op);
}

/** As if a pull had saved it. */
function addSynced(id: string) {
  db.runSync(
    `INSERT INTO expense (id, category_code, amount_minor, currency, expense_date, note, version)
     VALUES (?, 'FOOD_GROCERIES', 120000, 'LKR', '2026-12-24', 'Lunch', 3)`,
    id,
  );
}

function breakQueue() {
  db.execSync(`CREATE TRIGGER broken BEFORE INSERT ON change_queue
    BEGIN SELECT RAISE(ABORT, 'queue broken'); END`);
}

test('saves a new expense and its queue entry', () => {
  const id = createExpense(db, LUNCH);
  expect(rows()).toEqual([row(id, LUNCH, null)]);
  expect(ops()).toEqual(['create']);
});

test('saves an edit and its queue entry, and keeps the version', () => {
  addSynced('expense-1');
  updateExpense(db, 'expense-1', BUS);
  expect(rows()).toEqual([row('expense-1', BUS, 3)]);
  expect(ops()).toEqual(['update']);
});

test('deletes an expense and saves the queue entry', () => {
  addSynced('expense-1');
  deleteExpense(db, 'expense-1');
  expect(rows()).toEqual([]);
  expect(ops()).toEqual(['delete']);
});

test('a create that cannot be queued is not saved', () => {
  breakQueue();
  expect(() => createExpense(db, LUNCH)).toThrow('queue broken');
  expect(rows()).toEqual([]);
});

test('an edit or delete that cannot be queued changes nothing', () => {
  addSynced('expense-1');
  breakQueue();
  expect(() => updateExpense(db, 'expense-1', BUS)).toThrow('queue broken');
  expect(() => deleteExpense(db, 'expense-1')).toThrow('queue broken');
  expect(rows()).toEqual([row('expense-1', LUNCH, 3)]);
});

test('an expense that is not there cannot be changed', () => {
  expect(() => updateExpense(db, 'missing', BUS)).toThrow('Expense not found');
  expect(() => deleteExpense(db, 'missing')).toThrow('Expense not found');
  expect(ops()).toEqual([]);
});

test('reads an expense as the form needs it', () => {
  const id = createExpense(db, LUNCH);
  createExpense(db, BUS);
  expect(getExpense(db, id)).toEqual(LUNCH);
  expect(getExpense(db, 'missing')).toBeNull();
});

describe('AC-EXP-10: checking an expense against what the form showed', () => {
  test.each([
    ['amount_minor', 130000],
    ['category_code', 'TRANSPORT'],
    ['expense_date', '2026-12-23'],
    ['note', 'Dinner'],
  ])('another phone changed its %s', (column, value) => {
    addSynced('expense-1');
    expect(checkUnchanged(db, 'expense-1', LUNCH)).toBe('unchanged');
    // As a pull would.
    db.runSync(`UPDATE expense SET version = 4, ${column} = ? WHERE id = 'expense-1'`, value);
    expect(checkUnchanged(db, 'expense-1', LUNCH)).toBe('changed');
  });

  test('another phone deleted it', () => {
    expect(checkUnchanged(db, 'expense-1', LUNCH)).toBe('deleted');
  });

  test('a confirmation of this phone’s own change does not count', () => {
    const id = createExpense(db, LUNCH);
    confirmChange(db, nextBatch(db)[0].changeId, 1);
    expect(checkUnchanged(db, id, LUNCH)).toBe('unchanged');

    updateExpense(db, id, BUS);
    confirmChange(db, nextBatch(db)[0].changeId, 2);
    expect(checkUnchanged(db, id, BUS)).toBe('unchanged');
  });
});
