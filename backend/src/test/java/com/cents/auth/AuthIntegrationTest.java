package com.cents.auth;

import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.cents.IntegrationTest;
import com.cents.MutableClock;
import java.time.Duration;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

class AuthIntegrationTest extends IntegrationTest {

  private static final String VERSION = "X-Cents-Client-Version";

  @Autowired MockMvc mvc;
  @Autowired ObjectMapper mapper;
  @Autowired SessionService sessions;
  @Autowired JwtService jwts;
  @Autowired JdbcClient jdbc;
  @Autowired MutableClock clock;

  private IssuedSession session;
  private String accessToken;

  @BeforeEach
  void setUp() {
    clock.reset();
    UUID accountId = UUID.randomUUID();
    jdbc.sql(
            "INSERT INTO account (id, email, password_hash, created_at) VALUES (?, ?, 'unused', now())")
        .params(accountId, accountId + "@example.com")
        .update();
    session = sessions.start(accountId);
    accessToken = jwts.issue(accountId, session.sessionId()).value();
  }

  private ResultActions refresh(String refreshToken) throws Exception {
    return mvc.perform(
        post("/v1/auth/refresh")
            .header(VERSION, "1.0.0")
            .contentType(MediaType.APPLICATION_JSON)
            .content(mapper.writeValueAsString(new AuthController.RefreshRequest(refreshToken))));
  }

  private ResultActions logout(String bearer) throws Exception {
    var request = post("/v1/auth/logout").header(VERSION, "1.0.0");
    if (bearer != null) {
      request.header("Authorization", "Bearer " + bearer);
    }
    return mvc.perform(request);
  }

  private static void expectUnauthorized(ResultActions result, String secret) throws Exception {
    result
        .andExpect(status().isUnauthorized())
        .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
        .andExpect(jsonPath("$.status").value(401))
        .andExpect(content().string(not(containsString(secret))));
  }

  @Test
  void refreshReturnsANewPairWhoseAccessTokenWorks() throws Exception {
    String body =
        refresh(session.refreshToken())
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.accessTokenExpiresAt").value("2026-01-01T00:15:00Z"))
            .andReturn()
            .getResponse()
            .getContentAsString();
    JsonNode tokens = mapper.readTree(body);

    logout(tokens.get("accessToken").asString()).andExpect(status().isNoContent());
  }

  @Test
  void reusingARefreshTokenAfterItsSuccessorWasUsedSignsTheSessionOut() throws Exception {
    String successor = refreshTokenFrom(refresh(session.refreshToken()));
    String latest = refreshTokenFrom(refresh(successor));

    expectUnauthorized(refresh(session.refreshToken()), session.refreshToken());
    expectUnauthorized(refresh(latest), latest);
    expectUnauthorized(logout(accessToken), accessToken);
  }

  @Test
  void retryingARefreshWhoseResponseWasLostSucceeds() throws Exception {
    refresh(session.refreshToken()).andExpect(status().isOk()); // Response lost on the way back.

    String body =
        refresh(session.refreshToken())
            .andExpect(status().isOk())
            .andReturn()
            .getResponse()
            .getContentAsString();
    JsonNode tokens = mapper.readTree(body);

    refresh(tokens.get("refreshToken").asString()).andExpect(status().isOk());
    logout(tokens.get("accessToken").asString()).andExpect(status().isNoContent());
  }

  private String refreshTokenFrom(ResultActions result) throws Exception {
    String body = result.andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
    return mapper.readTree(body).get("refreshToken").asString();
  }

  @Test
  void refreshFailsSixtyDaysAfterTheLastRefresh() throws Exception {
    clock.advance(Duration.ofDays(60));

    expectUnauthorized(refresh(session.refreshToken()), session.refreshToken());
  }

  @Test
  void anUnknownRefreshTokenIsUnauthorized() throws Exception {
    String unknown = RefreshTokens.generate();

    expectUnauthorized(refresh(unknown), unknown);
  }

  @Test
  void aBlankRefreshTokenIsInvalid() throws Exception {
    refresh(" ").andExpect(status().isBadRequest());
  }

  @Test
  void anAccessTokenWorksForFifteenMinutes() throws Exception {
    clock.advance(Duration.ofMinutes(15).minusSeconds(1));

    logout(accessToken).andExpect(status().isNoContent());
  }

  @Test
  void anExpiredAccessTokenIsUnauthorized() throws Exception {
    clock.advance(Duration.ofMinutes(15).plusSeconds(1));

    expectUnauthorized(logout(accessToken), accessToken);
  }

  @Test
  void aRevokedSessionIsRefusedAtOnceEvenWithAnUnexpiredAccessToken() throws Exception {
    sessions.revoke(session.sessionId());

    expectUnauthorized(logout(accessToken), accessToken);
  }

  @Test
  void logoutEndsTheSession() throws Exception {
    logout(accessToken).andExpect(status().isNoContent());

    expectUnauthorized(logout(accessToken), accessToken);
    expectUnauthorized(refresh(session.refreshToken()), session.refreshToken());
  }

  @Test
  void logoutWithoutATokenIsUnauthorized() throws Exception {
    expectUnauthorized(logout(null), "Bearer");
    expectUnauthorized(logout("garbage"), "garbage");
  }

  @Test
  void anOutdatedAppIsToldToUpdateBeforeItIsAskedToSignIn() throws Exception {
    mvc.perform(post("/v1/auth/logout")).andExpect(status().isUpgradeRequired());
  }

  @Test
  void healthNeedsNoToken() throws Exception {
    mvc.perform(get("/actuator/health"))
        .andExpect(status().isOk())
        .andExpect(header().doesNotExist("WWW-Authenticate"));
  }
}
