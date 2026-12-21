package com.cents.shared;

import static org.assertj.core.api.Assertions.assertThat;

import com.cents.shared.ColomboDates.MonthRange;
import com.cents.shared.Fixtures.MonthCase;
import com.cents.shared.Fixtures.TodayCase;
import java.time.Clock;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.ZoneOffset;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;

class ColomboDatesTest {

  static Stream<TodayCase> todayCases() {
    return Fixtures.CASES.today().stream();
  }

  static Stream<MonthCase> monthCases() {
    return Fixtures.CASES.months().stream();
  }

  @ParameterizedTest
  @MethodSource("todayCases")
  void todayIsInColomboWhateverTheClockZone(TodayCase c) {
    // A UTC clock proves the zone comes from ColomboDates, not from the clock.
    ColomboDates dates = new ColomboDates(Clock.fixed(c.instant(), ZoneOffset.UTC));

    assertThat(dates.today()).isEqualTo(c.date());
  }

  @ParameterizedTest
  @MethodSource("monthCases")
  void monthIsHalfOpenFromTheFirst(MonthCase c) {
    MonthRange range = ColomboDates.monthRange(c.month());

    assertThat(range.start()).isEqualTo(c.start());
    assertThat(range.endExclusive()).isEqualTo(c.endExclusive());
  }

  @Test
  void monthContainsItsFirstAndLastDayOnly() {
    MonthRange december = ColomboDates.monthRange(YearMonth.of(2026, 12));

    assertThat(december.contains(LocalDate.of(2026, 11, 30))).isFalse();
    assertThat(december.contains(LocalDate.of(2026, 12, 1))).isTrue();
    assertThat(december.contains(LocalDate.of(2026, 12, 31))).isTrue();
    assertThat(december.contains(LocalDate.of(2027, 1, 1))).isFalse();
  }
}
