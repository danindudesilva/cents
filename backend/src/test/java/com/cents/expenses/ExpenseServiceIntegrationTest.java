package com.cents.expenses;

import static org.assertj.core.api.Assertions.assertThat;

import com.cents.IntegrationTest;
import com.cents.MutableClock;
import com.cents.expenses.ExpenseOutcome.Rejection;
import com.cents.expenses.ExpenseOutcome.Status;
import com.cents.shared.CategoryCode;
import com.cents.shared.Money;
import java.time.LocalDate;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.stream.IntStream;
import java.util.stream.LongStream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.support.TransactionTemplate;

class ExpenseServiceIntegrationTest extends IntegrationTest {

  private static final LocalDate TODAY = LocalDate.of(2026, 1, 1); // MutableClock.START in Colombo.
  private static final ExpenseInput LUNCH =
      new ExpenseInput(125_000, "LKR", "FOOD_GROCERIES", TODAY, " lunch ");

  private static final ExpenseInput BUS =
      new ExpenseInput(10_000, "LKR", "TRANSPORT", TODAY.minusMonths(1), "bus");
  private static final ExpenseDetails BUS_DETAILS =
      new ExpenseDetails(
          Money.expenseAmount(10_000, "LKR"), CategoryCode.TRANSPORT, TODAY.minusMonths(1), "bus");

  @Autowired ExpenseService expenses;
  @Autowired JdbcClient jdbc;
  @Autowired MutableClock clock;
  @Autowired TransactionTemplate transactions;

  private UUID accountId;

  @BeforeEach
  void setUp() {
    clock.reset();
    accountId = newAccount();
  }

  private UUID newAccount() {
    UUID id = UUID.randomUUID();
    jdbc.sql(
            "INSERT INTO account (id, email, password_hash, created_at) VALUES (?, ?, 'unused', now())")
        .params(id, id + "@example.com")
        .update();
    return id;
  }

  private Map<String, Object> row(UUID id) {
    return jdbc.sql("SELECT * FROM expense WHERE id = ?").param(id).query().singleRow();
  }

  private int rowCount(UUID id) {
    return jdbc.sql("SELECT count(*) FROM expense WHERE id = ?")
        .param(id)
        .query(Integer.class)
        .single();
  }

  @Test // AC-EXP-01
  void createStoresTheExpense() {
    UUID id = UUID.randomUUID();

    ExpenseOutcome outcome = expenses.create(accountId, id, LUNCH);

    assertThat(outcome.status()).isEqualTo(Status.APPLIED);
    assertThat(outcome.expense())
        .isEqualTo(
            new Expense(
                id,
                accountId,
                new ExpenseDetails(
                    Money.expenseAmount(125_000, "LKR"),
                    CategoryCode.FOOD_GROCERIES,
                    TODAY,
                    "lunch"),
                1,
                false,
                1));
    assertThat(row(id))
        .containsEntry("account_id", accountId)
        .containsEntry("category_code", "FOOD_GROCERIES")
        .containsEntry("amount_minor", 125_000L)
        .containsEntry("currency", "LKR")
        .containsEntry("expense_date", java.sql.Date.valueOf(TODAY))
        .containsEntry("note", "lunch")
        .containsEntry("source", "MANUAL")
        .containsEntry("version", 1L)
        .containsEntry("deleted", false)
        .containsEntry("server_seq", 1L);
  }

  @Test // AC-EXP-02
  void aRejectedCreateSavesNothing() {
    UUID id = UUID.randomUUID();

    ExpenseOutcome outcome =
        expenses.create(accountId, id, new ExpenseInput(0, "LKR", "TRANSPORT", TODAY, ""));

    assertThat(outcome).isEqualTo(ExpenseOutcome.rejected(Rejection.INVALID_AMOUNT));
    assertThat(rowCount(id)).isZero();
  }

  @Test // AC-EXP-03, against the server's clock
  void createAcceptsTomorrowButNotTheDayAfter() {
    assertThat(createOn(TODAY.plusDays(1)).status()).isEqualTo(Status.APPLIED);
    assertThat(createOn(TODAY.plusDays(2)))
        .isEqualTo(ExpenseOutcome.rejected(Rejection.INVALID_DATE));
  }

  private ExpenseOutcome createOn(LocalDate date) {
    return expenses.create(
        accountId, UUID.randomUUID(), new ExpenseInput(100, "LKR", "TRANSPORT", date, ""));
  }

  @Test
  void aTakenIdIsRejectedAndTheExistingExpenseIsUntouched() {
    UUID id = UUID.randomUUID();
    expenses.create(accountId, id, LUNCH);
    Map<String, Object> before = row(id);
    ExpenseInput other = new ExpenseInput(100, "LKR", "TRANSPORT", TODAY, "other");

    // No server copy in the outcome: it could belong to another account.
    ExpenseOutcome rejected = ExpenseOutcome.rejected(Rejection.ID_TAKEN);
    assertThat(expenses.create(accountId, id, other)).isEqualTo(rejected);
    assertThat(expenses.create(newAccount(), id, other)).isEqualTo(rejected);

    assertThat(row(id)).isEqualTo(before);
  }

  @Test
  void eachAccountHasItsOwnRisingServerSeq() {
    UUID otherAccount = newAccount();

    assertThat(createdSeq(accountId)).isEqualTo(1);
    assertThat(createdSeq(accountId)).isEqualTo(2);
    assertThat(createdSeq(otherAccount)).isEqualTo(1);
    assertThat(createdSeq(accountId)).isEqualTo(3);
  }

  private long createdSeq(UUID account) {
    return expenses.create(account, UUID.randomUUID(), LUNCH).expense().serverSeq();
  }

  @Test
  void parallelCreatesGetDistinctServerSeqs() throws Exception {
    Callable<Long> create = () -> createdSeq(accountId);
    try (ExecutorService pool = Executors.newFixedThreadPool(8)) {
      List<Future<Long>> results =
          pool.invokeAll(IntStream.range(0, 8).mapToObj(i -> create).toList());

      assertThat(results)
          .extracting(Future::get)
          .containsExactlyInAnyOrderElementsOf(LongStream.rangeClosed(1, 8).boxed().toList());
    }
  }

  /** Sync push saves the change and its idempotency key in one transaction (ADR-002). */
  @Test
  void joinsTheCallersTransaction() {
    UUID rolledBack = UUID.randomUUID();
    UUID committed = UUID.randomUUID();

    transactions.executeWithoutResult(tx -> {
      expenses.create(accountId, rolledBack, LUNCH);
      tx.setRollbackOnly();
    });
    transactions.executeWithoutResult(tx -> {
      expenses.create(accountId, committed, LUNCH);
      // A rejection must not doom the transaction: the caller still has to save its outcome.
      expenses.create(accountId, committed, LUNCH);
    });

    assertThat(rowCount(rolledBack)).isZero();
    assertThat(rowCount(committed)).isEqualTo(1);
  }

  private UUID createLunch() {
    UUID id = UUID.randomUUID();
    expenses.create(accountId, id, LUNCH);
    return id;
  }

  @Test // US-EXP-2
  void updateReplacesTheFieldsAndBumpsTheVersion() {
    UUID id = createLunch();

    ExpenseOutcome outcome = expenses.update(accountId, id, 1, BUS);

    assertThat(outcome.status()).isEqualTo(Status.APPLIED);
    assertThat(outcome.expense())
        .isEqualTo(
            new Expense(id, accountId, BUS_DETAILS, 2, false, outcome.expense().serverSeq()));
    assertThat(outcome.expense().serverSeq()).isGreaterThan(1);
    assertThat(row(id))
        .containsEntry("category_code", "TRANSPORT")
        .containsEntry("amount_minor", 10_000L)
        .containsEntry("expense_date", java.sql.Date.valueOf(TODAY.minusMonths(1)))
        .containsEntry("note", "bus")
        .containsEntry("version", 2L)
        .containsEntry("server_seq", outcome.expense().serverSeq());
  }

  @Test // AC-EXP-02
  void anInvalidUpdateChangesNothing() {
    UUID id = createLunch();
    Map<String, Object> before = row(id);

    ExpenseOutcome outcome =
        expenses.update(accountId, id, 1, new ExpenseInput(0, "LKR", "TRANSPORT", TODAY, ""));

    assertThat(outcome).isEqualTo(ExpenseOutcome.rejected(Rejection.INVALID_AMOUNT));
    assertThat(row(id)).isEqualTo(before);
  }

  @Test // AC-EXP-10
  void aStaleUpdateOrDeleteConflictsAndReturnsTheServerCopy() {
    UUID id = createLunch();
    Expense serverCopy = expenses.update(accountId, id, 1, BUS).expense();
    Map<String, Object> before = row(id);

    ExpenseOutcome conflict = new ExpenseOutcome(Status.CONFLICT, serverCopy, null);
    assertThat(expenses.update(accountId, id, 1, LUNCH)).isEqualTo(conflict);
    assertThat(expenses.delete(accountId, id, 1)).isEqualTo(conflict);

    assertThat(row(id)).isEqualTo(before);
  }

  @Test
  void aVersionTheServerNeverIssuedConflicts() {
    UUID id = createLunch();

    assertThat(expenses.update(accountId, id, 5, BUS).status()).isEqualTo(Status.CONFLICT);
  }

  @Test // AC-EXP-10
  void onlyOneOfManyParallelUpdatesOfAVersionIsApplied() throws Exception {
    UUID id = createLunch();
    Callable<Status> update = () -> expenses.update(accountId, id, 1, BUS).status();
    try (ExecutorService pool = Executors.newFixedThreadPool(8)) {
      List<Future<Status>> results = pool.invokeAll(Collections.nCopies(8, update));

      assertThat(results)
          .extracting(Future::get)
          .containsOnlyOnce(Status.APPLIED)
          .containsOnly(Status.APPLIED, Status.CONFLICT);
    }
    assertThat(row(id)).containsEntry("version", 2L);
  }

  @Test
  void deleteLeavesATombstoneWithoutTheNote() {
    UUID id = createLunch();

    ExpenseOutcome outcome = expenses.delete(accountId, id, 1);

    assertThat(outcome.status()).isEqualTo(Status.APPLIED);
    assertThat(outcome.expense().deleted()).isTrue();
    assertThat(outcome.expense().serverSeq()).isGreaterThan(1);
    assertThat(row(id))
        .containsEntry("deleted", true)
        .containsEntry("note", "")
        .containsEntry("version", 2L)
        .containsEntry("server_seq", outcome.expense().serverSeq());
  }

  @Test // AC-EXP-11
  void updatingADeletedExpenseReportsItDeleted() {
    UUID id = createLunch();
    Expense tombstone = expenses.delete(accountId, id, 1).expense();
    Map<String, Object> before = row(id);

    ExpenseOutcome deleted = new ExpenseOutcome(Status.DELETED, tombstone, null);
    assertThat(expenses.update(accountId, id, 1, BUS)).isEqualTo(deleted);
    assertThat(expenses.update(accountId, id, 2, BUS)).isEqualTo(deleted);

    assertThat(row(id)).isEqualTo(before);
  }

  /** The user learns what happened to the expense, not that the edit was invalid. */
  @Test // AC-EXP-10, AC-EXP-11
  void anInvalidUpdateStillReportsAConflictOrDeletion() {
    ExpenseInput invalid = new ExpenseInput(100, "LKR", "TRANSPORT", TODAY.plusDays(2), "");
    UUID changed = createLunch();
    Expense serverCopy = expenses.update(accountId, changed, 1, BUS).expense();
    UUID deleted = createLunch();
    Expense tombstone = expenses.delete(accountId, deleted, 1).expense();

    assertThat(expenses.update(accountId, changed, 1, invalid))
        .isEqualTo(ExpenseOutcome.conflict(serverCopy));
    assertThat(expenses.update(accountId, deleted, 1, invalid))
        .isEqualTo(ExpenseOutcome.deleted(tombstone));
  }

  @Test // AC-EXP-12
  void deletingADeletedExpenseCountsAsDone() {
    UUID id = createLunch();
    Expense tombstone = expenses.delete(accountId, id, 1).expense();
    Map<String, Object> before = row(id);

    assertThat(expenses.delete(accountId, id, 1)).isEqualTo(ExpenseOutcome.applied(tombstone));

    assertThat(row(id)).isEqualTo(before);
  }

  @Test
  void anotherAccountsExpenseLooksLikeAnUnknownOne() {
    UUID id = createLunch();
    Map<String, Object> before = row(id);
    UUID stranger = newAccount();

    ExpenseOutcome notFound = ExpenseOutcome.rejected(Rejection.NOT_FOUND);
    for (UUID target : List.of(id, UUID.randomUUID())) {
      assertThat(expenses.update(stranger, target, 1, BUS)).isEqualTo(notFound);
      assertThat(expenses.delete(stranger, target, 1)).isEqualTo(notFound);
    }

    assertThat(row(id)).isEqualTo(before);
  }
}
