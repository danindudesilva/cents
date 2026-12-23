package com.cents.budgets;

import static org.assertj.core.api.Assertions.assertThat;

import com.cents.IntegrationTest;
import com.cents.MutableClock;
import java.time.YearMonth;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.jdbc.core.simple.JdbcClient;

/** SPEC §7: logs never contain an amount or an email. */
@ExtendWith(OutputCaptureExtension.class)
class BudgetLogLeakIntegrationTest extends IntegrationTest {

  private static final Logger log = LoggerFactory.getLogger(BudgetLogLeakIntegrationTest.class);

  @Autowired BudgetService budgets;
  @Autowired JdbcClient jdbc;
  @Autowired MutableClock clock;

  @Test
  void changesDoNotLogTheAmountOrEmail(CapturedOutput output) {
    clock.reset();
    UUID accountId = UUID.randomUUID();
    jdbc.sql(
            "INSERT INTO account (id, email, password_hash, created_at) VALUES (?, ?, 'unused', now())")
        .params(accountId, "zebra-" + accountId + "@example.com")
        .update();
    YearMonth month = YearMonth.of(2026, 1);
    BudgetInput valid = new BudgetInput("OTHER", month, 7_654_300, "LKR");
    BudgetInput invalid = new BudgetInput("OTHER", month, 7_654_301, "LKR");

    // The objects are logged too, because a caller could do that by accident.
    log.info("inputs {} {}", valid, invalid);
    log.info("set {}", budgets.set(accountId, 0, valid));
    log.info("rejected {}", budgets.set(accountId, 1, invalid));
    log.info("conflict {}", budgets.set(accountId, 0, valid));

    assertThat(output)
        .contains("status=APPLIED", "status=REJECTED", "status=CONFLICT") // Proves the capture.
        .doesNotContain("zebra", "7654300", "7654301");
  }
}
