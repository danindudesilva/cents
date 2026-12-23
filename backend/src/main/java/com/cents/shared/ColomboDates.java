package com.cents.shared;

import java.time.Clock;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.ZoneId;
import org.springframework.stereotype.Component;

/** "Today" and month boundaries, always in Asia/Colombo whatever the clock's zone (ADR-004). */
@Component
public class ColomboDates {

  public static final ZoneId COLOMBO = ZoneId.of("Asia/Colombo");

  /** 1 January 4713 BC. Postgres can't store dates much earlier; an insert would fail. */
  public static final LocalDate EARLIEST_STORABLE = LocalDate.of(-4712, 1, 1);

  /** Month M is {@code [M-01, M+1-01)}. */
  public record MonthRange(LocalDate start, LocalDate endExclusive) {

    public boolean contains(LocalDate date) {
      return !date.isBefore(start) && date.isBefore(endExclusive);
    }
  }

  private final Clock clock;

  public ColomboDates(Clock clock) {
    this.clock = clock;
  }

  public LocalDate today() {
    return LocalDate.now(clock.withZone(COLOMBO));
  }

  public static MonthRange monthRange(YearMonth month) {
    return new MonthRange(month.atDay(1), month.plusMonths(1).atDay(1));
  }
}
