package com.cents.expenses;

import com.cents.expenses.ExpenseOutcome.Rejection;
import com.cents.shared.CategoryCode;
import com.cents.shared.ColomboDates;
import com.cents.shared.Money;
import java.time.LocalDate;

/** The rules for an expense's fields (SPEC §5, AC-EXP-01..05). */
final class ExpenseValidator {

  private static final int MAX_NOTE_LENGTH = 200;

  /** A phone with a slightly fast clock may already be on tomorrow (ADR-004). */
  private static final int FUTURE_TOLERANCE_DAYS = 1;

  /** Exactly one of the two is set. */
  record Result(ExpenseDetails details, Rejection rejection) {}

  private ExpenseValidator() {}

  static Result validate(ExpenseInput input, LocalDate today) {
    Money amount;
    try {
      amount = Money.expenseAmount(input.amountMinor(), input.currency());
    } catch (IllegalArgumentException e) {
      return rejected(Rejection.INVALID_AMOUNT);
    }
    CategoryCode category;
    try {
      category = CategoryCode.fromCode(input.categoryCode());
    } catch (IllegalArgumentException e) {
      return rejected(Rejection.INVALID_CATEGORY);
    }
    if (input.date() == null
        || input.date().isBefore(ColomboDates.EARLIEST_STORABLE)
        || input.date().isAfter(today.plusDays(FUTURE_TOLERANCE_DAYS))) {
      return rejected(Rejection.INVALID_DATE);
    }
    // Postgres can't store NUL in text; the insert would fail and abort the caller's transaction.
    String note = input.note() == null ? "" : input.note().replace("\0", "").strip();
    if (note.length() > MAX_NOTE_LENGTH) {
      return rejected(Rejection.NOTE_TOO_LONG);
    }
    return new Result(new ExpenseDetails(amount, category, input.date(), note), null);
  }

  private static Result rejected(Rejection rejection) {
    return new Result(null, rejection);
  }
}
