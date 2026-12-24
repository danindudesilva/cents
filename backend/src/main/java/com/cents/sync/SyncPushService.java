package com.cents.sync;

import com.cents.budgets.BudgetInput;
import com.cents.budgets.BudgetOutcome;
import com.cents.budgets.BudgetService;
import com.cents.expenses.ExpenseInput;
import com.cents.expenses.ExpenseOutcome;
import com.cents.expenses.ExpenseService;
import com.cents.shared.ServerSeq;
import com.cents.sync.SyncPush.BudgetCopy;
import com.cents.sync.SyncPush.BudgetPayload;
import com.cents.sync.SyncPush.Change;
import com.cents.sync.SyncPush.ExpenseCopy;
import com.cents.sync.SyncPush.Outcome;
import com.cents.sync.SyncPush.Status;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.SerializationFeature;

/** Applies each pushed change exactly once (ADR-002). */
@Service
class SyncPushService {

  private static final String EXPENSE = "expense";
  private static final String BUDGET = "budget";

  /** The change can't be understood: an unknown type or op, or a malformed field. */
  private static final String INVALID_CHANGE = "INVALID_CHANGE";

  private static final String CHANGE_ID_REUSED = "CHANGE_ID_REUSED";

  private record Result(Status status, String reason, Long version) {

    static Result rejected(String reason) {
      return new Result(Status.REJECTED, reason, null);
    }
  }

  private final AppliedChangeRepository appliedChanges;
  private final ExpenseService expenses;
  private final BudgetService budgets;
  private final ServerSeq serverSeq;
  private final TransactionTemplate transactions;
  private final ObjectMapper mapper;
  private final Clock clock;

  SyncPushService(
      AppliedChangeRepository appliedChanges,
      ExpenseService expenses,
      BudgetService budgets,
      ServerSeq serverSeq,
      TransactionTemplate transactions,
      ObjectMapper mapper,
      Clock clock) {
    this.appliedChanges = appliedChanges;
    this.expenses = expenses;
    this.budgets = budgets;
    this.serverSeq = serverSeq;
    this.transactions = transactions;
    this.mapper = mapper;
    this.clock = clock;
  }

  /**
   * One transaction per change. If one fails unexpectedly the request fails, but the changes before
   * it stay, and the phone's retry gets them as duplicates.
   */
  List<Outcome> push(UUID accountId, List<Change> changes) {
    return changes.stream()
        .map(change -> transactions.execute(tx -> applyOnce(accountId, change)))
        .toList();
  }

  private Outcome applyOnce(UUID accountId, Change change) {
    // Locks the account's changes, so a parallel retry waits here and then finds the stored result.
    serverSeq.next(accountId);
    byte[] hash = hash(change);
    Optional<AppliedChange> stored = appliedChanges.find(accountId, change.changeId());
    Result result;
    if (stored.isPresent()) {
      result = repeat(stored.get(), hash);
    } else {
      result = apply(accountId, change);
      appliedChanges.insert(
          accountId,
          change.changeId(),
          new AppliedChange(hash, result.status(), result.reason(), result.version()),
          clock.instant());
    }
    // Read now, not stored: a stored copy would keep the note of an expense deleted later.
    boolean done = result.status() == Status.APPLIED || result.status() == Status.DUPLICATE;
    return new Outcome(
        change.changeId(),
        result.status(),
        result.version(),
        result.reason(),
        done ? null : expenseCopy(accountId, change),
        done ? null : budgetCopy(accountId, change));
  }

  private static Result repeat(AppliedChange stored, byte[] hash) {
    if (!Arrays.equals(stored.payloadHash(), hash)) {
      return Result.rejected(CHANGE_ID_REUSED);
    }
    Status status = stored.status() == Status.APPLIED ? Status.DUPLICATE : stored.status();
    return new Result(status, stored.reason(), stored.version());
  }

  private Result apply(UUID accountId, Change change) {
    return switch (change.entityType()) {
      case EXPENSE -> applyExpense(accountId, change);
      case BUDGET -> applyBudget(accountId, change);
      default -> Result.rejected(INVALID_CHANGE);
    };
  }

  private Result applyExpense(UUID accountId, Change change) {
    Optional<UUID> id = uuid(change.recordId());
    boolean create = change.op().equals("create");
    if (id.isEmpty() || (!create && change.baseVersion() == null)) {
      return Result.rejected(INVALID_CHANGE);
    }
    if (change.op().equals("delete")) {
      return result(expenses.delete(accountId, id.get(), change.baseVersion()));
    }
    Optional<ExpenseInput> input = payload(change, ExpenseInput.class);
    if (input.isEmpty()) {
      return Result.rejected(INVALID_CHANGE);
    }
    return switch (change.op()) {
      case "create" -> result(expenses.create(accountId, id.get(), input.get()));
      case "update" ->
          result(expenses.update(accountId, id.get(), change.baseVersion(), input.get()));
      default -> Result.rejected(INVALID_CHANGE);
    };
  }

  private static Result result(ExpenseOutcome outcome) {
    return switch (outcome.status()) {
      case APPLIED -> new Result(Status.APPLIED, null, outcome.expense().version());
      case CONFLICT -> new Result(Status.CONFLICT, null, null);
      case DELETED -> new Result(Status.DELETED, null, null);
      case REJECTED -> Result.rejected(outcome.rejection().name());
    };
  }

  private Result applyBudget(UUID accountId, Change change) {
    Optional<BudgetPayload> parsed = payload(change, BudgetPayload.class);
    if (parsed.isEmpty() || change.baseVersion() == null) {
      return Result.rejected(INVALID_CHANGE);
    }
    BudgetPayload payload = parsed.get();
    String category = change.recordId();
    if (change.op().equals("clear")) {
      return result(
          budgets.clear(accountId, change.baseVersion(), category, payload.effectiveMonth()));
    }
    if (!change.op().equals("set") || payload.amountMinor() == null) {
      return Result.rejected(INVALID_CHANGE);
    }
    BudgetInput input =
        new BudgetInput(
            category, payload.effectiveMonth(), payload.amountMinor(), payload.currency());
    return result(budgets.set(accountId, change.baseVersion(), input));
  }

  private static Result result(BudgetOutcome outcome) {
    return switch (outcome.status()) {
      case APPLIED -> new Result(Status.APPLIED, null, outcome.budget().version());
      case CONFLICT -> new Result(Status.CONFLICT, null, null);
      case REJECTED -> Result.rejected(outcome.rejection().name());
    };
  }

  private BudgetCopy budgetCopy(UUID accountId, Change change) {
    if (!change.entityType().equals(BUDGET)) {
      return null;
    }
    return budgets.findLatest(accountId, change.recordId()).map(BudgetCopy::of).orElse(null);
  }

  private ExpenseCopy expenseCopy(UUID accountId, Change change) {
    if (!change.entityType().equals(EXPENSE)) {
      return null;
    }
    return uuid(change.recordId())
        .flatMap(id -> expenses.find(accountId, id))
        .map(ExpenseCopy::of)
        .orElse(null);
  }

  /** Empty if missing or malformed. The exception is dropped because it can quote the payload. */
  private <T> Optional<T> payload(Change change, Class<T> type) {
    if (change.payload() == null) {
      return Optional.empty();
    }
    try {
      return Optional.ofNullable(mapper.treeToValue(change.payload(), type));
    } catch (JacksonException e) {
      return Optional.empty();
    }
  }

  private static Optional<UUID> uuid(String value) {
    try {
      return Optional.of(UUID.fromString(value));
    } catch (IllegalArgumentException e) {
      return Optional.empty();
    }
  }

  /** Keys are sorted, so the same change matches whatever order the phone writes them in. */
  private byte[] hash(Change change) {
    byte[] json =
        mapper
            .writer()
            .with(SerializationFeature.ORDER_MAP_ENTRIES_BY_KEYS)
            .writeValueAsBytes(mapper.convertValue(change, Map.class));
    try {
      return MessageDigest.getInstance("SHA-256").digest(json);
    } catch (NoSuchAlgorithmException e) {
      throw new IllegalStateException(e); // Every Java platform has SHA-256.
    }
  }
}
