package com.cents.expenses;

import static org.assertj.core.api.Assertions.assertThat;

import com.cents.expenses.ExpenseOutcome.Rejection;
import com.cents.shared.CategoryCode;
import com.cents.shared.ColomboDates;
import com.cents.shared.Money;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;

class ExpenseValidatorTest {

  private static final LocalDate TODAY = LocalDate.of(2026, 12, 23);

  private static ExpenseValidator.Result validate(
      long amountMinor, String currency, String category, LocalDate date, String note) {
    return ExpenseValidator.validate(
        new ExpenseInput(amountMinor, currency, category, date, note), TODAY);
  }

  private static ExpenseValidator.Result validateNote(String note) {
    return validate(100, "LKR", "TRANSPORT", TODAY, note);
  }

  @ParameterizedTest // AC-EXP-01
  @ValueSource(longs = {100, 1_250_000, 1_000_000_000})
  void acceptsWholeRupeesInRange(long amountMinor) {
    ExpenseValidator.Result result = validate(amountMinor, "LKR", "TRANSPORT", TODAY, "bus");

    assertThat(result.rejection()).isNull();
    assertThat(result.details())
        .isEqualTo(
            new ExpenseDetails(
                Money.expenseAmount(amountMinor, "LKR"), CategoryCode.TRANSPORT, TODAY, "bus"));
  }

  @ParameterizedTest // AC-EXP-02
  @ValueSource(longs = {0, -100, 99, 150, 1_000_000_100})
  void rejectsAnInvalidAmount(long amountMinor) {
    assertThat(validate(amountMinor, "LKR", "TRANSPORT", TODAY, "").rejection())
        .isEqualTo(Rejection.INVALID_AMOUNT);
  }

  @ParameterizedTest // AC-EXP-02
  @NullSource
  @ValueSource(strings = {"USD", ""})
  void rejectsAnotherCurrency(String currency) {
    assertThat(validate(100, currency, "TRANSPORT", TODAY, "").rejection())
        .isEqualTo(Rejection.INVALID_AMOUNT);
  }

  @ParameterizedTest // AC-EXP-04
  @NullSource
  @ValueSource(strings = {"", "Transport", "RENT"})
  void rejectsAMissingOrUnknownCategory(String category) {
    assertThat(validate(100, "LKR", category, TODAY, "").rejection())
        .isEqualTo(Rejection.INVALID_CATEGORY);
  }

  /** AC-EXP-03 with one day of tolerance for fast phone clocks (ADR-004). */
  @ParameterizedTest
  @CsvSource({
    // Colombo's midnight is 18:30 UTC.
    "2026-12-23T18:29:59Z, 2026-12-23, true",
    "2026-12-23T18:29:59Z, 2026-12-24, true",
    "2026-12-23T18:29:59Z, 2026-12-25, false",
    "2026-12-23T18:30:00Z, 2026-12-25, true",
    "2026-12-23T18:30:00Z, 2026-12-26, false",
    "2026-12-23T18:30:00Z, 1999-01-01, true",
  })
  void acceptsDatesUpToTomorrowInColombo(Instant now, LocalDate date, boolean accepted) {
    LocalDate today = new ColomboDates(Clock.fixed(now, ZoneOffset.UTC)).today();

    ExpenseValidator.Result result =
        ExpenseValidator.validate(new ExpenseInput(100, "LKR", "TRANSPORT", date, ""), today);

    assertThat(result.rejection()).isEqualTo(accepted ? null : Rejection.INVALID_DATE);
  }

  /** Postgres can't store a date much before 4713 BC, which is ISO year -4712. */
  @Test
  void rejectsADateTooEarlyToStore() {
    LocalDate earliest = LocalDate.of(-4712, 1, 1);

    assertThat(validate(100, "LKR", "TRANSPORT", earliest, "").rejection()).isNull();
    assertThat(validate(100, "LKR", "TRANSPORT", earliest.minusDays(1), "").rejection())
        .isEqualTo(Rejection.INVALID_DATE);
    assertThat(validate(100, "LKR", "TRANSPORT", LocalDate.MIN, "").rejection())
        .isEqualTo(Rejection.INVALID_DATE);
  }

  @Test
  void rejectsAMissingDate() {
    assertThat(validate(100, "LKR", "TRANSPORT", null, "").rejection())
        .isEqualTo(Rejection.INVALID_DATE);
  }

  @Test // AC-EXP-05
  void trimsTheNote() {
    assertThat(validateNote("  lunch with Amma  ").details().note()).isEqualTo("lunch with Amma");
  }

  @ParameterizedTest // AC-EXP-05
  @NullSource
  @ValueSource(strings = {"", "   "})
  void aBlankOrMissingNoteIsEmpty(String note) {
    assertThat(validateNote(note).details().note()).isEmpty();
  }

  @Test
  void dropsNulCharactersFromTheNote() {
    assertThat(validateNote("lun\0ch \0").details().note()).isEqualTo("lunch");
  }

  @Test // AC-EXP-05
  void theNoteLimitAppliesAfterTrimming() {
    assertThat(validateNote("  " + "x".repeat(200) + "  ").details().note()).hasSize(200);
    assertThat(validateNote("x".repeat(201)).rejection()).isEqualTo(Rejection.NOTE_TOO_LONG);
  }
}
