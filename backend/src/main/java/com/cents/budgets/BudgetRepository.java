package com.cents.budgets;

import com.cents.shared.CategoryCode;
import com.cents.shared.Money;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
class BudgetRepository {

  private final JdbcClient jdbc;

  BudgetRepository(JdbcClient jdbc) {
    this.jdbc = jdbc;
  }

  /** The category's latest change, which holds its current version. */
  Optional<Budget> findLatest(UUID accountId, CategoryCode category) {
    return jdbc.sql(
            """
            SELECT * FROM budget WHERE account_id = ? AND category_code = ?
            ORDER BY effective_month DESC LIMIT 1
            """)
        .params(accountId, category.code())
        .query(BudgetRepository::map)
        .optional();
  }

  /** The row in force in {@code month}; it may be a cleared one. */
  Optional<Budget> findInForce(UUID accountId, CategoryCode category, YearMonth month) {
    return jdbc.sql(
            """
            SELECT * FROM budget WHERE account_id = ? AND category_code = ? AND effective_month <= ?
            ORDER BY effective_month DESC LIMIT 1
            """)
        .params(accountId, category.code(), month.atDay(1))
        .query(BudgetRepository::map)
        .optional();
  }

  /** The account's oldest changes after {@code seq}, in order. Includes cleared budgets. */
  List<Budget> findChangedAfter(UUID accountId, long seq, int limit) {
    return jdbc.sql(
            """
            SELECT * FROM budget WHERE account_id = ? AND server_seq > ?
            ORDER BY server_seq LIMIT ?
            """)
        .params(accountId, seq, limit)
        .query(BudgetRepository::map)
        .list();
  }

  /** The caller has checked the version while holding the account's {@code ServerSeq} lock. */
  void upsert(Budget budget) {
    Money amount = budget.amount();
    jdbc.sql(
            """
            INSERT INTO budget (account_id, category_code, effective_month, amount_minor, currency,
                                version, server_seq)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (account_id, category_code, effective_month) DO UPDATE
            SET amount_minor = excluded.amount_minor, currency = excluded.currency,
                version = excluded.version, server_seq = excluded.server_seq
            """)
        .params(
            budget.accountId(),
            budget.category().code(),
            budget.effectiveMonth().atDay(1),
            amount == null ? null : amount.amountMinor(),
            amount == null ? null : amount.currency(),
            budget.version(),
            budget.serverSeq())
        .update();
  }

  private static Budget map(ResultSet rs, int row) throws SQLException {
    String currency = rs.getString("currency");
    return new Budget(
        rs.getObject("account_id", UUID.class),
        CategoryCode.fromCode(rs.getString("category_code")),
        YearMonth.from(rs.getObject("effective_month", LocalDate.class)),
        currency == null ? null : new Money(rs.getLong("amount_minor"), currency),
        rs.getLong("version"),
        rs.getLong("server_seq"));
  }
}
