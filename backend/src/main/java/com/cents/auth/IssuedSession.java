package com.cents.auth;

import java.util.UUID;

/** A session and the refresh token just issued for it. The token is shown to the client once. */
public record IssuedSession(UUID accountId, UUID sessionId, String refreshToken) {

  @Override
  public String toString() {
    return "IssuedSession[accountId=%s, sessionId=%s]".formatted(accountId, sessionId);
  }
}
