package com.cents.auth;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Sessions per ADR-003: 60 days from the last refresh, single-use rotating refresh tokens, and
 * reuse of a used token signs the session out, unless its successor was never used (a retry after a
 * lost response), which rotates again.
 */
@Service
public class SessionService {

  static final Duration SESSION_LIFETIME = Duration.ofDays(60);

  private final SessionRepository repository;
  private final Clock clock;

  SessionService(SessionRepository repository, Clock clock) {
    this.repository = repository;
    this.clock = clock;
  }

  @Transactional
  public IssuedSession start(UUID accountId) {
    Instant now = clock.instant();
    UUID sessionId = UUID.randomUUID();
    repository.insertSession(sessionId, accountId, now, now.plus(SESSION_LIFETIME));
    return issueToken(accountId, sessionId, now);
  }

  /**
   * Returns empty when the token is unknown, reused, or its session has expired or been revoked. A
   * reused token also revokes its session, and that change is kept. A used token whose successor
   * was never used rotates again and invalidates that successor.
   */
  @Transactional
  public Optional<IssuedSession> refresh(String refreshToken) {
    Instant now = clock.instant();
    byte[] hash = RefreshTokens.hash(refreshToken);
    TokenRecord token = repository.findTokenForUpdate(hash).orElse(null);
    switch (RefreshDecision.decide(token, now)) {
      case REJECT -> {
        return Optional.empty();
      }
      case REVOKE -> {
        repository.revoke(token.sessionId(), now);
        return Optional.empty();
      }
      case ROTATE -> {
        repository.markTokenUsed(hash, now);
        return Optional.of(issueSuccessor(token, hash, now));
      }
      case REROTATE -> {
        // Marked used rather than deleted, so presenting the discarded successor later revokes.
        repository.markTokenUsed(token.successorHash(), now);
        return Optional.of(issueSuccessor(token, hash, now));
      }
    }
    throw new IllegalStateException("Unreachable");
  }

  private IssuedSession issueSuccessor(TokenRecord token, byte[] hash, Instant now) {
    repository.extendSession(token.sessionId(), now.plus(SESSION_LIFETIME));
    IssuedSession issued = issueToken(token.accountId(), token.sessionId(), now);
    repository.setSuccessor(hash, RefreshTokens.hash(issued.refreshToken()));
    return issued;
  }

  @Transactional
  public void revoke(UUID sessionId) {
    repository.revoke(sessionId, clock.instant());
  }

  /** Signs out every session of the account except {@code keepSessionId} (AC-AUTH-10). */
  @Transactional
  public void revokeOthers(UUID accountId, UUID keepSessionId) {
    repository.revokeOthers(accountId, keepSessionId, clock.instant());
  }

  public boolean isActive(UUID sessionId) {
    return repository.isActive(sessionId, clock.instant());
  }

  private IssuedSession issueToken(UUID accountId, UUID sessionId, Instant now) {
    String refreshToken = RefreshTokens.generate();
    repository.insertToken(RefreshTokens.hash(refreshToken), sessionId, now);
    return new IssuedSession(accountId, sessionId, refreshToken);
  }
}
