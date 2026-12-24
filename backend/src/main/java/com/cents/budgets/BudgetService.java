package com.cents.budgets;

import com.cents.budgets.BudgetOutcome.Rejection;
import com.cents.shared.CategoryCode;
import com.cents.shared.ColomboDates;
import com.cents.shared.Money;
import com.cents.shared.ServerSeq;
import java.time.YearMonth;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Applies changes to budgets. Other features call this, never the repository. Each change joins the
 * caller's transaction, so sync push can save it together with its idempotency key (ADR-002).
 *
 * <p>Budgets have no ID: every lookup is by the principal's own account, so there is no other owner
 * to check with AccessPolicy.
 */
@Service
public class BudgetService {

  /** A phone with a slightly fast clock may already be on tomorrow (ADR-004). */
  private static final int FUTURE_TOLERANCE_DAYS = 1;

  private final BudgetRepository budgets;
  private final ServerSeq serverSeq;
  private final ColomboDates dates;

  BudgetService(BudgetRepository budgets, ServerSeq serverSeq, ColomboDates dates) {
    this.budgets = budgets;
    this.serverSeq = serverSeq;
    this.dates = dates;
  }

  /** {@code baseVersion} is the category's version the change was based on, 0 if never set. */
  @Transactional
  public BudgetOutcome set(UUID principalAccountId, long baseVersion, BudgetInput input) {
    return change(
        principalAccountId, baseVersion, input.categoryCode(), input.effectiveMonth(), input);
  }

  /**
   * Clearing a cleared budget counts as done, whatever the version, unless the clear is for a month
   * before the server's: the budget is still in force there.
   */
  @Transactional
  public BudgetOutcome clear(
      UUID principalAccountId, long baseVersion, String categoryCode, YearMonth effectiveMonth) {
    return change(principalAccountId, baseVersion, categoryCode, effectiveMonth, null);
  }

  /**
   * {@code toSet} is null to clear. The month and amount are validated last, so an invalid edit of
   * a budget changed elsewhere says so.
   */
  private BudgetOutcome change(
      UUID accountId, long baseVersion, String categoryCode, YearMonth month, BudgetInput toSet) {
    Optional<CategoryCode> known = category(categoryCode);
    if (known.isEmpty()) {
      return BudgetOutcome.rejected(Rejection.INVALID_CATEGORY);
    }
    CategoryCode category = known.get();
    // Before the read: it locks out the account's other changes, so the version read is current.
    long seq = serverSeq.next(accountId);
    Budget latest = budgets.findLatest(accountId, category).orElse(null);
    if (toSet == null
        && latest != null
        && latest.amount() == null
        && month != null
        && !month.isBefore(latest.effectiveMonth())) {
      return BudgetOutcome.applied(latest);
    }
    long currentVersion = latest == null ? 0 : latest.version();
    if (currentVersion != baseVersion) {
      return BudgetOutcome.conflict(latest);
    }
    YearMonth lastMonth = YearMonth.from(dates.today().plusDays(FUTURE_TOLERANCE_DAYS));
    if (month == null
        || month.isBefore(YearMonth.from(ColomboDates.EARLIEST_STORABLE))
        || month.isAfter(lastMonth)
        || (latest != null && month.isBefore(latest.effectiveMonth()))) {
      return BudgetOutcome.rejected(Rejection.INVALID_MONTH);
    }
    Money amount = null;
    if (toSet != null) {
      try {
        amount = Money.expenseAmount(toSet.amountMinor(), toSet.currency());
      } catch (IllegalArgumentException e) {
        return BudgetOutcome.rejected(Rejection.INVALID_AMOUNT);
      }
    }
    Budget changed = new Budget(accountId, category, month, amount, currentVersion + 1, seq);
    budgets.upsert(changed);
    return BudgetOutcome.applied(changed);
  }

  /**
   * The category's latest change, which holds its current version. Its amount is null if it is
   * cleared. Empty if the category is unknown or was never set.
   */
  @Transactional(readOnly = true)
  public Optional<Budget> findLatest(UUID principalAccountId, String categoryCode) {
    return category(categoryCode).flatMap(c -> budgets.findLatest(principalAccountId, c));
  }

  /** The principal's oldest changes after {@code seq}, in order, including cleared budgets. */
  @Transactional(readOnly = true)
  public List<Budget> findChangedAfter(UUID principalAccountId, long seq, int limit) {
    return budgets.findChangedAfter(principalAccountId, seq, limit);
  }

  private static Optional<CategoryCode> category(String code) {
    try {
      return Optional.of(CategoryCode.fromCode(code));
    } catch (IllegalArgumentException e) {
      return Optional.empty();
    }
  }

  /** The budget in force in {@code month}; empty if there is none or it is cleared. */
  @Transactional(readOnly = true)
  public Optional<Money> find(UUID principalAccountId, CategoryCode category, YearMonth month) {
    return budgets.findInForce(principalAccountId, category, month).map(Budget::amount);
  }
}
