package com.cents.sync;

import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
class AppliedChangeRepository {

  private final JdbcClient jdbc;

  AppliedChangeRepository(JdbcClient jdbc) {
    this.jdbc = jdbc;
  }

  Optional<AppliedChange> find(UUID accountId, UUID changeId) {
    return jdbc.sql(
            """
            SELECT payload_hash, outcome, reason, version FROM applied_change
            WHERE account_id = ? AND change_id = ?
            """)
        .params(accountId, changeId)
        .query((rs, row) ->
            new AppliedChange(
                rs.getBytes("payload_hash"),
                SyncPush.Status.valueOf(rs.getString("outcome")),
                rs.getString("reason"),
                rs.getObject("version", Long.class)))
        .optional();
  }

  void insert(UUID accountId, UUID changeId, AppliedChange change, Instant now) {
    jdbc.sql(
            """
            INSERT INTO applied_change (account_id, change_id, payload_hash, outcome, reason,
                                        version, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """)
        .params(
            accountId,
            changeId,
            change.payloadHash(),
            change.status().name(),
            change.reason(),
            change.version(),
            now.atOffset(ZoneOffset.UTC))
        .update();
  }

  /** Returns the number of rows deleted, across all accounts. */
  int deleteOlderThan(Instant cutoff) {
    return jdbc.sql("DELETE FROM applied_change WHERE created_at < ?")
        .param(cutoff.atOffset(ZoneOffset.UTC))
        .update();
  }
}
