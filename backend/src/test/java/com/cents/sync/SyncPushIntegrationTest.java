package com.cents.sync;

import static com.cents.sync.SyncPushClient.change;
import static com.cents.sync.SyncPushClient.clearBudget;
import static com.cents.sync.SyncPushClient.create;
import static com.cents.sync.SyncPushClient.delete;
import static com.cents.sync.SyncPushClient.expense;
import static com.cents.sync.SyncPushClient.setBudget;
import static com.cents.sync.SyncPushClient.update;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.cents.IntegrationTest;
import com.cents.MutableClock;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.web.servlet.MockMvc;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

class SyncPushIntegrationTest extends IntegrationTest {

  private static final Map<String, Object> BUS = expense(10_000, "2025-12-31", "bus");
  private static final Map<String, Object> TRAIN = expense(20_000, "2025-12-30", "train");

  @Autowired MockMvc mvc;
  @Autowired ObjectMapper mapper;
  @Autowired JdbcClient jdbc;
  @Autowired MutableClock clock;

  private SyncPushClient phone;
  private final UUID id = UUID.randomUUID();

  @BeforeEach
  void setUp() throws Exception {
    clock.reset();
    phone = newAccount();
  }

  private SyncPushClient newAccount() throws Exception {
    return SyncPushClient.signUp(mvc, mapper, "user-" + UUID.randomUUID() + "@example.com");
  }

  private int expenses(UUID id) {
    return jdbc.sql("SELECT count(*) FROM expense WHERE id = ?")
        .param(id)
        .query(Integer.class)
        .single();
  }

  private long version(UUID id) {
    return jdbc.sql("SELECT version FROM expense WHERE id = ?")
        .param(id)
        .query(Long.class)
        .single();
  }

  private static List<String> names(JsonNode outcomes) {
    List<String> names = new ArrayList<>();
    outcomes.forEach(outcome -> names.add(outcome.get("outcome").asString()));
    return names;
  }

  private static void assertRejected(JsonNode outcome, String reason) {
    assertThat(outcome.get("outcome").asString()).isEqualTo("rejected");
    assertThat(outcome.get("reason").asString()).isEqualTo(reason);
  }

  // AC-EXP-07

  @Test
  void aResentBatchIsAppliedOnce() throws Exception {
    UUID other = UUID.randomUUID();
    Object[] batch = {create(id, BUS), create(other, TRAIN)};
    assertThat(names(phone.push(batch))).containsExactly("applied", "applied");

    JsonNode retry = phone.push(batch);

    assertThat(names(retry)).containsExactly("duplicate", "duplicate");
    assertThat(retry.get(0).get("version").asLong()).isEqualTo(1);
    assertThat(expenses(id)).isOne();
    assertThat(version(id)).isEqualTo(1);
  }

  @Test
  void parallelRetriesApplyTheChangeOnce() throws Exception {
    phone.push(create(id, BUS));
    Map<String, Object> edit = update(id, 1, TRAIN);
    List<Callable<String>> retries =
        Collections.nCopies(8, () -> names(phone.push(edit)).getFirst());
    List<String> outcomes = new ArrayList<>();
    try (ExecutorService pool = Executors.newFixedThreadPool(8)) {
      for (Future<String> result : pool.invokeAll(retries)) {
        outcomes.add(result.get());
      }
    }

    assertThat(outcomes).containsOnly("applied", "duplicate").containsOnlyOnce("applied");
    assertThat(version(id)).isEqualTo(2);
  }

  /** With the current version, a follow-up edit would overwrite a change this phone never saw. */
  @Test
  void aRetryReturnsTheVersionItsOwnChangeProduced() throws Exception {
    Map<String, Object> create = create(id, BUS);
    phone.push(create);
    phone.push(update(id, 1, TRAIN)); // Another phone.

    JsonNode retry = phone.push(create).get(0);

    assertThat(retry.get("outcome").asString()).isEqualTo("duplicate");
    assertThat(retry.get("version").asLong()).isEqualTo(1);
  }

  // Idempotency keys

  @Test
  void aReusedChangeIdWithAnotherPayloadIsRejected() throws Exception {
    Map<String, Object> create = create(id, BUS);
    phone.push(create);
    Map<String, Object> reused = new HashMap<>(create);
    reused.put("payload", TRAIN);

    assertRejected(phone.push(reused).get(0), "CHANGE_ID_REUSED");

    assertThat(names(phone.push(create))).containsExactly("duplicate");
    assertThat(version(id)).isEqualTo(1);
  }

  @Test
  void theOrderOfJsonKeysDoesNotMatter() throws Exception {
    Map<String, Object> sorted = new TreeMap<>(create(id, new TreeMap<>(BUS)));
    Map<String, Object> reversedPayload = new LinkedHashMap<>();
    new TreeMap<>(BUS).descendingMap().forEach(reversedPayload::put);
    Map<String, Object> reversed = new LinkedHashMap<>();
    new TreeMap<>(sorted).descendingMap().forEach(reversed::put);
    reversed.put("payload", reversedPayload);

    phone.push(sorted);

    assertThat(names(phone.push(reversed))).containsExactly("duplicate");
  }

  /**
   * Absent and null hash alike, so a field added later doesn't break a retry of an older change.
   */
  @Test
  void anAbsentFieldMatchesANullOne() throws Exception {
    Map<String, Object> create = create(id, BUS); // baseVersion is null.
    phone.push(create);
    create.remove("baseVersion");
    assertThat(names(phone.push(create))).containsExactly("duplicate");

    Map<String, Object> hashed =
        mapper.convertValue(
            new SyncPush.Change(UUID.randomUUID(), "expense", "create", "x", null, null),
            Map.class);
    assertThat(hashed).containsOnlyKeys("changeId", "entityType", "op", "recordId");
  }

  @Test
  void aChangeIsNotSavedWithoutItsKey() throws Exception {
    Map<String, Object> create = create(id, BUS);
    jdbc.sql(
            "ALTER TABLE applied_change ADD CONSTRAINT fail_one CHECK (change_id <> '%s')"
                .formatted(create.get("changeId")))
        .update();
    try {
      phone.send(List.of(create)).andExpect(status().isInternalServerError());
    } finally {
      jdbc.sql("ALTER TABLE applied_change DROP CONSTRAINT fail_one").update();
    }
    assertThat(expenses(id)).isZero();

    assertThat(names(phone.push(create))).containsExactly("applied");
  }

  // AC-EXP-10

  @Test
  void aStaleEditOrDeleteConflictsAndReturnsTheServerCopy() throws Exception {
    phone.push(create(id, BUS));
    phone.push(update(id, 1, TRAIN)); // Another phone.

    for (Map<String, Object> stale : List.of(update(id, 1, BUS), delete(id, 1))) {
      for (String attempt : List.of("first", "retry")) {
        JsonNode outcome = phone.push(stale).get(0);

        assertThat(outcome.get("outcome").asString()).as(attempt).isEqualTo("conflict");
        JsonNode copy = outcome.get("expense");
        assertThat(copy.get("id").asString()).isEqualTo(id.toString());
        assertThat(copy.get("amountMinor").asLong()).isEqualTo(20_000);
        assertThat(copy.get("currency").asString()).isEqualTo("LKR");
        assertThat(copy.get("categoryCode").asString()).isEqualTo("TRANSPORT");
        assertThat(copy.get("date").asString()).isEqualTo("2025-12-30");
        assertThat(copy.get("note").asString()).isEqualTo("train");
        assertThat(copy.get("version").asLong()).isEqualTo(2);
        assertThat(copy.get("deleted").asBoolean()).isFalse();
      }
    }
    assertThat(version(id)).isEqualTo(2);
  }

  // AC-EXP-11, AC-EXP-12

  @Test
  void anEditOfADeletedExpenseIsRefusedButADeleteCountsAsDone() throws Exception {
    phone.push(create(id, BUS));
    phone.push(delete(id, 1)); // Another phone.

    Map<String, Object> edit = update(id, 1, TRAIN);
    for (JsonNode outcome : List.of(phone.push(edit).get(0), phone.push(edit).get(0))) {
      assertThat(outcome.get("outcome").asString()).isEqualTo("deleted");
      assertThat(outcome.get("expense").get("deleted").asBoolean()).isTrue();
    }

    assertThat(names(phone.push(delete(id, 1)))).containsExactly("applied");
  }

  // Batches

  @Test
  void aMixedBatchGetsOneOutcomePerChangeInOrder() throws Exception {
    UUID stale = UUID.randomUUID();
    UUID deleted = UUID.randomUUID();
    Map<String, Object> done = create(stale, BUS);
    phone.push(done, create(deleted, BUS));
    phone.push(update(stale, 1, TRAIN), delete(deleted, 1));

    List<Map<String, Object>> batch =
        List.of(
            create(UUID.randomUUID(), expense(0, "2025-12-31", "")),
            update(stale, 1, BUS),
            update(deleted, 1, BUS),
            create(id, BUS));
    JsonNode outcomes = phone.push(batch.toArray());

    assertThat(names(outcomes)).containsExactly("rejected", "conflict", "deleted", "applied");
    for (int i = 0; i < batch.size(); i++) {
      assertThat(outcomes.get(i).get("changeId").asString())
          .isEqualTo(batch.get(i).get("changeId").toString());
    }
    assertThat(names(phone.push(done))).containsExactly("duplicate");
  }

  @Test
  void aBadPayloadIsRejectedWithoutStoppingTheBatch() throws Exception {
    JsonNode outcomes =
        phone.push(
            create(UUID.randomUUID(), expense(100.7, "2025-12-31", "")), // AC-EXP-02
            create(UUID.randomUUID(), expense(100, "yesterday", "")),
            create(UUID.randomUUID(), null),
            change("expense", "create", "not-a-uuid", null, BUS),
            change("expense", "merge", UUID.randomUUID(), 1, BUS),
            change("expense", "update", UUID.randomUUID(), null, BUS),
            change("recipe", "create", UUID.randomUUID(), null, BUS),
            create(id, BUS));

    for (int i = 0; i < 7; i++) {
      assertRejected(outcomes.get(i), "INVALID_CHANGE");
    }
    assertThat(outcomes.get(7).get("outcome").asString()).isEqualTo("applied");
  }

  @Test
  void aDatePostgresCannotStoreIsRejectedWithoutStoppingTheBatch() throws Exception {
    JsonNode outcomes =
        phone.push(
            create(UUID.randomUUID(), expense(100, "-5000-01-01", "")),
            create(UUID.randomUUID(), expense(100, "-4712-01-01", "")), // 4713 BC
            create(id, BUS));

    assertRejected(outcomes.get(0), "INVALID_DATE");
    assertThat(names(outcomes)).containsExactly("rejected", "applied", "applied");
  }

  /** E16: the phone restores the expense from the server copy. */
  @Test
  void aRejectedEditReturnsTheServerCopy() throws Exception {
    phone.push(create(id, BUS));
    Map<String, Object> edit = update(id, 1, expense(0, "2025-12-31", ""));

    for (JsonNode outcome : List.of(phone.push(edit).get(0), phone.push(edit).get(0))) {
      assertRejected(outcome, "INVALID_AMOUNT");
      assertThat(outcome.get("expense").get("amountMinor").asLong()).isEqualTo(10_000);
    }
  }

  @Test
  void anotherAccountsExpenseIsNeitherChangedNorReturned() throws Exception {
    phone.push(create(id, BUS));

    JsonNode outcomes = newAccount().push(update(id, 1, TRAIN));

    assertRejected(outcomes.get(0), "NOT_FOUND");
    assertThat(outcomes.get(0).has("expense")).isFalse();
    assertThat(version(id)).isEqualTo(1);
  }

  // AC-BUD-07. The clock is in January 2026.

  @Test
  void aResentBudgetChangeIsAppliedOnce() throws Exception {
    Map<String, Object> set = setBudget("WATER", 0, "2026-01", 50_000);
    Map<String, Object> clear = clearBudget("WATER", 1, "2026-01");
    assertThat(names(phone.push(set))).containsExactly("applied");
    assertThat(names(phone.push(clear))).containsExactly("applied");

    JsonNode setRetry = phone.push(set).get(0);
    JsonNode clearRetry = phone.push(clear).get(0);

    assertThat(setRetry.get("outcome").asString()).isEqualTo("duplicate");
    assertThat(setRetry.get("version").asLong()).isEqualTo(1);
    assertThat(clearRetry.get("outcome").asString()).isEqualTo("duplicate");
    assertThat(clearRetry.get("version").asLong()).isEqualTo(2);
    assertThat(budgetCopy("WATER").get("amountMinor").isNull()).isTrue(); // Still cleared.
  }

  @Test
  void aStaleBudgetEditConflictsAndReturnsTheServerCopy() throws Exception {
    phone.push(setBudget("WATER", 0, "2026-01", 50_000)); // Another phone.

    for (Map<String, Object> stale :
        List.of(setBudget("WATER", 0, "2026-01", 70_000), clearBudget("WATER", 0, "2026-01"))) {
      for (JsonNode outcome : List.of(phone.push(stale).get(0), phone.push(stale).get(0))) {
        assertThat(outcome.get("outcome").asString()).isEqualTo("conflict");
        assertThat(outcome.has("expense")).isFalse();
        JsonNode copy = outcome.get("budget");
        assertThat(copy.get("categoryCode").asString()).isEqualTo("WATER");
        assertThat(copy.get("effectiveMonth").asString()).isEqualTo("2026-01");
        assertThat(copy.get("amountMinor").asLong()).isEqualTo(50_000);
        assertThat(copy.get("currency").asString()).isEqualTo("LKR");
        assertThat(copy.get("version").asLong()).isEqualTo(1);
      }
    }
  }

  /**
   * A change on a version the server never issued always conflicts, so it shows the server copy.
   */
  private JsonNode budgetCopy(String category) throws Exception {
    return phone.push(setBudget(category, 99, "2026-01", 100)).get(0).get("budget");
  }

  @Test
  void oneBatchCanMixExpensesAndBudgets() throws Exception {
    phone.push(setBudget("WATER", 0, "2026-01", 50_000));

    JsonNode outcomes =
        phone.push(
            create(id, BUS),
            setBudget("WATER", 0, "2026-01", 70_000),
            update(UUID.randomUUID(), 1, TRAIN),
            setBudget("PHONE", 0, "2026-01", 70_000));

    assertThat(names(outcomes)).containsExactly("applied", "conflict", "rejected", "applied");
  }

  @Test
  void anInvalidBudgetChangeIsRejectedWithoutStoppingTheBatch() throws Exception {
    Map<String, Object> noVersion = setBudget("INTERNET", 0, "2026-01", 100);
    noVersion.remove("baseVersion");

    JsonNode outcomes =
        phone.push(
            setBudget("FOOD_GROCERIES", 0, "-5000-01", 100), // Postgres can't store it.
            setBudget("TRANSPORT", 0, "2026-01", 0),
            setBudget("PETS", 0, "2026-01", 100),
            setBudget("PHONE", 0, "2026-01", 100.7),
            setBudget("ELECTRICITY", 0, "January", 100),
            change("budget", "set", "MEDICINE", 0, Map.of("effectiveMonth", "2026-01")),
            change("budget", "create", "EDUCATION", 0, Map.of("effectiveMonth", "2026-01")),
            change("budget", "clear", "OTHER", 0, null),
            noVersion,
            setBudget("WATER", 0, "2026-01", 50_000));

    assertRejected(outcomes.get(0), "INVALID_MONTH");
    assertRejected(outcomes.get(1), "INVALID_AMOUNT");
    assertRejected(outcomes.get(2), "INVALID_CATEGORY");
    for (int i = 3; i < 9; i++) {
      assertRejected(outcomes.get(i), "INVALID_CHANGE");
    }
    assertThat(outcomes.get(9).get("outcome").asString()).isEqualTo("applied");
  }

  /** E16: the phone restores the budget from the server copy. */
  @Test
  void aRejectedBudgetEditReturnsTheServerCopy() throws Exception {
    phone.push(setBudget("WATER", 0, "2026-01", 50_000));

    JsonNode outcome = phone.push(setBudget("WATER", 1, "2026-01", 0)).get(0);

    assertRejected(outcome, "INVALID_AMOUNT");
    assertThat(outcome.get("budget").get("amountMinor").asLong()).isEqualTo(50_000);
  }

  // Requests that break the contract

  /** A category's months share one version, so the second change needs the first one's outcome. */
  @Test
  void twoMonthsOfOneCategoryAreABadRequest() throws Exception {
    phone
        .send(
            List.of(
                setBudget("WATER", 0, "2025-12", 50_000), setBudget("WATER", 1, "2026-01", 70_000)))
        .andExpect(status().isBadRequest());

    assertThat(budgetCopy("WATER")).isNull();
  }

  @Test
  void twoChangesForOneRecordAreABadRequest() throws Exception {
    phone.send(List.of(create(id, BUS), update(id, 1, TRAIN))).andExpect(status().isBadRequest());

    assertThat(expenses(id)).isZero();
  }

  @ParameterizedTest
  @ValueSource(strings = {"changeId", "entityType", "op", "recordId"})
  void aChangeWithoutAnEnvelopeFieldIsABadRequest(String field) throws Exception {
    Map<String, Object> change = create(UUID.randomUUID(), BUS);
    change.remove(field);

    phone.send(List.of(create(id, BUS), change)).andExpect(status().isBadRequest());

    assertThat(expenses(id)).isZero();
  }

  @Test
  void aMalformedBaseVersionIsABadRequest() throws Exception {
    Map<String, Object> change = update(UUID.randomUUID(), 1, BUS);
    change.put("baseVersion", 1.5);

    phone.send(List.of(create(id, BUS), change)).andExpect(status().isBadRequest());

    assertThat(expenses(id)).isZero();
  }

  @Test
  void aBatchHoldsAtMost100Changes() throws Exception {
    List<Map<String, Object>> changes = new ArrayList<>();
    for (int i = 0; i < 100; i++) {
      changes.add(create(UUID.randomUUID(), BUS));
    }
    phone.send(changes).andExpect(status().isOk());

    changes.add(create(id, BUS));
    phone.send(changes).andExpect(status().isBadRequest());
  }

  @Test
  void aPushNeedsAValidToken() throws Exception {
    new SyncPushClient(mvc, mapper, "invalid")
        .send(List.of(create(id, BUS)))
        .andExpect(status().isUnauthorized());
  }
}
