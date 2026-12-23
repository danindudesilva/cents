package com.cents.budgets;

import java.time.YearMonth;

/**
 * A budget as sent by the phone, not yet validated.
 *
 * @param effectiveMonth the current month on the phone when the user made the change (ADR-004)
 */
public record BudgetInput(
    String categoryCode, YearMonth effectiveMonth, long amountMinor, String currency) {

  /** Logs must not contain amounts (SPEC §7). */
  @Override
  public String toString() {
    return "BudgetInput[REDACTED]";
  }
}
