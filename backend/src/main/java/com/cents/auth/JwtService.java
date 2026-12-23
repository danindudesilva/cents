package com.cents.auth;

import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Objects;
import java.util.UUID;
import javax.crypto.SecretKey;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.security.oauth2.core.DelegatingOAuth2TokenValidator;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.JwsHeader;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtClaimNames;
import org.springframework.security.oauth2.jwt.JwtClaimValidator;
import org.springframework.security.oauth2.jwt.JwtClaimsSet;
import org.springframework.security.oauth2.jwt.JwtEncoder;
import org.springframework.security.oauth2.jwt.JwtEncoderParameters;
import org.springframework.security.oauth2.jwt.JwtException;
import org.springframework.security.oauth2.jwt.JwtTimestampValidator;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;
import org.springframework.security.oauth2.jwt.NimbusJwtEncoder;
import org.springframework.stereotype.Component;

/**
 * 15-minute access tokens carrying {@code sub} (account) and {@code sid} (session), per ADR-003.
 * This only checks the signature and expiry; the security filter also checks the session is active.
 */
@Component
@EnableConfigurationProperties(AuthProperties.class)
public class JwtService {

  static final Duration ACCESS_LIFETIME = Duration.ofMinutes(15);
  static final String SESSION_CLAIM = "sid";

  public record AccessToken(String value, Instant expiresAt) {

    @Override
    public String toString() {
      return "AccessToken[expiresAt=%s]".formatted(expiresAt);
    }
  }

  private final JwtEncoder encoder;
  private final NimbusJwtDecoder decoder;
  private final Clock clock;

  public JwtService(AuthProperties properties, Clock clock) {
    String secret = properties.jwtSecret();
    if (secret == null || secret.getBytes(StandardCharsets.UTF_8).length < 32) {
      throw new IllegalStateException("cents.auth.jwt-secret must be at least 32 bytes");
    }
    SecretKey key = new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256");
    this.encoder = NimbusJwtEncoder.withSecretKey(key).build();
    this.decoder = NimbusJwtDecoder.withSecretKey(key).macAlgorithm(MacAlgorithm.HS256).build();
    JwtTimestampValidator expiry = new JwtTimestampValidator(Duration.ZERO);
    expiry.setClock(clock);
    decoder.setJwtValidator(
        new DelegatingOAuth2TokenValidator<>(
            expiry,
            new JwtClaimValidator<Instant>(JwtClaimNames.EXP, Objects::nonNull),
            new JwtClaimValidator<String>(JwtClaimNames.SUB, JwtService::isUuid),
            new JwtClaimValidator<String>(SESSION_CLAIM, JwtService::isUuid)));
    this.clock = clock;
  }

  public AccessToken issue(UUID accountId, UUID sessionId) {
    Instant now = clock.instant();
    Instant expiresAt = now.plus(ACCESS_LIFETIME);
    JwtClaimsSet claims =
        JwtClaimsSet.builder()
            .subject(accountId.toString())
            .claim(SESSION_CLAIM, sessionId.toString())
            .issuedAt(now)
            .expiresAt(expiresAt)
            .build();
    JwsHeader header = JwsHeader.with(MacAlgorithm.HS256).build();
    String value = encoder.encode(JwtEncoderParameters.from(header, claims)).getTokenValue();
    return new AccessToken(value, expiresAt);
  }

  /** Throws {@link JwtException} unless the token is ours, unexpired and names a session. */
  public Jwt decode(String token) {
    return decoder.decode(token);
  }

  public static UUID accountId(Jwt jwt) {
    return UUID.fromString(jwt.getSubject());
  }

  static UUID sessionId(Jwt jwt) {
    return UUID.fromString(jwt.getClaimAsString(SESSION_CLAIM));
  }

  private static boolean isUuid(String value) {
    try {
      return value != null && UUID.fromString(value).toString().equals(value);
    } catch (IllegalArgumentException e) {
      return false;
    }
  }
}
