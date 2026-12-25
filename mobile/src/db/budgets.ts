import type { SQLiteDatabase } from 'expo-sqlite';

import type { CategoryCode } from '../domain/categories';
import type { Month } from '../domain/dates';
import type { Money } from '../domain/money';
import { enqueue } from './changeQueue';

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
