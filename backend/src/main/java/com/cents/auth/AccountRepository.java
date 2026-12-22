package com.cents.auth;

import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
class AccountRepository {

  record Credentials(UUID accountId, String passwordHash) {

    @Override
    public String toString() {
      return "Credentials[accountId=%s, passwordHash=[REDACTED]]".formatted(accountId);
    }
  }

  private final JdbcClient jdbc;

  AccountRepository(JdbcClient jdbc) {
    this.jdbc = jdbc;
  }

  /**
   * Returns false when the email is taken. ON CONFLICT, not a caught unique violation, which would
   * abort the transaction.
   */
  boolean insert(UUID id, String email, String passwordHash, Instant now) {
    return jdbc.sql(
                """
                INSERT INTO account (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)
                ON CONFLICT (email) DO NOTHING
                """)
            .params(id, email, passwordHash, now.atOffset(ZoneOffset.UTC))
            .update()
        == 1;
  }

  Optional<Credentials> findByEmail(String email) {
    return jdbc.sql("SELECT id, password_hash FROM account WHERE email = ?")
        .param(email)
        .query((rs, row) ->
            new Credentials(rs.getObject("id", UUID.class), rs.getString("password_hash")))
        .optional();
  }
}
