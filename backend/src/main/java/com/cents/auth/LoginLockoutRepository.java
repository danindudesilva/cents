package com.cents.auth;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
class LoginLockoutRepository {

  private final JdbcClient jdbc;

  LoginLockoutRepository(JdbcClient jdbc) {
    this.jdbc = jdbc;
  }

  /**
   * Locks the email's row until the transaction ends, creating it if needed, so concurrent logins
   * for one email are counted one at a time. Returns when the email's lock ends, if it has one.
   *
   * <p>One upsert, not insert-then-select: a login that clears the row while this one waits would
   * leave a separate select with nothing to read. DO UPDATE always locks the row, and Postgres
   * inserts afresh if the row it waited on was deleted.
   */
  Optional<Instant> lockRow(String email) {
    return jdbc.sql(
            """
            INSERT INTO login_lockout (email) VALUES (?)
            ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email
            RETURNING locked_until
            """)
        .param(email)
        .query((rs, row) -> Optional.ofNullable(rs.getObject("locked_until", OffsetDateTime.class)))
        .single()
        .map(OffsetDateTime::toInstant);
  }

  /**
   * Drops failures at or before {@code windowStart}, adds one at {@code now}, and returns the
   * count.
   */
  int recordFailure(String email, Instant now, Instant windowStart) {
    return jdbc.sql(
            """
            UPDATE login_lockout
            SET failures = array_append(
                ARRAY(SELECT f FROM unnest(failures) AS f WHERE f > ? ORDER BY f), ?)
            WHERE email = ?
            RETURNING cardinality(failures)
            """)
        .params(utc(windowStart), utc(now), email)
        .query(Integer.class)
        .single();
  }

  /** Starts a lock and clears the failures that caused it. */
  void lockUntil(String email, Instant until) {
    jdbc.sql("UPDATE login_lockout SET locked_until = ?, failures = '{}' WHERE email = ?")
        .params(utc(until), email)
        .update();
  }

  void clear(String email) {
    jdbc.sql("DELETE FROM login_lockout WHERE email = ?").param(email).update();
  }

  private static OffsetDateTime utc(Instant instant) {
    return instant.atOffset(ZoneOffset.UTC);
  }
}
