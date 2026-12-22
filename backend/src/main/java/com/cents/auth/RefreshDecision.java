package com.cents.auth;

import java.time.Instant;

/** What a refresh does with the presented token (ADR-003). */
enum RefreshDecision {
  /** Mark the token used, issue its successor and extend the session. */
  ROTATE,
  /**
   * A used token came back but its successor was never used, so the last response was probably
   * lost: discard that successor, issue a new one and extend the session.
   */
  REROTATE,
  /** Refuse, and change nothing. */
  REJECT,
  /** A used token came back after its successor was used, so it may be stolen: sign out. */
  REVOKE;

  /** {@code token} is null when no stored token matches. */
  static RefreshDecision decide(TokenRecord token, Instant now) {
    if (token == null || token.revokedAt() != null || !now.isBefore(token.expiresAt())) {
      return REJECT;
    }
    if (token.usedAt() == null) {
      return ROTATE;
    }
    return token.successorHash() != null && token.successorUsedAt() == null ? REROTATE : REVOKE;
  }
}
