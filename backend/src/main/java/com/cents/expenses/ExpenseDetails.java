package com.cents.expenses;

import com.cents.shared.CategoryCode;
import com.cents.shared.Money;
import java.time.LocalDate;

/** The validated fields a user can edit. */
public record ExpenseDetails(Money amount, CategoryCode category, LocalDate date, String note) {

  /** Logs must not contain notes or amounts (SPEC §7). */
  @Override
  public String toString() {
    return "ExpenseDetails[REDACTED]";
  }
}
