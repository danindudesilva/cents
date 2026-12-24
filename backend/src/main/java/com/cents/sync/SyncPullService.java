package com.cents.sync;

import com.cents.budgets.Budget;
import com.cents.budgets.BudgetService;
import com.cents.expenses.Expense;
import com.cents.expenses.ExpenseService;
import com.cents.sync.SyncPush.BudgetCopy;
import com.cents.sync.SyncPush.ExpenseCopy;
import java.util.List;
import java.util.UUID;
import java.util.stream.LongStream;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

/** Returns an account's changes in the order they were committed (ADR-002). */
@Service
class SyncPullService {

  /** Expenses and budgets together. */
  private static final int PAGE_SIZE = 500;

  private final ExpenseService expenses;
  private final BudgetService budgets;

  SyncPullService(ExpenseService expenses, BudgetService budgets) {
    this.expenses = expenses;
    this.budgets = budgets;
  }

  /**
   * Repeatable read gives both queries one snapshot. Otherwise a push between them could return a
   * budget numbered after an expense that was missed, and the cursor would skip that expense.
   */
  @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
  public SyncPull.Response pull(UUID accountId, long cursor) {
    // One extra row of each shows whether there is another page.
    List<Expense> changedExpenses = expenses.findChangedAfter(accountId, cursor, PAGE_SIZE + 1);
    List<Budget> changedBudgets = budgets.findChangedAfter(accountId, cursor, PAGE_SIZE + 1);
    long[] seqs =
        LongStream.concat(
                changedExpenses.stream().mapToLong(Expense::serverSeq),
                changedBudgets.stream().mapToLong(Budget::serverSeq))
            .sorted()
            .toArray();
    boolean hasMore = seqs.length > PAGE_SIZE;
    int size = Math.min(seqs.length, PAGE_SIZE);
    long last = size == 0 ? cursor : seqs[size - 1];
    return new SyncPull.Response(
        changedExpenses.stream().filter(e -> e.serverSeq() <= last).map(ExpenseCopy::of).toList(),
        changedBudgets.stream().filter(b -> b.serverSeq() <= last).map(BudgetCopy::of).toList(),
        last,
        hasMore);
  }
}
