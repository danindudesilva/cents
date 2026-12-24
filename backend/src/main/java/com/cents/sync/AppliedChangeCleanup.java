package com.cents.sync;

import java.time.Clock;
import java.time.Duration;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Deletes old idempotency keys, which the server honours for at least 90 days (SPEC §5). */
@Component
class AppliedChangeCleanup {

  private static final Logger log = LoggerFactory.getLogger(AppliedChangeCleanup.class);
  private static final Duration RETENTION = Duration.ofDays(90);

  private final AppliedChangeRepository appliedChanges;
  private final Clock clock;

  AppliedChangeCleanup(AppliedChangeRepository appliedChanges, Clock clock) {
    this.appliedChanges = appliedChanges;
    this.clock = clock;
  }

  /** At 01:30 in Colombo, when few phones sync. A missed run is made up by the next one. */
  @Scheduled(cron = "0 0 20 * * *", zone = "UTC")
  void deleteExpired() {
    int deleted = appliedChanges.deleteOlderThan(clock.instant().minus(RETENTION));
    log.info("Deleted {} expired idempotency keys", deleted);
  }
}
