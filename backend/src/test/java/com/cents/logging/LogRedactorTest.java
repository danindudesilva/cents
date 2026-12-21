package com.cents.logging;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class LogRedactorTest {

  @ParameterizedTest
  @ValueSource(
      strings = {
        "Authorization: Bearer s3cret",
        "Authorization: Basic s3cret",
        "{authorization=[Bearer s3cret], host=[cents]}",
        "sent bearer s3cret to server",
        "jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.s3cret",
        "{\"password\":\"s3cret\"}",
        "{\"newPassword\": \"a \\\" s3cret\"}",
        "{\"refreshToken\":\"s3cret\",\"deviceId\":1}",
        "LoginRequest[password=s3cret]",
        "LoginRequest[password=with, spaces) & s3cret]",
        "password=s3cret&next=home",
        "access_token: s3cret",
        "Key (token_hash)=(s3cret) already exists.",
        "Key (email)=(s3cret@example.com) already exists."
      })
  void masksSecrets(String line) {
    assertThat(LogRedactor.redact(line)).doesNotContain("s3cret").contains("[REDACTED]");
  }

  @Test
  void keepsTheFieldsAroundASecret() {
    assertThat(LogRedactor.redact("LoginRequest[password=s3cret, deviceId=7]"))
        .isEqualTo("LoginRequest[password=[REDACTED], deviceId=7]");
  }

  @Test
  void masksEveryLineOfAMultiLineMessage() {
    assertThat(LogRedactor.redact("first\npassword=s3cret\nlast"))
        .isEqualTo("first\npassword=[REDACTED]\nlast");
  }

  @ParameterizedTest
  @ValueSource(
      strings = {
        "Started CentsApplication in 2.1 seconds",
        "Refresh token rotated for session 42",
        "com.cents.Foo@1a2b3c"
      })
  void leavesOrdinaryTextAlone(String line) {
    assertThat(LogRedactor.redact(line)).isEqualTo(line);
  }
}
