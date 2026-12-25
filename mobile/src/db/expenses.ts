import { uuid } from 'expo';
import type { SQLiteDatabase } from 'expo-sqlite';

import type { CategoryCode } from '../domain/categories';
import type { CalendarDate } from '../domain/dates';
import type { ExpenseDetails } from '../domain/expense';
import { expenseAmount } from '../domain/money';
import { enqueue } from './changeQueue';

/** Null if it was deleted. */
export function getExpense(db: SQLiteDatabase, id: string): ExpenseDetails | null {
  const row = db.getFirstSync<{
    category_code: CategoryCode;
    amount_minor: number;
    currency: string;
    expense_date: CalendarDate;
    note: string;
  }>(
    'SELECT category_code, amount_minor, currency, expense_date, note FROM expense WHERE id = ?',
    id,
  );
  return (
    row && {
      amount: expenseAmount(row.amount_minor, row.currency),
      category: row.category_code,
      date: row.expense_date,
      note: row.note,
    }
  );
}

/**
 * Whether the expense is still what the form showed. Call it right before `updateExpense` or
 * `deleteExpense`, with no `await` between: those use the stored version, so they would overwrite a
 * change pulled while the form was open (ADR-002).
 *
 * It compares the fields, not the version, which also rises when this phone's own change is confirmed.
 */
export function checkUnchanged(
  db: SQLiteDatabase,
  id: string,
  shown: ExpenseDetails,
): 'unchanged' | 'changed' | 'deleted' {
  const stored = getExpense(db, id);
  if (!stored) {
    return 'deleted';
  }
  const same =
    stored.amount.amountMinor === shown.amount.amountMinor &&
    stored.amount.currency === shown.amount.currency &&
    stored.category === shown.category &&
    stored.date === shown.date &&
    stored.note === shown.note;
  return same ? 'unchanged' : 'changed';
}

// Each of these saves the row and its queue entry together, or neither (ADR-002).

/** Returns the new expense's ID. */
export function createExpense(db: SQLiteDatabase, expense: ExpenseDetails): string {
  const id = uuid.v4();
  db.withTransactionSync(() => {
    db.runSync(
      `INSERT INTO expense (id, category_code, amount_minor, currency, expense_date, note)
       VALUES (?, ?, ?, ?, ?, ?)`,
      id,
      expense.category,
      expense.amount.amountMinor,
      expense.amount.currency,
      expense.date,
      expense.note,
    );
    enqueue(db, {
      entityType: 'expense',
      op: 'create',
      recordId: id,
      baseVersion: null,
      payload: toPayload(expense),
    });
  });
  return id;
}

export function updateExpense(db: SQLiteDatabase, id: string, expense: ExpenseDetails): void {
  db.withTransactionSync(() => {
    const baseVersion = versionOf(db, id);
    db.runSync(
      `UPDATE expense
       SET category_code = ?, amount_minor = ?, currency = ?, expense_date = ?, note = ?
       WHERE id = ?`,
      expense.category,
      expense.amount.amountMinor,
      expense.amount.currency,
      expense.date,
      expense.note,
      id,
    );
    enqueue(db, {
      entityType: 'expense',
      op: 'update',
      recordId: id,
      baseVersion,
      payload: toPayload(expense),
    });
  });
}

export function deleteExpense(db: SQLiteDatabase, id: string): void {
  db.withTransactionSync(() => {
    const baseVersion = versionOf(db, id);
    db.runSync('DELETE FROM expense WHERE id = ?', id);
    enqueue(db, { entityType: 'expense', op: 'delete', recordId: id, baseVersion, payload: null });
  });
}

function versionOf(db: SQLiteDatabase, id: string): number | null {
  const row = db.getFirstSync<{ version: number | null }>(
    'SELECT version FROM expense WHERE id = ?',
    id,
  );
  if (!row) {
    throw new Error('Expense not found');
  }
  return row.version;
}

/** The field names the server expects. */
function toPayload({ amount, category, date, note }: ExpenseDetails) {
  return {
    amountMinor: amount.amountMinor,
    currency: amount.currency,
    categoryCode: category,
    date,
    note,
  };
}
