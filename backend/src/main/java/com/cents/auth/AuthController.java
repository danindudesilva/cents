package com.cents.auth;

import jakarta.validation.Valid;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import org.springframework.http.HttpHeaders;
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
 * Sign up, log in, refresh, logout and change password. None takes an Idempotency-Key (ADR-003): a
 * refresh token is single-use by design, logout is safe to repeat (a second call gets 401, which
 * the app treats as signed out), a repeated sign up gets 409 and creates nothing, so the app logs
 * in instead. Change password will take one once the idempotency store exists (#33).
 */
@RestController
@RequestMapping("/v1/auth")
class AuthController {

  static final String EMAIL_TAKEN = "An account with this email already exists";
  static final String WRONG_CREDENTIALS = "Email or password is incorrect";
  static final String LOCKED_OUT = "Too many attempts. Try again in 15 minutes";
  static final String WRONG_CURRENT_PASSWORD = "Current password is incorrect";
  static final String SAME_PASSWORD = "Choose a password different from your current one";

  /** The email is normalised before validation, so surrounding spaces aren't an invalid email. */
  record SignUpRequest(
      @NotBlank @Email @Size(max = 254) String email, @PasswordLength String password) {

    SignUpRequest {
      email = Emails.normalise(email);
    }

    @Override
    public String toString() {
      return "SignUpRequest[email=[REDACTED], password=[REDACTED]]";
    }
  }

  record LogInRequest(@NotBlank @Size(max = 254) String email, @NotBlank String password) {

    @Override
    public String toString() {
      return "LogInRequest[email=[REDACTED], password=[REDACTED]]";
    }
  }

  record ChangePasswordRequest(
      @NotBlank String currentPassword, @PasswordLength String newPassword) {

    /**
     * Reported on {@code newPassword}: Bean Validation names a boolean {@code isX()} property "x".
     * Checked before any password check, so it reveals nothing (AC-AUTH-13).
     */
    @AssertTrue(message = SAME_PASSWORD)
    boolean isNewPassword() {
      return newPassword == null || !newPassword.equals(currentPassword);
    }

    @Override
    public String toString() {
      return "ChangePasswordRequest[currentPassword=[REDACTED], newPassword=[REDACTED]]";
    }
  }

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

  private final AccountService accounts;
  private final SessionService sessions;
  private final JwtService jwts;

  AuthController(AccountService accounts, SessionService sessions, JwtService jwts) {
    this.accounts = accounts;
    this.sessions = sessions;
    this.jwts = jwts;
  }

  @PostMapping("/signup")
  @ResponseStatus(HttpStatus.CREATED)
  TokenResponse signUp(@Valid @RequestBody SignUpRequest request) {
    return tokens(
        accounts
            .signUp(request.email(), request.password())
            .orElseThrow(() -> problem(HttpStatus.CONFLICT, EMAIL_TAKEN)));
  }

  @PostMapping("/login")
  TokenResponse logIn(@Valid @RequestBody LogInRequest request) {
    AccountService.LogInOutcome outcome = accounts.logIn(request.email(), request.password());
    return switch (outcome.status()) {
      case SIGNED_IN -> tokens(outcome.session());
      case WRONG_CREDENTIALS -> throw problem(HttpStatus.UNAUTHORIZED, WRONG_CREDENTIALS);
      case LOCKED_OUT -> throw problem(HttpStatus.TOO_MANY_REQUESTS, LOCKED_OUT);
    };
  }

  @PostMapping("/refresh")
  TokenResponse refresh(@Valid @RequestBody RefreshRequest request) {
    return tokens(
        sessions
            .refresh(request.refreshToken())
            .orElseThrow(() -> problem(HttpStatus.UNAUTHORIZED, SecurityConfig.SIGN_IN_AGAIN)));
  }

  @PostMapping("/logout")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  void logout(@AuthenticationPrincipal Jwt jwt) {
    sessions.revoke(JwtService.sessionId(jwt));
  }

  /**
   * A wrong current password is 403, not 401: the token is valid, and 401 tells the app its session
   * is gone (ADR-003). No Idempotency-Key yet: it comes with the idempotency store (#33).
   */
  @PostMapping("/password")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  void changePassword(
      @AuthenticationPrincipal Jwt jwt, @Valid @RequestBody ChangePasswordRequest request) {
    switch (accounts.changePassword(
        JwtService.accountId(jwt),
        JwtService.sessionId(jwt),
        request.currentPassword(),
        request.newPassword())) {
      case CHANGED -> {}
      case WRONG_CURRENT_PASSWORD -> throw problem(HttpStatus.FORBIDDEN, WRONG_CURRENT_PASSWORD);
      case LOCKED_OUT -> throw problem(HttpStatus.TOO_MANY_REQUESTS, LOCKED_OUT);
      case SESSION_ENDED -> {
        // The same response as a revoked token at the filter (SecurityConfig).
        ErrorResponseException signedOut =
            problem(HttpStatus.UNAUTHORIZED, SecurityConfig.SIGN_IN_AGAIN);
        signedOut.getHeaders().set(HttpHeaders.WWW_AUTHENTICATE, "Bearer");
        throw signedOut;
      }
    }
  }

  private TokenResponse tokens(IssuedSession session) {
    JwtService.AccessToken access = jwts.issue(session.accountId(), session.sessionId());
    return new TokenResponse(access.value(), access.expiresAt(), session.refreshToken());
  }

  private static ErrorResponseException problem(HttpStatus status, String detail) {
    return new ErrorResponseException(
        status, ProblemDetail.forStatusAndDetail(status, detail), null);
  }
}
