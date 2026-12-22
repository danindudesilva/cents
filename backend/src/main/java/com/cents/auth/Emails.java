package com.cents.auth;

import java.util.Locale;

/** Emails are compared trimmed and lower-cased (SPEC §5, AC-AUTH-02). */
final class Emails {

  private Emails() {}

  static String normalise(String email) {
    return email == null ? null : email.strip().toLowerCase(Locale.ROOT);
  }
}
