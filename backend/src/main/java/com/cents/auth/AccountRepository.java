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

  record Account(String email, String passwordHash) {

    @Override
    public String toString() {
      return "Account[email=[REDACTED], passwordHash=[REDACTED]]";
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

  Optional<Account> findById(UUID id) {
    return jdbc.sql("SELECT email, password_hash FROM account WHERE id = ?")
        .param(id)
        .query((rs, row) -> new Account(rs.getString("email"), rs.getString("password_hash")))
        .optional();
  }

  void updatePasswordHash(UUID id, String passwordHash) {
    jdbc.sql("UPDATE account SET password_hash = ? WHERE id = ?").params(passwordHash, id).update();
  }
}
