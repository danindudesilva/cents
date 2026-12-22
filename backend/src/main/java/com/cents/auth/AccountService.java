package com.cents.auth;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Sign up and log in (ADR-003). Emails are normalised here. Five failed logins for one email within
 * 15 minutes lock it for 15 minutes from the fifth, whether or not the email has an account.
 */
@Service
public class AccountService {

  static final int MAX_FAILURES = 5;
  static final Duration LOCKOUT_WINDOW = Duration.ofMinutes(15);

  public enum LogInStatus {
    SIGNED_IN,
    WRONG_CREDENTIALS,
    LOCKED_OUT
  }

  /** {@code session} is set only when signed in. */
  public record LogInOutcome(LogInStatus status, IssuedSession session) {

    static LogInOutcome of(LogInStatus status) {
      return new LogInOutcome(status, null);
    }
  }

  private final AccountRepository accounts;
  private final LoginLockoutRepository lockouts;
  private final PasswordHasher hasher;
  private final SessionService sessions;
  private final Clock clock;

  AccountService(
      AccountRepository accounts,
      LoginLockoutRepository lockouts,
      PasswordHasher hasher,
      SessionService sessions,
      Clock clock) {
    this.accounts = accounts;
    this.lockouts = lockouts;
    this.hasher = hasher;
    this.sessions = sessions;
    this.clock = clock;
  }

  /** Returns empty when the email is already registered; nothing is created then. */
  @Transactional
  public Optional<IssuedSession> signUp(String email, String password) {
    UUID accountId = UUID.randomUUID();
    if (!accounts.insert(
        accountId, Emails.normalise(email), hasher.hash(password), clock.instant())) {
      return Optional.empty();
    }
    return Optional.of(sessions.start(accountId));
  }

  @Transactional
  public LogInOutcome logIn(String email, String password) {
    String normalised = Emails.normalise(email);
    Instant now = clock.instant();
    Optional<Instant> lockedUntil = lockouts.lockRow(normalised);
    if (lockedUntil.isPresent() && now.isBefore(lockedUntil.get())) {
      return LogInOutcome.of(LogInStatus.LOCKED_OUT);
    }
    Optional<AccountRepository.Credentials> credentials = accounts.findByEmail(normalised);
    boolean matches =
        credentials
            .map(c -> hasher.matches(password, c.passwordHash()))
            .orElseGet(() -> hasher.matchesNothing(password));
    if (matches) {
      lockouts.clear(normalised);
      return new LogInOutcome(LogInStatus.SIGNED_IN, sessions.start(credentials.get().accountId()));
    }
    int failures = lockouts.recordFailure(normalised, now, now.minus(LOCKOUT_WINDOW));
    if (failures >= MAX_FAILURES) {
      lockouts.lockUntil(normalised, now.plus(LOCKOUT_WINDOW));
    }
    return LogInOutcome.of(LogInStatus.WRONG_CREDENTIALS);
  }
}
