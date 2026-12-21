package com.cents;

import static org.assertj.core.api.Assertions.assertThat;

import com.cents.shared.ColomboDates;
import java.time.Duration;
import java.time.LocalDate;
import java.time.ZoneId;
import org.junit.jupiter.api.Test;

class MutableClockTest {

  private final MutableClock clock = new MutableClock();

  @Test
  void worksWithColomboDates() {
    clock.set(MutableClock.START.plus(Duration.ofHours(20))); // 01:30 next day in Colombo.

    assertThat(new ColomboDates(clock).today()).isEqualTo(LocalDate.of(2026, 1, 2));
  }

  @Test
  void anotherZoneKeepsTheSameInstant() {
    var utc = clock.withZone(ZoneId.of("UTC"));

    assertThat(utc.instant()).isEqualTo(clock.instant());
    assertThat(utc.getZone()).isEqualTo(ZoneId.of("UTC"));
  }
}
