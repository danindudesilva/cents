package com.cents.sync;

import static com.cents.sync.SyncPushClient.create;
import static com.cents.sync.SyncPushClient.expense;
import static com.cents.sync.SyncPushClient.setBudget;
import static com.cents.sync.SyncPushClient.update;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.cents.IntegrationTest;
import com.cents.MutableClock;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.test.web.servlet.MockMvc;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/** SPEC §7, ADR-003: logs never contain a note, an amount or an email. */
@ExtendWith(OutputCaptureExtension.class)
class SyncPushLogLeakIntegrationTest extends IntegrationTest {

  @Autowired MockMvc mvc;
  @Autowired ObjectMapper mapper;
  @Autowired MutableClock clock;

  @Test
  void aMixedOutcomePushLogsNoNoteAmountOrEmail(CapturedOutput output) throws Exception {
    clock.reset();
    SyncPushClient phone =
        SyncPushClient.signUp(mvc, mapper, "zebra-" + UUID.randomUUID() + "@example.com");
    UUID id = UUID.randomUUID();
    Object valid = expense(7_654_300, "2025-12-31", "zebra-note");
    phone.push(create(id, valid), setBudget("WATER", 0, "2026-01", 7_654_300));

    JsonNode outcomes =
        phone.push(
            update(id, 5, valid),
            setBudget("WATER", 0, "2026-01", 7_654_300),
            setBudget("PHONE", 0, "2026-01", 7_654_301),
            setBudget("INTERNET", 0, "zebra-month", 7_654_300),
            create(UUID.randomUUID(), expense(7_654_301, "2025-12-31", "zebra-note")),
            create(UUID.randomUUID(), expense(7_654_300.5, "2025-12-31", "zebra-note")),
            create(UUID.randomUUID(), expense(7_654_300, "zebra-date", "zebra-note")));
    phone
        .send(List.of(update(id, 1, valid), update(id, 1, valid)))
        .andExpect(status().isBadRequest());
    LoggerFactory.getLogger(getClass()).info("push finished");

    assertThat(outcomes.get(0).get("outcome").asString()).isEqualTo("conflict");
    assertThat(outcomes.get(1).get("outcome").asString()).isEqualTo("conflict");
    for (int i = 2; i < 7; i++) {
      assertThat(outcomes.get(i).get("outcome").asString()).isEqualTo("rejected");
    }
    assertThat(output)
        .contains("push finished") // Proves the capture.
        .doesNotContain("zebra", "7654300", "7654301");
  }
}
