package com.cents.budgets;

import static com.cents.shared.CategoryCode.FOOD_GROCERIES;
import static com.cents.shared.CategoryCode.TRANSPORT;
import static org.assertj.core.api.Assertions.assertThat;

import com.cents.IntegrationTest;
import com.cents.MutableClock;
import com.cents.budgets.BudgetOutcome.Rejection;
import com.cents.budgets.BudgetOutcome.Status;
import com.cents.expenses.ExpenseInput;
import com.cents.expenses.ExpenseService;
import com.cents.shared.Money;
import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.support.TransactionTemplate;

class BudgetServiceIntegrationTest extends IntegrationTest {

  private static final YearMonth JAN = YearMonth.of(2026, 1); // MutableClock.START in Colombo.
  private static final YearMonth FEB = JAN.plusMonths(1);
  private static final YearMonth MAR = JAN.plusMonths(2);
  private static final Instant MID_FEB = Instant.parse("2026-02-15T06:00:00Z");
  private static final Instant MID_MAR = Instant.parse("2026-03-15T06:00:00Z");

  @Autowired BudgetService budgets;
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

  private static Money lkr(long amountMinor) {
    return new Money(amountMinor, "LKR");
  }

  private BudgetOutcome setFood(long baseVersion, YearMonth month, long amountMinor) {
    return budgets.set(
        accountId, baseVersion, new BudgetInput("FOOD_GROCERIES", month, amountMinor, "LKR"));
  }

  private BudgetOutcome clearFood(long baseVersion, YearMonth month) {
    return budgets.clear(accountId, baseVersion, "FOOD_GROCERIES", month);
  }

  private void assertFood(YearMonth month, long amountMinor) {
    assertThat(budgets.find(accountId, FOOD_GROCERIES, month)).contains(lkr(amountMinor));
  }

  private void assertNoFood(YearMonth month) {
    assertThat(budgets.find(accountId, FOOD_GROCERIES, month)).isEmpty();
  }

  private List<Map<String, Object>> rows() {
    return jdbc.sql("SELECT * FROM budget WHERE account_id = ? ORDER BY effective_month")
        .param(accountId)
        .query()
        .listOfRows();
  }

  @Test // AC-BUD-01
  void aSetBudgetAppliesToThisMonthAndEveryLaterOne() {
    BudgetOutcome outcome = setFood(0, JAN, 5_000_000);

    assertThat(outcome)
        .isEqualTo(
            BudgetOutcome.applied(
                new Budget(accountId, FOOD_GROCERIES, JAN, lkr(5_000_000), 1, 1)));
    assertFood(JAN, 5_000_000);
    assertFood(FEB, 5_000_000);
    assertFood(JAN.plusYears(5), 5_000_000);
    assertThat(budgets.find(accountId, TRANSPORT, JAN)).isEmpty();
    assertThat(rows())
        .singleElement()
        .satisfies(row ->
            assertThat(row)
                .containsEntry("category_code", "FOOD_GROCERIES")
                .containsEntry("effective_month", java.sql.Date.valueOf(JAN.atDay(1)))
                .containsEntry("amount_minor", 5_000_000L)
                .containsEntry("currency", "LKR")
                .containsEntry("version", 1L)
                .containsEntry("server_seq", 1L));
  }

  @Test // AC-BUD-01
  void aSecondSetInTheSameMonthReplacesTheRow() {
    setFood(0, JAN, 5_000_000);

    BudgetOutcome outcome = setFood(1, JAN, 6_000_000);

    assertThat(outcome.status()).isEqualTo(Status.APPLIED);
    assertThat(outcome.budget().version()).isEqualTo(2);
    assertThat(outcome.budget().serverSeq()).isGreaterThan(1);
    assertFood(JAN, 6_000_000);
    assertThat(rows()).hasSize(1);
  }

  @ParameterizedTest // AC-BUD-01
  @ValueSource(longs = {100, 1_000_000_000})
  void theSmallestAndLargestAmountsAreAccepted(long amountMinor) {
    assertThat(setFood(0, JAN, amountMinor).status()).isEqualTo(Status.APPLIED);
    assertFood(JAN, amountMinor);
  }

  @ParameterizedTest // AC-BUD-01
  @ValueSource(longs = {-100, 0, 150, 1_000_000_100})
  void anInvalidAmountIsRejectedAndSavesNothing(long amountMinor) {
    assertThat(setFood(0, JAN, amountMinor))
        .isEqualTo(BudgetOutcome.rejected(Rejection.INVALID_AMOUNT));
    assertThat(rows()).isEmpty();
  }

  @ParameterizedTest
  @NullSource
  @ValueSource(strings = "USD")
  void aMissingOrForeignCurrencyIsRejected(String currency) {
    BudgetInput input = new BudgetInput("FOOD_GROCERIES", JAN, 5_000_000, currency);

    assertThat(budgets.set(accountId, 0, input))
        .isEqualTo(BudgetOutcome.rejected(Rejection.INVALID_AMOUNT));
    assertThat(rows()).isEmpty();
  }

  @Test
  void anUnknownCategoryIsRejected() {
    BudgetOutcome rejected = BudgetOutcome.rejected(Rejection.INVALID_CATEGORY);

    assertThat(budgets.set(accountId, 0, new BudgetInput("PETS", JAN, 100, "LKR")))
        .isEqualTo(rejected);
    assertThat(budgets.clear(accountId, 0, "PETS", JAN)).isEqualTo(rejected);
    assertThat(rows()).isEmpty();
  }

  @Test // AC-BUD-02
  void aChangeLeavesEarlierMonthsAlone() {
    setFood(0, JAN, 5_000_000);
    clock.set(MID_MAR);

    BudgetOutcome outcome = setFood(1, MAR, 7_000_000);

    assertThat(outcome.budget().version()).isEqualTo(2); // Carried on from January's row.
    assertNoFood(JAN.minusMonths(1));
    assertFood(JAN, 5_000_000);
    assertFood(FEB, 5_000_000);
    assertFood(MAR, 7_000_000);
    assertThat(rows()).hasSize(2);
  }

  @Test // AC-BUD-02
  void aMonthBeforeTheLatestChangeIsRejected() {
    clock.set(MID_FEB);
    setFood(0, FEB, 5_000_000);
    List<Map<String, Object>> before = rows();

    BudgetOutcome rejected = BudgetOutcome.rejected(Rejection.INVALID_MONTH);
    assertThat(setFood(1, JAN, 6_000_000)).isEqualTo(rejected);
    assertThat(clearFood(1, JAN)).isEqualTo(rejected);

    assertThat(rows()).isEqualTo(before);
  }

  /** Postgres can't store a date much before 4713 BC, which is ISO year -4712. */
  @Test
  void aMonthTooEarlyToStoreIsRejected() {
    YearMonth earliest = YearMonth.of(-4712, 1);
    BudgetOutcome rejected = BudgetOutcome.rejected(Rejection.INVALID_MONTH);

    assertThat(setFood(0, earliest.minusMonths(1), 100)).isEqualTo(rejected);
    assertThat(clearFood(0, earliest.minusMonths(1))).isEqualTo(rejected);
    assertThat(setFood(0, earliest, 100).status()).isEqualTo(Status.APPLIED);
    assertFood(earliest, 100);
  }

  @Test // AC-BUD-03
  void clearingAppliesFromThisMonthOn() {
    setFood(0, JAN, 5_000_000);
    clock.set(MID_FEB);

    BudgetOutcome outcome = clearFood(1, FEB);

    assertThat(outcome.status()).isEqualTo(Status.APPLIED);
    assertThat(outcome.budget().amount()).isNull();
    assertThat(outcome.budget().version()).isEqualTo(2);
    assertFood(JAN, 5_000_000);
    assertNoFood(FEB);
    assertNoFood(MAR);
    assertThat(rows().getLast())
        .containsEntry("amount_minor", null)
        .containsEntry("currency", null);
  }

  @Test // AC-BUD-03
  void aClearedBudgetCanBeSetAgain() {
    setFood(0, JAN, 5_000_000);
    clearFood(1, JAN);

    assertThat(setFood(2, JAN, 6_000_000).budget().version()).isEqualTo(3);
    assertFood(JAN, 6_000_000);
  }

  /** Like deleting a deleted expense (SPEC §5), whatever the version. */
  @Test // AC-BUD-03
  void clearingAClearedBudgetCountsAsDone() {
    setFood(0, JAN, 5_000_000);
    Budget cleared = clearFood(1, JAN).budget();
    List<Map<String, Object>> before = rows();

    assertThat(clearFood(1, JAN)).isEqualTo(BudgetOutcome.applied(cleared));
    assertThat(clearFood(2, JAN)).isEqualTo(BudgetOutcome.applied(cleared));

    assertThat(rows()).isEqualTo(before);
  }

  /** Not done: the budget is still in force in the months before the server's clear. */
  @Test // AC-BUD-03, AC-BUD-07
  void clearingAMonthBeforeTheClearedOneConflicts() {
    setFood(0, JAN, 5_000_000);
    clock.set(MID_FEB);
    Budget cleared = clearFood(1, FEB).budget();

    assertThat(clearFood(1, JAN)).isEqualTo(BudgetOutcome.conflict(cleared));
    assertFood(JAN, 5_000_000);
  }

  @Test // AC-BUD-03
  void clearingABudgetThatWasNeverSetIsApplied() {
    assertThat(clearFood(0, JAN).status()).isEqualTo(Status.APPLIED);
    assertNoFood(JAN);
  }

  @Test // AC-BUD-07
  void aStaleSetOrClearConflictsAndReturnsTheServerCopy() {
    setFood(0, JAN, 5_000_000);
    Budget serverCopy = setFood(1, JAN, 6_000_000).budget();
    List<Map<String, Object>> before = rows();

    BudgetOutcome conflict = BudgetOutcome.conflict(serverCopy);
    assertThat(setFood(1, JAN, 7_000_000)).isEqualTo(conflict);
    assertThat(clearFood(1, JAN)).isEqualTo(conflict);
    // The user learns about the other change, not that this one was invalid.
    assertThat(setFood(1, JAN, 0)).isEqualTo(conflict);

    assertThat(rows()).isEqualTo(before);
  }

  /** Versions must not restart in a new month, or this edit of January's version 1 would pass. */
  @Test // AC-BUD-07
  void aStaleEditConflictsAcrossAMonthChange() {
    setFood(0, JAN, 5_000_000);
    clock.set(MID_FEB);
    Budget serverCopy = setFood(1, FEB, 6_000_000).budget();

    assertThat(setFood(1, FEB, 7_000_000)).isEqualTo(BudgetOutcome.conflict(serverCopy));
    assertFood(FEB, 6_000_000);
  }

  @Test // AC-BUD-07
  void theSecondOfTwoFirstSetsConflicts() {
    Budget first = setFood(0, JAN, 5_000_000).budget();

    assertThat(setFood(0, JAN, 6_000_000)).isEqualTo(BudgetOutcome.conflict(first));
  }

  @Test
  void aVersionTheServerNeverIssuedConflicts() {
    assertThat(setFood(3, JAN, 5_000_000)).isEqualTo(BudgetOutcome.conflict(null));
    assertThat(rows()).isEmpty();
  }

  @Test // AC-BUD-07
  void onlyOneOfManyParallelSetsOfAVersionIsApplied() throws Exception {
    Callable<Status> set = () -> setFood(0, JAN, 5_000_000).status();
    try (ExecutorService pool = Executors.newFixedThreadPool(8)) {
      List<Future<Status>> results = pool.invokeAll(Collections.nCopies(8, set));

      assertThat(results)
          .extracting(Future::get)
          .containsOnlyOnce(Status.APPLIED)
          .containsOnly(Status.APPLIED, Status.CONFLICT);
    }
    assertThat(rows()).singleElement().satisfies(r -> assertThat(r).containsEntry("version", 1L));
  }

  @Test // AC-BUD-01, AC-BUD-07
  void aChangeSyncedInALaterMonthKeepsTheMonthItWasMadeIn() {
    clock.set(MID_FEB);

    assertThat(setFood(0, JAN, 5_000_000).status()).isEqualTo(Status.APPLIED);
    assertFood(JAN, 5_000_000);
  }

  /** A phone with a slightly fast clock may already be in the next month (ADR-004). */
  @Test
  void nextMonthIsAcceptedOnlyOnTheLastDayOfThisOneInColombo() {
    BudgetOutcome rejected = BudgetOutcome.rejected(Rejection.INVALID_MONTH);

    clock.set(Instant.parse("2026-01-30T18:29:59Z")); // 30 January, 23:59:59 in Colombo.
    assertThat(setFood(0, FEB, 5_000_000)).isEqualTo(rejected);
    assertThat(clearFood(0, FEB)).isEqualTo(rejected);
    assertThat(setFood(0, null, 5_000_000)).isEqualTo(rejected);

    clock.set(Instant.parse("2026-01-30T18:30:00Z")); // 31 January, 00:00 in Colombo.
    assertThat(setFood(0, MAR, 5_000_000)).isEqualTo(rejected);
    assertThat(setFood(0, FEB, 5_000_000).status()).isEqualTo(Status.APPLIED);
  }

  /** Pull uses one cursor for every record type (ADR-002). */
  @Test
  void budgetsAndExpensesShareTheServerSeq() {
    LocalDate today = JAN.atDay(1);
    expenses.create(
        accountId, UUID.randomUUID(), new ExpenseInput(100, "LKR", "TRANSPORT", today, ""));

    assertThat(setFood(0, JAN, 5_000_000).budget().serverSeq()).isEqualTo(2);
  }

  @Test
  void accountsDoNotSeeOrChangeEachOthersBudgets() {
    setFood(0, JAN, 5_000_000);
    UUID other = newAccount();

    assertThat(budgets.find(other, FOOD_GROCERIES, JAN)).isEmpty();
    BudgetInput input = new BudgetInput("FOOD_GROCERIES", JAN, 100, "LKR");
    assertThat(budgets.set(other, 0, input).status()).isEqualTo(Status.APPLIED);

    assertFood(JAN, 5_000_000);
  }

  /** Sync push saves the change and its idempotency key in one transaction (ADR-002). */
  @Test
  void joinsTheCallersTransaction() {
    transactions.executeWithoutResult(tx -> {
      setFood(0, JAN, 5_000_000);
      tx.setRollbackOnly();
    });
    assertThat(rows()).isEmpty();

    transactions.executeWithoutResult(tx -> {
      setFood(0, JAN, 5_000_000);
      // A rejection must not doom the transaction: the caller still has to save its outcome.
      setFood(1, JAN, 0);
    });
    assertThat(rows()).hasSize(1);
  }
}
