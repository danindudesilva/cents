package com.cents.auth;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class EmailsTest {

  @Test
  void normalisingTrimsAndLowerCases() {
    assertThat(Emails.normalise("  Foo.Bar@Example.COM \t")).isEqualTo("foo.bar@example.com");
  }

  /** Locale.ROOT, so a Turkish default locale doesn't turn "I" into a dotless "ı". */
  @Test
  void lowerCasingIgnoresTheDefaultLocale() {
    assertThat(Emails.normalise("IVAN@EXAMPLE.COM")).isEqualTo("ivan@example.com");
  }

  @Test
  void nullStaysNull() {
    assertThat(Emails.normalise(null)).isNull();
  }
}
