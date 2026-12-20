package com.cents.config;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import org.junit.jupiter.api.Test;

class ClockConfigTest {

  private final Clock clock = new ClockConfig().clock();

  @Test
  void usesColomboZone() {
    assertThat(clock.getZone()).isEqualTo(ZoneId.of("Asia/Colombo"));
  }

  @Test
  void followsRealTime() throws InterruptedException {
    Instant first = clock.instant();
    Thread.sleep(Duration.ofMillis(5));

    assertThat(clock.instant()).isAfter(first);
  }
}
