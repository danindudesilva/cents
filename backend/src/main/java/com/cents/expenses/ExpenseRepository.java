package com.cents.expenses;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
class ExpenseRepository {

  private final JdbcClient jdbc;

  ExpenseRepository(JdbcClient jdbc) {
    this.jdbc = jdbc;
  }

  /**
   * Returns false when the ID is taken. ON CONFLICT, not a caught unique violation, which would
   * abort the transaction.
   */
  boolean insert(Expense expense) {
    ExpenseDetails details = expense.details();
    return jdbc.sql(
                """
                INSERT INTO expense (id, account_id, category_code, amount_minor, currency,
                                     expense_date, note, version, server_seq)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (id) DO NOTHING
                """)
            .params(
                expense.id(),
                expense.accountId(),
                details.category().code(),
                details.amount().amountMinor(),
                details.amount().currency(),
                details.date(),
                details.note(),
                expense.version(),
                expense.serverSeq())
            .update()
        == 1;
  }
}
