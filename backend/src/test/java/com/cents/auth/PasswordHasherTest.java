package com.cents.auth;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class PasswordHasherTest {

  private final PasswordHasher hasher = new PasswordHasher();

  @Test
  void hashesWithArgon2id() {
    assertThat(hasher.hash("correct horse battery")).startsWith("$argon2id$");
  }

  @Test
  void aHashMatchesOnlyItsPassword() {
    String hash = hasher.hash("correct horse battery");

    assertThat(hasher.matches("correct horse battery", hash)).isTrue();
    assertThat(hasher.matches("correct horse batterY", hash)).isFalse();
  }

  @Test
  void theSamePasswordHashesDifferentlyEachTime() {
    assertThat(hasher.hash("correct horse battery"))
        .isNotEqualTo(hasher.hash("correct horse battery"));
  }

  /** BCrypt ignores bytes past 72, which is why ADR-003 picks Argon2id. */
  @Test
  void everyCharacterOfALongPasswordCounts() {
    String prefix = "é".repeat(127); // 254 UTF-8 bytes.
    String hash = hasher.hash(prefix + "a");

    assertThat(hasher.matches(prefix + "b", hash)).isFalse();
  }

  @Test
  void theUnknownAccountCheckNeverMatches() {
    assertThat(hasher.matchesNothing("correct horse battery")).isFalse();
  }
}
