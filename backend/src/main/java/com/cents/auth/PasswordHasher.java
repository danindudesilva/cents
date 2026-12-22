package com.cents.auth;

import org.springframework.security.crypto.argon2.Argon2PasswordEncoder;
import org.springframework.stereotype.Component;

/** Argon2id (ADR-003): BCrypt ignores bytes past 72, and passwords may be 128 characters. */
@Component
class PasswordHasher {

  private final Argon2PasswordEncoder encoder =
      Argon2PasswordEncoder.defaultsForSpringSecurity_v5_8();

  /** Checked against when the email has no account, so the reply takes as long either way. */
  private final String unknownAccountHash = encoder.encode("no account has this password");

  String hash(String password) {
    return encoder.encode(password);
  }

  boolean matches(String password, String hash) {
    return encoder.matches(password, hash);
  }

  /** Does the same work as {@link #matches} for an email with no account, and always fails. */
  boolean matchesNothing(String password) {
    encoder.matches(password, unknownAccountHash);
    return false;
  }
}
