package com.cents.expenses;

/**
 * The result of a change (ADR-002). A rejection is returned, not thrown: an exception would roll
 * back the caller's transaction, and sync push has to save the outcome with its idempotency key.
 *
 * @param expense the server copy; null when rejected
 * @param rejection set only when rejected
 */
public record ExpenseOutcome(Status status, Expense expense, Rejection rejection) {

  public enum Status {
    APPLIED,
    REJECTED
  }

  public enum Rejection {
    INVALID_AMOUNT,
    INVALID_CATEGORY,
    INVALID_DATE,
    NOTE_TOO_LONG,
    ID_TAKEN
  }

  static ExpenseOutcome applied(Expense expense) {
    return new ExpenseOutcome(Status.APPLIED, expense, null);
  }

  static ExpenseOutcome rejected(Rejection rejection) {
    return new ExpenseOutcome(Status.REJECTED, null, rejection);
  }
}
