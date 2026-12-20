package com.cents.logging;

import java.util.regex.Pattern;

/**
 * Masks credentials and email addresses in log text (ADR-003). Notes and amounts can't be
 * recognised by pattern, so code must not log them.
 */
final class LogRedactor {

  private static final String MASK = "[REDACTED]";

  private static final Pattern AUTHORIZATION =
      Pattern.compile("(?i)(authorization[\"']?\\s*[:=]\\s*[\"'\\[]*)[^\"'\\]\\r\\n]+");

  private static final Pattern BEARER = Pattern.compile("(?i)\\b(bearer\\s+)[\\w.~+/=-]+");

  private static final Pattern JWT = Pattern.compile("\\beyJ[\\w-]+\\.[\\w-]+\\.[\\w-]*");

  /**
   * A password or token field in JSON, key=value or Postgres "Key (x)=(y)" form. An unquoted value
   * may contain anything, so it runs to the next key or the end of the line.
   */
  private static final Pattern SECRET_FIELD =
      Pattern.compile(
          "(?im)((?:password|token)[\\w-]*[\"')]?\\s*[:=]\\s*)"
              + "(?:\"(?:[^\"\\\\]++|\\\\.)*+\"|.+?(?=,\\s*[\\w-]+[:=]|&[\\w-]+=|[\\])}]*$))");

  private static final Pattern EMAIL = Pattern.compile("[\\w.%+-]{1,64}@[\\w-]+(?:\\.[\\w-]+)+");

  private LogRedactor() {}

  static String redact(String text) {
    String result = AUTHORIZATION.matcher(text).replaceAll("$1" + MASK);
    result = BEARER.matcher(result).replaceAll("$1" + MASK);
    result = JWT.matcher(result).replaceAll(MASK);
    result = SECRET_FIELD.matcher(result).replaceAll("$1" + MASK);
    return EMAIL.matcher(result).replaceAll(MASK);
  }
}
