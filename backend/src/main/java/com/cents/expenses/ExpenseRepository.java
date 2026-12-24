package com.cents.expenses;

import com.cents.shared.CategoryCode;
import com.cents.shared.Money;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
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

  /** Includes tombstones. */
  Optional<Expense> find(UUID id) {
    return jdbc.sql(
            """
            SELECT * FROM expense WHERE id = ?
            """)
        .param(id)
        .query(ExpenseRepository::map)
        .optional();
  }

  /** The account's oldest changes after {@code seq}, in order. Includes tombstones. */
  List<Expense> findChangedAfter(UUID accountId, long seq, int limit) {
    return jdbc.sql(
            """
            SELECT * FROM expense WHERE account_id = ? AND server_seq > ?
            ORDER BY server_seq LIMIT ?
            """)
        .params(accountId, seq, limit)
        .query(ExpenseRepository::map)
        .list();
  }

  /** The caller has checked the version while holding the account's {@code ServerSeq} lock. */
  void update(Expense expense) {
    ExpenseDetails details = expense.details();
    jdbc.sql(
            """
            UPDATE expense
            SET category_code = ?, amount_minor = ?, currency = ?, expense_date = ?, note = ?,
                version = ?, deleted = ?, server_seq = ?
            WHERE id = ?
            """)
        .params(
            details.category().code(),
            details.amount().amountMinor(),
            details.amount().currency(),
            details.date(),
            details.note(),
            expense.version(),
            expense.deleted(),
            expense.serverSeq(),
            expense.id())
        .update();
  }

  private static Expense map(ResultSet rs, int row) throws SQLException {
    return new Expense(
        rs.getObject("id", UUID.class),
        rs.getObject("account_id", UUID.class),
        new ExpenseDetails(
            new Money(rs.getLong("amount_minor"), rs.getString("currency")),
            CategoryCode.fromCode(rs.getString("category_code")),
            rs.getObject("expense_date", LocalDate.class),
            rs.getString("note")),
        rs.getLong("version"),
        rs.getBoolean("deleted"),
        rs.getLong("server_seq"));
  }
}
