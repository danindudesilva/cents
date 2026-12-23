package com.cents.expenses;

import java.time.LocalDate;

/** An expense as sent by the phone, not yet validated. */
public record ExpenseInput(
    long amountMinor, String currency, String categoryCode, LocalDate date, String note) {

  /** Logs must not contain notes or amounts (SPEC §7). */
  @Override
  public String toString() {
    return "ExpenseInput[REDACTED]";
  }
}
