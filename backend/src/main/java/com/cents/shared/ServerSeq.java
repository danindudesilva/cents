package com.cents.shared;

import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * The per-account counter that orders synced changes for pull (ADR-002). All synced record types
 * share it.
 */
@Component
public class ServerSeq {

  private final JdbcClient jdbc;

  ServerSeq(JdbcClient jdbc) {
    this.jdbc = jdbc;
  }

  /**
   * Locks the account's counter until the transaction ends, so numbers are committed in order and a
   * pull can't skip a change that commits late. Call it before reading the record to change: the
   * lock then also serialises the account's writes. An unused number leaves a harmless gap.
   */
  @Transactional(propagation = Propagation.MANDATORY)
  public long next(UUID accountId) {
    return jdbc.sql(
            """
            INSERT INTO account_server_seq AS s (account_id, last_seq) VALUES (?, 1)
            ON CONFLICT (account_id) DO UPDATE SET last_seq = s.last_seq + 1
            RETURNING last_seq
            """)
        .param(accountId)
        .query(Long.class)
        .single();
  }
}
