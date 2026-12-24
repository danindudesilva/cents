package com.cents.sync;

import com.cents.expenses.Expense;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonValue;
import jakarta.validation.Valid;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.LocalDate;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import tools.jackson.databind.JsonNode;

/** The JSON of {@code POST /v1/sync/push}. Logs must not contain notes or amounts (SPEC §7). */
final class SyncPush {

  private static final int MAX_CHANGES = 100;

  private SyncPush() {}

  record Request(@NotNull @Size(max = MAX_CHANGES) List<@NotNull @Valid Change> changes) {

    /** A second change needs the version the first one produces, so it goes in a later batch. */
    @AssertTrue(message = "Only one change per record is allowed")
    boolean isOneChangePerRecord() {
      if (changes == null) {
        return true;
      }
      Set<List<String>> records = new HashSet<>();
      return changes.stream()
          .filter(c -> c != null && c.entityType() != null && c.recordId() != null)
          .allMatch(c -> records.add(List.of(c.entityType(), c.recordId())));
    }

    @Override
    public String toString() {
      return "Request[REDACTED]";
    }
  }

  /**
   * @param changeId the idempotency key, generated when the change is made
   * @param baseVersion the version the change was based on; null for a create
   * @param payload parsed per change, so a bad one is rejected without failing the batch
   */
  // Without nulls, a new optional field doesn't alter the stored hash of an older change.
  @JsonInclude(JsonInclude.Include.NON_NULL)
  record Change(
      @NotNull UUID changeId,
      @NotBlank String entityType,
      @NotBlank String op,
      @NotBlank String recordId,
      Long baseVersion,
      JsonNode payload) {

    @Override
    public String toString() {
      return "Change[changeId=%s, REDACTED]".formatted(changeId);
    }
  }

  enum Status {
    APPLIED,
    /** A repeat of an applied change. A repeat of any other outcome returns that outcome. */
    DUPLICATE,
    CONFLICT,
    DELETED,
    REJECTED;

    @JsonValue
    String code() {
      return name().toLowerCase(Locale.ROOT);
    }
  }

  record Response(List<Outcome> outcomes) {}

  /**
   * @param version the version the change produced, for applied and duplicate
   * @param reason set only when rejected
   * @param expense the server copy, unless applied or duplicate; absent if the account has none
   */
  @JsonInclude(JsonInclude.Include.NON_NULL)
  record Outcome(UUID changeId, Status outcome, Long version, String reason, ExpenseCopy expense) {}

  record ExpenseCopy(
      UUID id,
      long amountMinor,
      String currency,
      String categoryCode,
      LocalDate date,
      String note,
      long version,
      boolean deleted) {

    static ExpenseCopy of(Expense expense) {
      return new ExpenseCopy(
          expense.id(),
          expense.details().amount().amountMinor(),
          expense.details().amount().currency(),
          expense.details().category().code(),
          expense.details().date(),
          expense.details().note(),
          expense.version(),
          expense.deleted());
    }

    @Override
    public String toString() {
      return "ExpenseCopy[REDACTED]";
    }
  }
}
