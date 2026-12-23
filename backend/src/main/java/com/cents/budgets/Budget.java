package com.cents.budgets;

import com.cents.shared.CategoryCode;
import com.cents.shared.Money;
import java.time.YearMonth;
import java.util.UUID;

/**
 * The server copy of a category's budget from {@code effectiveMonth} on.
 *
 * @param amount null when the budget is cleared
 * @param version counts the category's changes across all months, not only this month's
 */
public record Budget(
    UUID accountId,
    CategoryCode category,
    YearMonth effectiveMonth,
    Money amount,
    long version,
    long serverSeq) {

  /** Logs must not contain amounts (SPEC §7). */
  @Override
  public String toString() {
    return "Budget[REDACTED]";
  }
}
