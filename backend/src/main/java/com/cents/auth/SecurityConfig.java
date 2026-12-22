package com.cents.auth;

import jakarta.servlet.http.HttpServletResponse;
import java.util.Map;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.oauth2.jwt.BadJwtException;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.web.AuthenticationEntryPoint;
import org.springframework.security.web.SecurityFilterChain;
import tools.jackson.databind.ObjectMapper;

/**
 * Every request except health, sign up, log in and refresh needs a valid access token whose session
 * is still active, so revocation takes effect at once (ADR-003).
 */
@Configuration(proxyBeanMethods = false)
class SecurityConfig {

  static final String SIGN_IN_AGAIN = "Sign in to resume sync";

  @Bean
  SecurityFilterChain securityFilterChain(HttpSecurity http, ObjectMapper mapper) {
    AuthenticationEntryPoint unauthorized =
        (request, response, ex) -> writeUnauthorized(response, mapper);
    return http.csrf(csrf -> csrf.disable())
        .sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
        .authorizeHttpRequests(requests ->
            requests
                .requestMatchers("/actuator/**", "/error")
                .permitAll()
                .requestMatchers(
                    HttpMethod.POST, "/v1/auth/signup", "/v1/auth/login", "/v1/auth/refresh")
                .permitAll()
                .anyRequest()
                .authenticated())
        .oauth2ResourceServer(
            oauth -> oauth.jwt(Customizer.withDefaults()).authenticationEntryPoint(unauthorized))
        .exceptionHandling(e -> e.authenticationEntryPoint(unauthorized))
        .build();
  }

  /** One primary-key read per request: a signed-out session is refused before it expires. */
  @Bean
  JwtDecoder jwtDecoder(JwtService jwts, SessionService sessions) {
    return token -> {
      Jwt jwt = jwts.decode(token);
      if (!sessions.isActive(JwtService.sessionId(jwt))) {
        throw new BadJwtException("Session is no longer active");
      }
      return jwt;
    };
  }

  /** Filters run before the controller advice, so the problem+json is written here. */
  private static void writeUnauthorized(HttpServletResponse response, ObjectMapper mapper)
      throws java.io.IOException {
    HttpStatus status = HttpStatus.UNAUTHORIZED;
    response.setStatus(status.value());
    response.setHeader(HttpHeaders.WWW_AUTHENTICATE, "Bearer");
    response.setContentType(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
    mapper.writeValue(
        response.getOutputStream(),
        Map.of(
            "type",
            "about:blank",
            "title",
            status.getReasonPhrase(),
            "status",
            status.value(),
            "detail",
            SIGN_IN_AGAIN));
  }
}
