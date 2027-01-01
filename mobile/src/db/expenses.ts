import { uuid } from 'expo';
import type { SQLiteDatabase } from 'expo-sqlite';

import type { CategoryCode } from '../domain/categories';
import type { CalendarDate } from '../domain/dates';
import { type ExpenseDetails, sameExpense } from '../domain/expense';
import { expenseAmount } from '../domain/money';
import { enqueue, hasQueuedChange } from './changeQueue';
import { removeRefusal, removeRefusalsOf } from './refusals';

export type ExpenseRow = {
  category_code: CategoryCode;
  amount_minor: number;
  currency: string;
  expense_date: CalendarDate;
  note: string;
};

/** An expense as the server sends it. A deleted one has `deleted` set, and an empty note. */
export type ExpenseCopy = {
  id: string;
  amountMinor: number;
  currency: string;
  categoryCode: string;
  date: string;
  note: string;
  version: number;
  deleted: boolean;
};

/** Null if it was deleted. */
export function getExpense(db: SQLiteDatabase, id: string): ExpenseDetails | null {
  const row = db.getFirstSync<ExpenseRow>(
    'SELECT category_code, amount_minor, currency, expense_date, note FROM expense WHERE id = ?',
    id,
  );
  return row && toExpense(row);
}

export function toExpense(row: ExpenseRow): ExpenseDetails {
  return {
    amount: expenseAmount(row.amount_minor, row.currency),
    category: row.category_code,
    date: row.expense_date,
    note: row.note,
  };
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
  return sameExpense(stored, shown) ? 'unchanged' : 'changed';
}

// Each of these saves the row and its queue entry together, or neither (ADR-002).

/**
 * Returns the new expense's ID. `refusalId` is the refusal of the rejected expense that this one
 * replaces: it holds the only copy, so it goes in the same transaction.
 */
export function createExpense(
  db: SQLiteDatabase,
  expense: ExpenseDetails,
  refusalId?: number,
): string {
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
    if (refusalId !== undefined) {
      removeRefusal(db, refusalId);
    }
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
    removeRefusalsOf(db, id);
  });
}

export function deleteExpense(db: SQLiteDatabase, id: string): void {
  db.withTransactionSync(() => {
    const baseVersion = versionOf(db, id);
    removeExpense(db, id);
    enqueue(db, { entityType: 'expense', op: 'delete', recordId: id, baseVersion, payload: null });
    removeRefusalsOf(db, id);
  });
}

/** Saves the server's copy, unless a queued change is still to settle the row (ADR-002). */
export function storeExpenseCopy(db: SQLiteDatabase, copy: ExpenseCopy): void {
  if (hasQueuedChange(db, 'expense', copy.id)) {
    return;
  }
  if (copy.deleted) {
    removeExpense(db, copy.id);
    return;
  }
  db.runSync(
    `INSERT INTO expense (id, category_code, amount_minor, currency, expense_date, note, version)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET
       category_code = excluded.category_code, amount_minor = excluded.amount_minor,
       currency = excluded.currency, expense_date = excluded.expense_date,
       note = excluded.note, version = excluded.version`,
    copy.id,
    copy.categoryCode,
    copy.amountMinor,
    copy.currency,
    copy.date,
    copy.note,
    copy.version,
  );
}

/** Removes only the row, without queuing a delete. */
export function removeExpense(db: SQLiteDatabase, id: string): void {
  db.runSync('DELETE FROM expense WHERE id = ?', id);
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

/** The expense in a queued create or update. */
export function fromPayload(payload: Record<string, unknown>): ExpenseDetails {
  const { amountMinor, currency, categoryCode, date, note } = payload as ReturnType<
    typeof toPayload
  >;
  return { amount: expenseAmount(amountMinor, currency), category: categoryCode, date, note };
}
