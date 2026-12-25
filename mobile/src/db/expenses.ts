import { uuid } from 'expo';
import type { SQLiteDatabase } from 'expo-sqlite';

import type { ExpenseDetails } from '../domain/expense';
import { enqueue } from './changeQueue';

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
