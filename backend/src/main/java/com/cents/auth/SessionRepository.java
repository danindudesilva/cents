package com.cents.auth;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
class SessionRepository {

  private final JdbcClient jdbc;

  SessionRepository(JdbcClient jdbc) {
    this.jdbc = jdbc;
  }

  void insertSession(UUID id, UUID accountId, Instant now, Instant expiresAt) {
    jdbc.sql("INSERT INTO session (id, account_id, created_at, expires_at) VALUES (?, ?, ?, ?)")
        .params(id, accountId, utc(now), utc(expiresAt))
        .update();
  }

  void insertToken(byte[] hash, UUID sessionId, Instant now) {
    jdbc.sql("INSERT INTO session_token (hash, session_id, created_at) VALUES (?, ?, ?)")
        .params(hash, sessionId, utc(now))
        .update();
  }

  /**
   * Locks the token and its session until the transaction ends, so a concurrent refresh of the same
   * token waits and then sees it as used.
   */
  Optional<TokenRecord> findTokenForUpdate(byte[] hash) {
    return jdbc.sql(
            """
            SELECT t.session_id, s.account_id, t.used_at, s.expires_at, s.revoked_at
            FROM session_token t JOIN session s ON s.id = t.session_id
            WHERE t.hash = ?
            FOR UPDATE
            """)
        .param(hash)
        .query((rs, row) ->
            new TokenRecord(
                rs.getObject("session_id", UUID.class),
                rs.getObject("account_id", UUID.class),
                instant(rs.getObject("used_at", OffsetDateTime.class)),
                instant(rs.getObject("expires_at", OffsetDateTime.class)),
                instant(rs.getObject("revoked_at", OffsetDateTime.class))))
        .optional();
  }

  void markTokenUsed(byte[] hash, Instant now) {
    jdbc.sql("UPDATE session_token SET used_at = ? WHERE hash = ?").params(utc(now), hash).update();
  }

  void extendSession(UUID id, Instant expiresAt) {
    jdbc.sql("UPDATE session SET expires_at = ? WHERE id = ?").params(utc(expiresAt), id).update();
  }

  void revoke(UUID id, Instant now) {
    jdbc.sql("UPDATE session SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL")
        .params(utc(now), id)
        .update();
  }

  boolean isActive(UUID id, Instant now) {
    return jdbc.sql(
            "SELECT EXISTS (SELECT 1 FROM session"
                + " WHERE id = ? AND revoked_at IS NULL AND expires_at > ?)")
        .params(id, utc(now))
        .query(Boolean.class)
        .single();
  }

  /** The Postgres driver binds OffsetDateTime to timestamptz, but not Instant. */
  private static OffsetDateTime utc(Instant instant) {
    return instant.atOffset(ZoneOffset.UTC);
  }

  private static Instant instant(OffsetDateTime value) {
    return value == null ? null : value.toInstant();
  }
}
