package com.cents.budgets;

/**
 * The result of a change (ADR-002). A rejection is returned, not thrown: an exception would roll
 * back the caller's transaction, and sync push has to save the outcome with its idempotency key.
 *
 * @param budget the server copy; null when rejected, or on a conflict if there was never a budget
 * @param rejection set only when rejected
 */
public record BudgetOutcome(Status status, Budget budget, Rejection rejection) {

  public enum Status {
    APPLIED,
    /** The change was based on an old version (AC-BUD-07). */
    CONFLICT,
    REJECTED
  }

  public enum Rejection {
    INVALID_AMOUNT,
    INVALID_CATEGORY,
    /** In the future, or before the category's latest change. */
    INVALID_MONTH
  }

  static BudgetOutcome applied(Budget budget) {
    return new BudgetOutcome(Status.APPLIED, budget, null);
  }

  static BudgetOutcome conflict(Budget serverCopy) {
    return new BudgetOutcome(Status.CONFLICT, serverCopy, null);
  }

  static BudgetOutcome rejected(Rejection rejection) {
    return new BudgetOutcome(Status.REJECTED, null, rejection);
  }
}
