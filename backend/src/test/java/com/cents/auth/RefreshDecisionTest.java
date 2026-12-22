package com.cents.auth;

import static com.cents.auth.RefreshDecision.REJECT;
import static com.cents.auth.RefreshDecision.REROTATE;
import static com.cents.auth.RefreshDecision.REVOKE;
import static com.cents.auth.RefreshDecision.ROTATE;
import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class RefreshDecisionTest {

  private static final Instant NOW = Instant.parse("2026-03-01T00:00:00Z");
  private static final Instant LATER = NOW.plus(Duration.ofDays(1));
  private static final Instant EARLIER = NOW.minusSeconds(1);
  private static final byte[] SUCCESSOR = new byte[32];

  private static TokenRecord token(Instant usedAt, Instant expiresAt, Instant revokedAt) {
    return token(usedAt, expiresAt, revokedAt, null, null);
  }

  private static TokenRecord token(
      Instant usedAt,
      Instant expiresAt,
      Instant revokedAt,
      byte[] successorHash,
      Instant successorUsedAt) {
    return new TokenRecord(
        UUID.randomUUID(),
        UUID.randomUUID(),
        usedAt,
        expiresAt,
        revokedAt,
        successorHash,
        successorUsedAt);
  }

  @Test
  void rotatesAnUnusedTokenOfAnActiveSession() {
    assertThat(RefreshDecision.decide(token(null, LATER, null), NOW)).isEqualTo(ROTATE);
  }

  @Test
  void revokesTheSessionWhenAUsedTokenIsPresentedAfterItsSuccessorWasUsed() {
    assertThat(RefreshDecision.decide(token(EARLIER, LATER, null, SUCCESSOR, EARLIER), NOW))
        .isEqualTo(REVOKE);
  }

  @Test
  void revokesAUsedTokenWithNoRecordedSuccessor() {
    assertThat(RefreshDecision.decide(token(EARLIER, LATER, null), NOW)).isEqualTo(REVOKE);
  }

  @Test
  void rotatesAgainWhenAUsedTokenComesBackAndItsSuccessorWasNeverUsed() {
    assertThat(RefreshDecision.decide(token(EARLIER, LATER, null, SUCCESSOR, null), NOW))
        .isEqualTo(REROTATE);
  }

  @Test
  void rejectsARetryWhenTheSessionHasExpired() {
    assertThat(RefreshDecision.decide(token(EARLIER, EARLIER, null, SUCCESSOR, null), NOW))
        .isEqualTo(REJECT);
  }

  @Test
  void rejectsARetryWhenTheSessionWasRevoked() {
    assertThat(RefreshDecision.decide(token(EARLIER, LATER, EARLIER, SUCCESSOR, null), NOW))
        .isEqualTo(REJECT);
  }

  @Test
  void rejectsAnUnknownToken() {
    assertThat(RefreshDecision.decide(null, NOW)).isEqualTo(REJECT);
  }

  @Test
  void rejectsWhenTheSessionHasExpired() {
    assertThat(RefreshDecision.decide(token(null, EARLIER, null), NOW)).isEqualTo(REJECT);
  }

  @Test
  void rejectsAtTheExactExpiryInstant() {
    assertThat(RefreshDecision.decide(token(null, NOW, null), NOW)).isEqualTo(REJECT);
  }

  @Test
  void rejectsWhenTheSessionWasRevoked() {
    assertThat(RefreshDecision.decide(token(null, LATER, EARLIER), NOW)).isEqualTo(REJECT);
  }

  @Test
  void rejectsAUsedTokenOfAnAlreadyRevokedSession() {
    assertThat(RefreshDecision.decide(token(EARLIER, LATER, EARLIER), NOW)).isEqualTo(REJECT);
  }
}
