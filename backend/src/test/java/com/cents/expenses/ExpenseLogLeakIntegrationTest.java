package com.cents.expenses;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchException;

import com.cents.IntegrationTest;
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
}
