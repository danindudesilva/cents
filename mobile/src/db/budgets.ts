import type { SQLiteDatabase } from 'expo-sqlite';

import type { CategoryCode } from '../domain/categories';
import type { Month } from '../domain/dates';
import type { Money } from '../domain/money';
import { enqueue, hasQueuedChange } from './changeQueue';

/** A budget as the server sends it, for one month. The amount and currency are null when it is cleared. */
export type BudgetCopy = {
  categoryCode: string;
  effectiveMonth: string;
  amountMinor: number | null;
  currency: string | null;
  version: number;
};

/**
 * Sets the category's budget from `month` on, or clears it if `amount` is null. Saves the row and
 * its queue entry together, or neither (ADR-002).
 */
export function saveBudget(
  db: SQLiteDatabase,
  category: CategoryCode,
  month: Month,
  amount: Money | null,
): void {
  db.withTransactionSync(() => {
    // The version counts per category, across its months. 0: never set (ADR-004).
    const { version } = db.getFirstSync<{ version: number }>(
      'SELECT COALESCE(MAX(version), 0) AS version FROM budget WHERE category_code = ?',
      category,
    )!;
    db.runSync(
      `INSERT INTO budget (category_code, effective_month, amount_minor, currency, version)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (category_code, effective_month)
       DO UPDATE SET amount_minor = excluded.amount_minor, currency = excluded.currency`,
      category,
      month,
      amount?.amountMinor ?? null,
      amount?.currency ?? null,
      version,
    );
    enqueue(db, {
      entityType: 'budget',
      op: amount ? 'set' : 'clear',
      recordId: category,
      baseVersion: version,
      payload: { effectiveMonth: month, ...amount },
    });
  });
}

/** Saves the server's copy, unless a queued change is still to settle the row (ADR-002). */
export function storeBudgetCopy(db: SQLiteDatabase, copy: BudgetCopy): void {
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

/** Removes the category's months that have no queued change. */
export function removeSettledBudgets(db: SQLiteDatabase, category: string): void {
  db.runSync(
    `DELETE FROM budget WHERE category_code = ? AND effective_month NOT IN (
       SELECT json_extract(payload, '$.effectiveMonth') FROM change_queue
       WHERE entity_type = 'budget' AND record_id = ?)`,
    category,
    category,
  );
}
