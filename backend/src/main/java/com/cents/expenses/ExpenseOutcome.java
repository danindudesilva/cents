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
    /** The change was based on an old version (AC-EXP-10). */
    CONFLICT,
    /** An update of an expense that is already deleted (AC-EXP-11). */
    DELETED,
    REJECTED
  }

  public enum Rejection {
    INVALID_AMOUNT,
    INVALID_CATEGORY,
    INVALID_DATE,
    NOTE_TOO_LONG,
    ID_TAKEN,
    /** Unknown, or not the principal's: the two are not told apart. */
    NOT_FOUND
  }

  static ExpenseOutcome applied(Expense expense) {
    return new ExpenseOutcome(Status.APPLIED, expense, null);
  }

  static ExpenseOutcome conflict(Expense serverCopy) {
    return new ExpenseOutcome(Status.CONFLICT, serverCopy, null);
  }

  static ExpenseOutcome deleted(Expense tombstone) {
    return new ExpenseOutcome(Status.DELETED, tombstone, null);
  }

  static ExpenseOutcome rejected(Rejection rejection) {
    return new ExpenseOutcome(Status.REJECTED, null, rejection);
  }
}
