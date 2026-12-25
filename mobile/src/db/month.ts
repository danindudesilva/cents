import type { SQLiteDatabase } from 'expo-sqlite';

import { CATEGORIES, type CategoryCode } from '../domain/categories';
import { type Month, monthRange } from '../domain/dates';
import type { ExpenseDetails } from '../domain/expense';
import { type Money, money } from '../domain/money';
import { type ExpenseRow, toExpense } from './expenses';

/** `unsynced`: it has a change that the server has not confirmed. */
export type MonthExpense = ExpenseDetails & { id: string; unsynced: boolean };

export type MonthSummary = {
  /** Newest date first. */
  expenses: MonthExpense[];
  total: Money;
  /** Every category, zero if nothing was spent. */
  byCategory: Record<CategoryCode, Money>;
};

export function getMonth(db: SQLiteDatabase, month: Month): MonthSummary {
  const { start, endExclusive } = monthRange(month);
  const expenses = db
    .getAllSync<ExpenseRow & { id: string; unsynced: number }>(
      `SELECT id, category_code, amount_minor, currency, expense_date, note,
         id IN (SELECT record_id FROM change_queue WHERE entity_type = 'expense') AS unsynced
       FROM expense
       WHERE expense_date >= ? AND expense_date < ?
       ORDER BY expense_date DESC, rowid DESC`,
      start,
      endExclusive,
    )
    .map((row) => ({ id: row.id, ...toExpense(row), unsynced: row.unsynced === 1 }));

  // Summed from the listed expenses, so the totals always match the list (AC-MON-03).
  const byCategory = Object.fromEntries(
    CATEGORIES.map(({ code }) => [code, sum(expenses.filter((e) => e.category === code))]),
  ) as Record<CategoryCode, Money>;
  return { expenses, total: sum(expenses), byCategory };
}

function sum(expenses: ExpenseDetails[]): Money {
  return money(
    expenses.reduce((total, { amount }) => total + amount.amountMinor, 0),
    'LKR',
  );
}
