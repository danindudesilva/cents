package com.cents.expenses;

import com.cents.expenses.ExpenseOutcome.Rejection;
import com.cents.shared.AccessPolicy;
import com.cents.shared.ColomboDates;
import com.cents.shared.ServerSeq;
import java.util.List;
import java.util.Optional;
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
  private final AccessPolicy access;

  ExpenseService(
      ExpenseRepository expenses, ServerSeq serverSeq, ColomboDates dates, AccessPolicy access) {
    this.expenses = expenses;
    this.serverSeq = serverSeq;
    this.dates = dates;
    this.access = access;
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

  /**
   * Replaces the editable fields if {@code baseVersion} is still the current version. The input is
   * validated last, so an invalid edit of an expense changed or deleted elsewhere says so.
   */
  @Transactional
  public ExpenseOutcome update(
      UUID principalAccountId, UUID id, long baseVersion, ExpenseInput input) {
    // Before the read: it locks out the account's other changes, so the version read is current.
    long seq = serverSeq.next(principalAccountId);
    Optional<Expense> found = findOwned(principalAccountId, id);
    if (found.isEmpty()) {
      return ExpenseOutcome.rejected(Rejection.NOT_FOUND);
    }
    Expense current = found.get();
    if (current.deleted()) {
      return ExpenseOutcome.deleted(current);
    }
    if (current.version() != baseVersion) {
      return ExpenseOutcome.conflict(current);
    }
    ExpenseValidator.Result valid = ExpenseValidator.validate(input, dates.today());
    if (valid.rejection() != null) {
      return ExpenseOutcome.rejected(valid.rejection());
    }
    return save(current, valid.details(), false, seq);
  }

  /** Leaves a tombstone. Deleting a deleted expense counts as done, whatever the version. */
  @Transactional
  public ExpenseOutcome delete(UUID principalAccountId, UUID id, long baseVersion) {
    long seq = serverSeq.next(principalAccountId); // Before the read, as in update.
    Optional<Expense> found = findOwned(principalAccountId, id);
    if (found.isEmpty()) {
      return ExpenseOutcome.rejected(Rejection.NOT_FOUND);
    }
    Expense current = found.get();
    if (current.deleted()) {
      return ExpenseOutcome.applied(current);
    }
    if (current.version() != baseVersion) {
      return ExpenseOutcome.conflict(current);
    }
    // Deletion is permanent (SPEC §5), so the tombstone doesn't keep the user's text.
    ExpenseDetails details = current.details();
    ExpenseDetails withoutNote =
        new ExpenseDetails(details.amount(), details.category(), details.date(), "");
    return save(current, withoutNote, true, seq);
  }

  /** The server copy, which may be a tombstone; empty if unknown or not the principal's. */
  @Transactional(readOnly = true)
  public Optional<Expense> find(UUID principalAccountId, UUID id) {
    return findOwned(principalAccountId, id);
  }

  /** The principal's oldest changes after {@code seq}, in order, including tombstones. */
  @Transactional(readOnly = true)
  public List<Expense> findChangedAfter(UUID principalAccountId, long seq, int limit) {
    return expenses.findChangedAfter(principalAccountId, seq, limit);
  }

  private Optional<Expense> findOwned(UUID principalAccountId, UUID id) {
    return expenses.find(id).filter(e -> access.mayAct(principalAccountId, e.accountId()));
  }

  private ExpenseOutcome save(Expense current, ExpenseDetails details, boolean deleted, long seq) {
    Expense changed =
        new Expense(
            current.id(), current.accountId(), details, current.version() + 1, deleted, seq);
    expenses.update(changed);
    return ExpenseOutcome.applied(changed);
  }
}
