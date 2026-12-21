package com.cents.auth;

import org.springframework.boot.context.properties.ConfigurationProperties;

/** {@code jwtSecret} signs access tokens (HS256) and must be at least 32 bytes. */
@ConfigurationProperties("cents.auth")
public record AuthProperties(String jwtSecret) {

  @Override
  public String toString() {
    return "AuthProperties[jwtSecret=[REDACTED]]";
  }
}
