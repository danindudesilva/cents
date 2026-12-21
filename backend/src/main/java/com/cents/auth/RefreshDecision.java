package com.cents.auth;

import java.time.Instant;

/** What a refresh does with the presented token (ADR-003). */
enum RefreshDecision {
  /** Mark the token used, issue its successor and extend the session. */
  ROTATE,
  /** Refuse, and change nothing. */
  REJECT,
  /** A used token came back, so it may be stolen: refuse and sign the session out. */
  REVOKE;

  /** {@code token} is null when no stored token matches. */
  static RefreshDecision decide(TokenRecord token, Instant now) {
    if (token == null || token.revokedAt() != null || !now.isBefore(token.expiresAt())) {
      return REJECT;
    }
    return token.usedAt() == null ? ROTATE : REVOKE;
  }
}
