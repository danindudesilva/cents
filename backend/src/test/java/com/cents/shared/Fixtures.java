package com.cents.shared;

import java.nio.file.Path;
import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.json.JsonMapper;

/** The repo-level money/date table shared with mobile (ADR-004). Tests run from backend/. */
record Fixtures(
    List<MoneyCase> money, List<String> categories, List<TodayCase> today, List<MonthCase> months) {

  record MoneyCase(String kind, long amountMinor, String currency, boolean valid) {}

  record TodayCase(Instant instant, LocalDate date) {}

  record MonthCase(YearMonth month, LocalDate start, LocalDate endExclusive) {}

  private static final Path FILE = Path.of("../fixtures/money-date-cases.json");

  static final Fixtures CASES =
      JsonMapper.builder()
          .disable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
          .build()
          .readValue(FILE.toFile(), Fixtures.class);
}
