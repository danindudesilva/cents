package com.cents.auth;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Sign up, log in and change password (ADR-003). Emails are normalised here. Five failed logins or
 * wrong current passwords for one email within 15 minutes lock it for 15 minutes from the fifth,
 * whether or not the email has an account.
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

  public enum ChangePasswordOutcome {
    CHANGED,
    WRONG_CURRENT_PASSWORD,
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
    recordFailure(normalised, now);
    return LogInOutcome.of(LogInStatus.WRONG_CREDENTIALS);
  }

  /**
   * Stores the new password and signs out every other session of the account; {@code sessionId}
   * stays signed in. A wrong current password counts toward the login lockout. A retry after a lost
   * response (the new password is already stored) counts as changed and changes nothing more.
   *
   * <p>The lockout row lock serialises changes for one account, as it does logins.
   */
  @Transactional
  public ChangePasswordOutcome changePassword(
      UUID accountId, UUID sessionId, String currentPassword, String newPassword) {
    AccountRepository.Account account =
        accounts
            .findById(accountId)
            .orElseThrow(() -> new IllegalStateException("No account for an active session"));
    Instant now = clock.instant();
    Optional<Instant> lockedUntil = lockouts.lockRow(account.email());
    if (lockedUntil.isPresent() && now.isBefore(lockedUntil.get())) {
      return ChangePasswordOutcome.LOCKED_OUT;
    }
    if (!hasher.matches(currentPassword, account.passwordHash())) {
      if (hasher.matches(newPassword, account.passwordHash())) {
        return ChangePasswordOutcome.CHANGED;
      }
      recordFailure(account.email(), now);
      return ChangePasswordOutcome.WRONG_CURRENT_PASSWORD;
    }
    accounts.updatePasswordHash(accountId, hasher.hash(newPassword));
    lockouts.clear(account.email());
    sessions.revokeOthers(accountId, sessionId);
    return ChangePasswordOutcome.CHANGED;
  }

  private void recordFailure(String normalisedEmail, Instant now) {
    int failures = lockouts.recordFailure(normalisedEmail, now, now.minus(LOCKOUT_WINDOW));
    if (failures >= MAX_FAILURES) {
      lockouts.lockUntil(normalisedEmail, now.plus(LOCKOUT_WINDOW));
    }
  }
}
