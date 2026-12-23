package com.cents.expenses;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchException;

import com.cents.IntegrationTest;
import java.time.LocalDate;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.jdbc.core.simple.JdbcClient;

/** SPEC §7: logs never contain a note, an amount or an email. */
@ExtendWith(OutputCaptureExtension.class)
class ExpenseLogLeakIntegrationTest extends IntegrationTest {

  private static final Logger log = LoggerFactory.getLogger(ExpenseLogLeakIntegrationTest.class);

  @Autowired ExpenseService expenses;
  @Autowired JdbcClient jdbc;

  /** By default Postgres repeats the whole failing row in the error detail. */
  @Test
  void aLoggedConstraintErrorDoesNotRepeatTheRow(CapturedOutput output) {
    Exception error =
        catchException(() ->
            jdbc.sql(
                    """
                    INSERT INTO expense (id, account_id, category_code, amount_minor, currency,
                                         expense_date, note, version, server_seq)
                    VALUES (?, ?, 'OTHER', ?, 'LKR', '2026-01-01', ?, 1, 1)
                    """)
                .params(UUID.randomUUID(), UUID.randomUUID(), -7_654_300L, "zebra-note")
                .update());

    log.error("Unexpected error", error);

    assertThat(output)
        .contains("expense_amount_minor_check") // Proves the constraint error was captured.
        .doesNotContain("zebra-note", "7654300");
  }

  @Test
  void changesDoNotLogTheNoteAmountOrEmail(CapturedOutput output) {
    UUID accountId = UUID.randomUUID();
    jdbc.sql(
            "INSERT INTO account (id, email, password_hash, created_at) VALUES (?, ?, 'unused', now())")
        .params(accountId, "zebra-" + accountId + "@example.com")
        .update();
    UUID id = UUID.randomUUID();
    LocalDate date = LocalDate.of(2025, 12, 31);
    ExpenseInput valid = new ExpenseInput(7_654_300, "LKR", "OTHER", date, "zebra-note");
    ExpenseInput invalid = new ExpenseInput(7_654_301, "LKR", "OTHER", date, "zebra-note");

    // The objects are logged too, because a caller could do that by accident.
    log.info("inputs {} {}", valid, invalid);
    log.info("created {}", expenses.create(accountId, id, valid));
    log.info("updated {}", expenses.update(accountId, id, 1, valid));
    log.info("rejected {}", expenses.update(accountId, id, 2, invalid));
    log.info("conflict {}", expenses.update(accountId, id, 1, valid));

    assertThat(output)
        .contains("status=APPLIED", "status=REJECTED", "status=CONFLICT") // Proves the capture.
        .doesNotContain("zebra", "7654300", "7654301");
  }
}
