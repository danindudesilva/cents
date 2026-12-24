package com.cents.sync;

import com.cents.sync.SyncPush.BudgetCopy;
import com.cents.sync.SyncPush.ExpenseCopy;
import java.util.List;

/** The JSON of {@code GET /v1/sync/pull}. Logs must not contain notes or amounts (SPEC §7). */
final class SyncPull {

  private SyncPull() {}

  /**
   * @param expenses includes tombstones
   * @param budgets one per category and month; the amount is null when it is cleared
   * @param cursor what to send in the next pull
   * @param hasMore whether to pull again now
   */
  record Response(
      List<ExpenseCopy> expenses, List<BudgetCopy> budgets, long cursor, boolean hasMore) {

    @Override
    public String toString() {
      return "Response[REDACTED]";
    }
  }
}
