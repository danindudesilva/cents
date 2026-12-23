package com.cents.expenses;

import com.cents.expenses.ExpenseOutcome.Rejection;
import com.cents.shared.ColomboDates;
import com.cents.shared.ServerSeq;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Applies changes to expenses. Sync and budgets call this, never the repository. Each change joins
 * the caller's transaction, so sync push can save it together with its idempotency key (ADR-002).
 */
@Service
public class ExpenseService {

  private final ExpenseRepository expenses;
  private final ServerSeq serverSeq;
  private final ColomboDates dates;

  ExpenseService(ExpenseRepository expenses, ServerSeq serverSeq, ColomboDates dates) {
    this.expenses = expenses;
    this.serverSeq = serverSeq;
    this.dates = dates;
  }

  /** The new expense belongs to the principal. {@code id} is generated on the phone. */
  @Transactional
  public ExpenseOutcome create(UUID principalAccountId, UUID id, ExpenseInput input) {
    ExpenseValidator.Result valid = ExpenseValidator.validate(input, dates.today());
    if (valid.rejection() != null) {
      return ExpenseOutcome.rejected(valid.rejection());
    }
    Expense expense =
        new Expense(
            id, principalAccountId, valid.details(), 1, false, serverSeq.next(principalAccountId));
    return expenses.insert(expense)
        ? ExpenseOutcome.applied(expense)
        : ExpenseOutcome.rejected(Rejection.ID_TAKEN);
  }
}
