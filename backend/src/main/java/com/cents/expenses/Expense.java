package com.cents.expenses;

import java.util.UUID;

/** The server copy of an expense. {@code deleted} marks a tombstone. */
public record Expense(
    UUID id,
    UUID accountId,
    ExpenseDetails details,
    long version,
    boolean deleted,
    long serverSeq) {}
