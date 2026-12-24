package com.cents.sync;

import static com.cents.sync.SyncPushClient.clearBudget;
import static com.cents.sync.SyncPushClient.create;
import static com.cents.sync.SyncPushClient.delete;
import static com.cents.sync.SyncPushClient.expense;
import static com.cents.sync.SyncPushClient.setBudget;
import static com.cents.sync.SyncPushClient.update;
import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.cents.IntegrationTest;
import com.cents.MutableClock;
import com.cents.auth.JwtService;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

class SyncPullIntegrationTest extends IntegrationTest {

  private static final Map<String, Object> BUS = expense(10_000, "2025-12-31", "bus");
  private static final Map<String, Object> TRAIN = expense(20_000, "2025-12-30", "train");

  @Autowired MockMvc mvc;
  @Autowired ObjectMapper mapper;
  @Autowired JdbcClient jdbc;
  @Autowired MutableClock clock;
  @Autowired JwtDecoder jwtDecoder;
  @Autowired TransactionTemplate transactions;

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

  private static List<String> ids(JsonNode page) {
    List<String> ids = new ArrayList<>();
    page.get("expenses").forEach(expense -> ids.add(expense.get("id").asString()));
    return ids;
  }

  private static List<String> categories(JsonNode page) {
    List<String> categories = new ArrayList<>();
    page.get("budgets").forEach(budget -> categories.add(budget.get("categoryCode").asString()));
    return categories;
  }

  /**
   * Inserts {@code count} rows directly, because pushing them is slow. Every 10th is a budget, in a
   * month of its own, and the rest are expenses.
   */
  private void insertRows(int count) {
    UUID accountId = JwtService.accountId(jwtDecoder.decode(phone.accessToken()));
    jdbc.sql(
            """
            INSERT INTO expense (id, account_id, category_code, amount_minor, currency,
                                 expense_date, version, server_seq)
            SELECT gen_random_uuid(), ?, 'TRANSPORT', 10000, 'LKR', '2025-12-31', 1, n
            FROM generate_series(1, ?) n WHERE n % 10 <> 0
            """)
        .params(accountId, count)
        .update();
    jdbc.sql(
            """
            INSERT INTO budget (account_id, category_code, effective_month, amount_minor, currency,
                                version, server_seq)
            SELECT ?, 'WATER', date '1900-01-01' + n * interval '1 month', 10000, 'LKR', n, n
            FROM generate_series(1, ?) n WHERE n % 10 = 0
            """)
        .params(accountId, count)
        .update();
  }

  // AC-EXP-06, AC-AUTH-04, AC-SET-05: the server's part

  @Test
  void aPullWithoutACursorReturnsEverythingPushed() throws Exception {
    phone.push(create(id, BUS), setBudget("WATER", 0, "2026-01", 500_000));

    JsonNode page = phone.pull(null);

    assertThat(ids(page)).containsExactly(id.toString());
    JsonNode expense = page.get("expenses").get(0);
    assertThat(expense.get("amountMinor").asLong()).isEqualTo(10_000);
    assertThat(expense.get("currency").asString()).isEqualTo("LKR");
    assertThat(expense.get("categoryCode").asString()).isEqualTo("TRANSPORT");
    assertThat(expense.get("date").asString()).isEqualTo("2025-12-31");
    assertThat(expense.get("note").asString()).isEqualTo("bus");
    assertThat(expense.get("version").asLong()).isEqualTo(1);
    assertThat(expense.get("deleted").asBoolean()).isFalse();
    assertThat(categories(page)).containsExactly("WATER");
    JsonNode budget = page.get("budgets").get(0);
    assertThat(budget.get("effectiveMonth").asString()).isEqualTo("2026-01");
    assertThat(budget.get("amountMinor").asLong()).isEqualTo(500_000);
    assertThat(budget.get("version").asLong()).isEqualTo(1);
    assertThat(page.get("hasMore").asBoolean()).isFalse();
  }

  @Test
  void anOldCursorReturnsOnlyLaterChangesInTheirLatestState() throws Exception {
    UUID untouched = UUID.randomUUID();
    phone.push(create(id, BUS), create(untouched, BUS), setBudget("WATER", 0, "2026-01", 500_000));
    long cursor = phone.pull(null).get("cursor").asLong();
    phone.push(update(id, 1, BUS));
    phone.push(update(id, 2, TRAIN), setBudget("PHONE", 0, "2026-01", 300_000));

    JsonNode page = phone.pull(cursor);

    assertThat(ids(page)).containsExactly(id.toString());
    assertThat(page.get("expenses").get(0).get("note").asString()).isEqualTo("train");
    assertThat(page.get("expenses").get(0).get("version").asLong()).isEqualTo(3);
    assertThat(categories(page)).containsExactly("PHONE");
  }

  // Tombstones

  @Test
  void aDeletedExpenseIsReturnedAsATombstoneWithoutItsNote() throws Exception {
    phone.push(create(id, BUS));
    long cursor = phone.pull(null).get("cursor").asLong();
    phone.push(delete(id, 1));

    JsonNode page = phone.pull(cursor);

    assertThat(ids(page)).containsExactly(id.toString());
    assertThat(page.get("expenses").get(0).get("deleted").asBoolean()).isTrue();
    assertThat(page.get("expenses").get(0).get("note").asString()).isEmpty();
  }

  @Test
  void aClearedBudgetIsReturnedWithoutAnAmount() throws Exception {
    phone.push(setBudget("WATER", 0, "2026-01", 500_000));
    long cursor = phone.pull(null).get("cursor").asLong();
    phone.push(clearBudget("WATER", 1, "2026-01"));

    JsonNode page = phone.pull(cursor);

    assertThat(categories(page)).containsExactly("WATER");
    assertThat(page.get("budgets").get(0).get("amountMinor").isNull()).isTrue();
    assertThat(page.get("budgets").get(0).get("version").asLong()).isEqualTo(2);
  }

  // Paging

  @Test
  void pagesCoverEveryRowOnceInOrder() throws Exception {
    insertRows(1_100);

    JsonNode first = phone.pull(null);
    JsonNode second = phone.pull(first.get("cursor").asLong());
    JsonNode third = phone.pull(second.get("cursor").asLong());

    assertThat(first.get("cursor").asLong()).isEqualTo(500);
    assertThat(second.get("cursor").asLong()).isEqualTo(1_000);
    assertThat(third.get("cursor").asLong()).isEqualTo(1_100);
    assertThat(List.of(first, second, third))
        .extracting(page -> page.get("hasMore").asBoolean())
        .containsExactly(true, true, false);
    assertThat(List.of(first, second, third))
        .extracting(page -> page.get("budgets").size())
        .containsExactly(50, 50, 10);
    List<String> all = new ArrayList<>(ids(first));
    all.addAll(ids(second));
    all.addAll(ids(third));
    assertThat(all).hasSize(990).doesNotHaveDuplicates();
  }

  @Test
  void aFullLastPageHasNoMore() throws Exception {
    insertRows(500);

    JsonNode page = phone.pull(null);

    assertThat(page.get("expenses").size() + page.get("budgets").size()).isEqualTo(500);
    assertThat(page.get("hasMore").asBoolean()).isFalse();
  }

  @Test
  void anUpToDatePhoneGetsAnEmptyPageAndTheSameCursor() throws Exception {
    assertThat(phone.pull(null).get("cursor").asLong()).isZero();
    phone.push(create(id, BUS));
    long cursor = phone.pull(null).get("cursor").asLong();

    JsonNode page = phone.pull(cursor);

    assertThat(page.get("expenses").size() + page.get("budgets").size()).isZero();
    assertThat(page.get("cursor").asLong()).isEqualTo(cursor);
    assertThat(page.get("hasMore").asBoolean()).isFalse();
  }

  /** The table lock holds the pull between its two reads, while a push commits. */
  @Test
  void aPushBetweenThePullsTwoReadsIsNotSkipped() throws Exception {
    JsonNode page;
    try (ExecutorService pool = Executors.newSingleThreadExecutor()) {
      Future<JsonNode> pull =
          transactions.execute(tx -> {
            jdbc.sql("LOCK TABLE budget IN ACCESS EXCLUSIVE MODE").update();
            Future<JsonNode> started = pool.submit(() -> phone.pull(null));
            await().until(this::aReadOfBudgetsIsWaiting);
            insertRows(10); // Expenses 1 to 9, then budget 10.
            return started;
          });
      page = pull.get();
    }

    // Without one snapshot, the page has budget 10 but no expenses, and the cursor skips them.
    JsonNode next = phone.pull(page.get("cursor").asLong());
    assertThat(ids(page).size() + ids(next).size()).isEqualTo(9);
  }

  private boolean aReadOfBudgetsIsWaiting() {
    return jdbc.sql(
            "SELECT count(*) > 0 FROM pg_locks WHERE relation = 'budget'::regclass AND NOT granted")
        .query(Boolean.class)
        .single();
  }

  // Access

  @Test
  void anotherAccountsRowsAreNeverReturned() throws Exception {
    phone.push(create(id, BUS), setBudget("WATER", 0, "2026-01", 500_000));

    JsonNode page = newAccount().pull(null);

    assertThat(page.get("expenses").size() + page.get("budgets").size()).isZero();
  }

  @ParameterizedTest
  @ValueSource(strings = {"-1", "abc", "1.5", "9223372036854775808"})
  void aBadCursorIsABadRequest(String cursor) throws Exception {
    phone.requestPull(cursor).andExpect(status().isBadRequest());
  }

  @Test
  void aPullNeedsAValidToken() throws Exception {
    mvc.perform(get("/v1/sync/pull").header("X-Cents-Client-Version", "1.0.0"))
        .andExpect(status().isUnauthorized());
  }
}
