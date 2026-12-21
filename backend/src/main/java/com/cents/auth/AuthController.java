package com.cents.auth;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import java.time.Instant;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.ErrorResponseException;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * Refresh and logout. No Idempotency-Key: a refresh token is single-use by design, and logout is
 * safe to repeat (a second call gets 401, which the app treats as signed out).
 */
@RestController
@RequestMapping("/v1/auth")
class AuthController {

  record RefreshRequest(@NotBlank String refreshToken) {

    @Override
    public String toString() {
      return "RefreshRequest[refreshToken=[REDACTED]]";
    }
  }

  record TokenResponse(String accessToken, Instant accessTokenExpiresAt, String refreshToken) {

    @Override
    public String toString() {
      return "TokenResponse[accessTokenExpiresAt=%s]".formatted(accessTokenExpiresAt);
    }
  }

  private final SessionService sessions;
  private final JwtService jwts;

  AuthController(SessionService sessions, JwtService jwts) {
    this.sessions = sessions;
    this.jwts = jwts;
  }

  @PostMapping("/refresh")
  TokenResponse refresh(@Valid @RequestBody RefreshRequest request) {
    IssuedSession session =
        sessions.refresh(request.refreshToken()).orElseThrow(AuthController::unauthorized);
    JwtService.AccessToken access = jwts.issue(session.accountId(), session.sessionId());
    return new TokenResponse(access.value(), access.expiresAt(), session.refreshToken());
  }

  @PostMapping("/logout")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  void logout(@AuthenticationPrincipal Jwt jwt) {
    sessions.revoke(JwtService.sessionId(jwt));
  }

  private static ErrorResponseException unauthorized() {
    HttpStatus status = HttpStatus.UNAUTHORIZED;
    return new ErrorResponseException(
        status, ProblemDetail.forStatusAndDetail(status, SecurityConfig.SIGN_IN_AGAIN), null);
  }
}
