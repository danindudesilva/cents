package com.cents.sync;

import static com.cents.sync.SyncPushClient.create;
import static com.cents.sync.SyncPushClient.expense;
import static org.assertj.core.api.Assertions.assertThat;

import com.cents.IntegrationTest;
import com.cents.MutableClock;
import java.time.Duration;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.config.CronTask;
import org.springframework.scheduling.config.ScheduledTaskHolder;
import org.springframework.test.web.servlet.MockMvc;
import tools.jackson.databind.ObjectMapper;

/** SPEC §5: the server honours idempotency keys for at least 90 days. */
class AppliedChangeCleanupIntegrationTest extends IntegrationTest {

  @Autowired MockMvc mvc;
  @Autowired ObjectMapper mapper;
  @Autowired JdbcClient jdbc;
  @Autowired MutableClock clock;
  @Autowired AppliedChangeCleanup cleanup;
  @Autowired ScheduledTaskHolder scheduled;

  @BeforeEach
  @AfterEach
  void resetClock() {
    clock.reset();
  }

  private int stored(Map<String, Object> change) {
    return jdbc.sql("SELECT count(*) FROM applied_change WHERE change_id = ?")
        .param(change.get("changeId"))
        .query(Integer.class)
        .single();
  }

  @Test
  void onlyKeysOlderThan90DaysAreDeleted() throws Exception {
    SyncPushClient phone =
        SyncPushClient.signUp(mvc, mapper, "user-" + UUID.randomUUID() + "@example.com");
    UUID id = UUID.randomUUID();
    Map<String, Object> older = create(id, expense(10_000, "2025-12-31", "bus"));
    Map<String, Object> newer = create(UUID.randomUUID(), expense(10_000, "2025-12-31", "train"));
    phone.push(older);
    clock.advance(Duration.ofSeconds(1));
    phone.push(newer);

    clock.advance(Duration.ofDays(90).minusSeconds(1)); // The older key is exactly 90 days old.
    cleanup.deleteExpired();
    assertThat(stored(older)).isOne();

    clock.advance(Duration.ofSeconds(1));
    cleanup.deleteExpired();
    assertThat(stored(older)).isZero();
    assertThat(stored(newer)).isOne();
    assertThat(
            jdbc.sql("SELECT count(*) FROM expense WHERE id = ?")
                .param(id)
                .query(Integer.class)
                .single())
        .isOne();
  }

  @Test
  void theCleanupIsScheduledDaily() {
    assertThat(scheduled.getScheduledTasks())
        .filteredOn(task -> task.toString().contains("AppliedChangeCleanup.deleteExpired"))
        .singleElement()
        .satisfies(task ->
            assertThat(((CronTask) task.getTask()).getExpression()).isEqualTo("0 0 20 * * *"));
  }
}
