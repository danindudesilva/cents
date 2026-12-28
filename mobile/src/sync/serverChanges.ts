import type { SQLiteDatabase } from 'expo-sqlite';

import {
  confirmChange,
  dropChange,
  hasQueuedChange,
  type QueuedChange,
  rejectChange,
} from '../db/changeQueue';

// Saves what the server answers in this phone's database (ADR-002). Call these in a transaction.

/** A deleted expense has `deleted` set, and an empty note. */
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

/** One category and month. The amount and currency are null when it is cleared. */
export type BudgetCopy = {
  categoryCode: string;
  effectiveMonth: string;
  amountMinor: number | null;
  currency: string | null;
  version: number;
};

/** What became of one pushed change. */
export type Outcome = {
  changeId: string;
  outcome: 'applied' | 'duplicate' | 'conflict' | 'deleted' | 'rejected';
  /** For `applied` and `duplicate`: the version the change produced. */
  version?: number;
  /** For `rejected`. */
  reason?: string;
  /** The server's copy, for the other outcomes. Missing if it has none. */
  expense?: ExpenseCopy;
  /** The same for a budget: the category's latest month only. */
  budget?: BudgetCopy;
};

export type PullPage = {
  expenses: ExpenseCopy[];
  budgets: BudgetCopy[];
  cursor: number;
  hasMore: boolean;
};

/** A change the user made that the server refused, so the user has to hear of it. */
export type Refusal = {
  outcome: 'conflict' | 'deleted' | 'rejected';
  /** The user's last change to the record: it can be later than the one refused. */
  change: QueuedChange;
};

/** Settles a pushed change. Returns null if there is nothing to tell the user. */
export function applyOutcome(
  db: SQLiteDatabase,
  sent: QueuedChange,
  answer: Outcome,
): Refusal | null {
  const { outcome, version, expense } = answer;
  if (outcome === 'applied' || outcome === 'duplicate') {
    confirmChange(db, sent.changeId, version!);
    return null;
  }
  if (sent.op === 'create' && answer.reason === 'ID_TAKEN' && expense) {
    // Applied earlier, but the answer was lost and the key has expired. A create produces version 1.
    confirmChange(db, sent.changeId, 1);
    // An earlier pull may have skipped a newer copy, and its cursor won't send it again.
    storeExpense(db, expense);
    return null;
  }

  let change = sent;
  if (outcome === 'rejected') {
    rejectChange(db, sent.changeId);
  } else {
    change = dropChange(db, sent.changeId).at(-1)!;
  }
  const tellUser =
    sent.entityType === 'expense'
      ? restoreExpense(db, sent.recordId, expense)
      : restoreBudget(db, sent, answer.budget);
  return tellUser ? { outcome, change } : null;
}

/** Saves a page and its cursor. Rows with a queued change stay: pushing that settles them. */
export function applyPage(db: SQLiteDatabase, page: PullPage): void {
  page.expenses.forEach((copy) => storeExpense(db, copy));
  page.budgets.forEach((copy) => storeBudget(db, copy));
  db.runSync('UPDATE sync_state SET cursor = ?', page.cursor);
  if (!page.hasMore) {
    db.runSync('UPDATE sync_state SET last_synced_at = ?', Date.now());
  }
}

/** Returns whether the user has to hear of it. */
function restoreExpense(db: SQLiteDatabase, id: string, copy: ExpenseCopy | undefined): boolean {
  if (hasQueuedChange(db, 'expense', id)) {
    return false;
  }
  const isHere = db.getFirstSync('SELECT 1 FROM expense WHERE id = ?', id) !== null;
  if (copy) {
    storeExpense(db, copy);
  } else {
    db.runSync('DELETE FROM expense WHERE id = ?', id);
  }
  // Gone on both sides is what a delete wanted (AC-EXP-12).
  return isHere || (copy !== undefined && !copy.deleted);
}

/** Returns whether the user has to hear of it. */
function restoreBudget(
  db: SQLiteDatabase,
  { recordId, payload }: QueuedChange,
  latest: BudgetCopy | undefined,
): boolean {
  // The server's copy is only the latest month, so pull the others again from the beginning.
  db.runSync(
    `DELETE FROM budget WHERE category_code = ? AND effective_month NOT IN (
       SELECT json_extract(payload, '$.effectiveMonth') FROM change_queue
       WHERE entity_type = 'budget' AND record_id = ?)`,
    recordId,
    recordId,
  );
  db.runSync('UPDATE sync_state SET cursor = NULL');
  if (latest) {
    // Without its version, a budget set before that pull would conflict.
    storeBudget(db, latest);
  }
  return !hasQueuedChange(db, 'budget', recordId, String(payload?.effectiveMonth));
}

function storeExpense(db: SQLiteDatabase, copy: ExpenseCopy): void {
  if (hasQueuedChange(db, 'expense', copy.id)) {
    return;
  }
  if (copy.deleted) {
    db.runSync('DELETE FROM expense WHERE id = ?', copy.id);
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

function storeBudget(db: SQLiteDatabase, copy: BudgetCopy): void {
  if (hasQueuedChange(db, 'budget', copy.categoryCode, copy.effectiveMonth)) {
    return;
  }
  db.runSync(
    `INSERT INTO budget (category_code, effective_month, amount_minor, currency, version)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (category_code, effective_month) DO UPDATE SET
       amount_minor = excluded.amount_minor, currency = excluded.currency,
       version = excluded.version`,
    copy.categoryCode,
    copy.effectiveMonth,
    copy.amountMinor,
    copy.currency,
    copy.version,
  );
}
