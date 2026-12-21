package com.cents.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.cents.MutableClock;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Base64;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtException;

class JwtServiceTest {

  private static final String SECRET = "test-secret-that-is-at-least-32-bytes-long";

  private final MutableClock clock = new MutableClock();
  private final JwtService jwts = new JwtService(new AuthProperties(SECRET), clock);
  private final UUID accountId = UUID.randomUUID();
  private final UUID sessionId = UUID.randomUUID();

  @Test
  void carriesTheAccountAndSession() {
    Jwt jwt = jwts.decode(jwts.issue(accountId, sessionId).value());

    assertThat(jwt.getSubject()).isEqualTo(accountId.toString());
    assertThat(jwt.getClaimAsString("sid")).isEqualTo(sessionId.toString());
  }

  @Test
  void expiresAfterFifteenMinutes() {
    JwtService.AccessToken token = jwts.issue(accountId, sessionId);

    assertThat(token.expiresAt()).isEqualTo(MutableClock.START.plus(Duration.ofMinutes(15)));
  }

  @Test
  void isAcceptedJustBeforeItExpires() {
    String token = jwts.issue(accountId, sessionId).value();
    clock.advance(Duration.ofMinutes(15).minusSeconds(1));

    assertThat(jwts.decode(token).getSubject()).isEqualTo(accountId.toString());
  }

  @Test
  void isRejectedAfterItExpires() {
    String token = jwts.issue(accountId, sessionId).value();
    clock.advance(Duration.ofMinutes(15).plusSeconds(1));

    assertThatThrownBy(() -> jwts.decode(token)).isInstanceOf(JwtException.class);
  }

  @Test
  void rejectsATokenSignedWithAnotherSecret() {
    JwtService other = new JwtService(new AuthProperties(SECRET + "-other"), clock);
    String token = other.issue(accountId, sessionId).value();

    assertThatThrownBy(() -> jwts.decode(token)).isInstanceOf(JwtException.class);
  }

  @Test
  void rejectsAnUnsignedToken() {
    String signed = jwts.issue(accountId, sessionId).value();
    String header =
        Base64.getUrlEncoder()
            .withoutPadding()
            .encodeToString("{\"alg\":\"none\"}".getBytes(StandardCharsets.UTF_8));
    String unsigned = header + "." + signed.split("\\.")[1] + ".";

    assertThatThrownBy(() -> jwts.decode(unsigned)).isInstanceOf(JwtException.class);
  }

  @Test
  void rejectsAMalformedToken() {
    assertThatThrownBy(() -> jwts.decode("not.a.jwt")).isInstanceOf(JwtException.class);
  }

  @Test
  void refusesASecretShorterThan256Bits() {
    assertThatThrownBy(() -> new JwtService(new AuthProperties("too-short"), clock))
        .isInstanceOf(IllegalStateException.class)
        .hasMessageNotContaining("too-short");
  }
}
