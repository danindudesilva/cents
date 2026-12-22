package com.cents.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.cents.IntegrationTest;
import com.cents.MutableClock;
import com.cents.auth.AccountService.ChangePasswordOutcome;
import java.time.Duration;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/** Change password (ADR-003 amendment, #29). "Phones" are separate sessions of one account. */
class ChangePasswordIntegrationTest extends IntegrationTest {

  private static final String VERSION = "X-Cents-Client-Version";
  private static final String PASSWORD = "correct horse battery";
  private static final String NEW_PASSWORD = "brand new staple";
  private static final String WRONG = "wrong horse battery";
  private static final String INCORRECT_CURRENT = "Current password is incorrect";
  private static final String SAME_PASSWORD = "Choose a password different from your current one";
  private static final String LOCKED = "Too many attempts. Try again in 15 minutes";
  private static final String SIGN_IN_AGAIN = "Sign in to resume sync";

  @Autowired MockMvc mvc;
  @Autowired ObjectMapper mapper;
  @Autowired MutableClock clock;
  @Autowired JdbcClient jdbc;
  @Autowired TransactionTemplate transactions;
  @Autowired AccountService accounts;
  @Autowired SessionService sessions;

  private String email;

  @BeforeEach
  void setUp() {
    clock.reset();
    email = "user-" + UUID.randomUUID() + "@example.com";
  }

  // Helpers

  private JsonNode signUp(String email) throws Exception {
    return tokens(credentials("/v1/auth/signup", email, PASSWORD).andExpect(status().isCreated()));
  }

  private JsonNode logIn(String password) throws Exception {
    return tokens(logInAs(password).andExpect(status().isOk()));
  }

  private ResultActions logInAs(String password) throws Exception {
    return credentials("/v1/auth/login", email, password);
  }

  private ResultActions credentials(String path, String email, String password) throws Exception {
    return mvc.perform(json(post(path), Map.of("email", email, "password", password)));
  }

  private ResultActions changePassword(JsonNode phone, String current, String next)
      throws Exception {
    return changePassword(bearer(phone), current, next);
  }

  private ResultActions changePassword(String authorization, String current, String next)
      throws Exception {
    MockHttpServletRequestBuilder request = post("/v1/auth/password");
    if (authorization != null) {
      request.header("Authorization", authorization);
    }
    return mvc.perform(json(request, Map.of("currentPassword", current, "newPassword", next)));
  }

  private ResultActions refresh(JsonNode phone) throws Exception {
    return mvc.perform(
        json(
            post("/v1/auth/refresh"),
            Map.of("refreshToken", phone.get("refreshToken").asString())));
  }

  private ResultActions logout(JsonNode phone) throws Exception {
    return mvc.perform(
        post("/v1/auth/logout").header(VERSION, "1.0.0").header("Authorization", bearer(phone)));
  }

  private MockHttpServletRequestBuilder json(
      MockHttpServletRequestBuilder request, Map<String, String> body) {
    return request
        .header(VERSION, "1.0.0")
        .contentType(MediaType.APPLICATION_JSON)
        .content(mapper.writeValueAsString(body));
  }

  private JsonNode tokens(ResultActions result) throws Exception {
    return mapper.readTree(result.andReturn().getResponse().getContentAsString());
  }

  private static String bearer(JsonNode phone) {
    return "Bearer " + phone.get("accessToken").asString();
  }

  private void expectSignedOut(JsonNode phone) throws Exception {
    logout(phone)
        .andExpect(status().isUnauthorized())
        .andExpect(jsonPath("$.detail").value(SIGN_IN_AGAIN));
    refresh(phone).andExpect(status().isUnauthorized());
  }

  /** The access token is accepted, and the refresh token still rotates. */
  private void expectSignedIn(JsonNode phone) throws Exception {
    refresh(phone).andExpect(status().isOk());
    logout(phone).andExpect(status().isNoContent());
  }

  private void expectPasswordUnchanged() throws Exception {
    logInAs(PASSWORD).andExpect(status().isOk());
  }

  private void failChangePassword(JsonNode phone, int times) throws Exception {
    for (int i = 0; i < times; i++) {
      changePassword(phone, WRONG, NEW_PASSWORD).andExpect(status().isForbidden());
    }
  }

  private void expectLocked(ResultActions result) throws Exception {
    result.andExpect(status().isTooManyRequests()).andExpect(jsonPath("$.detail").value(LOCKED));
  }

  private UUID accountId() {
    return jdbc.sql("SELECT id FROM account WHERE email = ?")
        .param(email)
        .query(UUID.class)
        .single();
  }

  /**
   * Changes the password to NEW_PASSWORD from {@code session} and holds the transaction open while
   * {@code concurrent} runs, until it waits on a lock. Returns {@code concurrent}'s outcome.
   */
  private <T> T whileAChangeIsUncommitted(UUID account, UUID session, Callable<T> concurrent)
      throws Exception {
    CountDownLatch changed = new CountDownLatch(1);
    CountDownLatch commit = new CountDownLatch(1);
    try (ExecutorService pool = Executors.newFixedThreadPool(2)) {
      Future<?> first =
          pool.submit(() ->
              transactions.executeWithoutResult(status -> {
                assertThat(accounts.changePassword(account, session, PASSWORD, NEW_PASSWORD))
                    .isEqualTo(ChangePasswordOutcome.CHANGED);
                changed.countDown();
                await(commit);
              }));
      await(changed);
      Future<T> second = pool.submit(concurrent);
      waitUntilABackendWaitsOnALock();
      commit.countDown();
      first.get();
      return second.get();
    }
  }

  private static void await(CountDownLatch latch) {
    try {
      latch.await();
    } catch (InterruptedException e) {
      throw new IllegalStateException(e);
    }
  }

  private void waitUntilABackendWaitsOnALock() throws InterruptedException {
    for (int i = 0; i < 100; i++) {
      boolean waiting =
          jdbc.sql("SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock')")
              .query(Boolean.class)
              .single();
      if (waiting) {
        return;
      }
      Thread.sleep(50);
    }
    throw new IllegalStateException("The second change never waited on the lockout row");
  }

  // AC-AUTH-10

  @Test
  void theNewPasswordLogsInAndTheOldOneNoLongerDoes() throws Exception {
    JsonNode phone = signUp(email);

    changePassword(phone, PASSWORD, NEW_PASSWORD).andExpect(status().isNoContent());

    logInAs(NEW_PASSWORD).andExpect(status().isOk());
    logInAs(PASSWORD).andExpect(status().isUnauthorized());
  }

  @Test
  void everyOtherPhoneIsSignedOutAtOnce() throws Exception {
    JsonNode thisPhone = signUp(email);
    JsonNode otherPhone = logIn(PASSWORD);
    JsonNode thirdPhone = logIn(PASSWORD);

    changePassword(thisPhone, PASSWORD, NEW_PASSWORD).andExpect(status().isNoContent());

    expectSignedOut(otherPhone);
    expectSignedOut(thirdPhone);
  }

  @Test
  void thisPhoneStaysSignedIn() throws Exception {
    JsonNode thisPhone = signUp(email);
    logIn(PASSWORD);

    changePassword(thisPhone, PASSWORD, NEW_PASSWORD).andExpect(status().isNoContent());

    expectSignedIn(thisPhone);
  }

  @Test
  void anotherAccountsPhonesStaySignedIn() throws Exception {
    JsonNode stranger = signUp("other-" + email);
    JsonNode phone = signUp(email);

    changePassword(phone, PASSWORD, NEW_PASSWORD).andExpect(status().isNoContent());

    expectSignedIn(stranger);
  }

  /** No retry rule until change password takes an Idempotency-Key (#33, ADR-003). */
  @Test
  void aRetryAfterALostResponseIsRefusedAndTheNewPasswordStays() throws Exception {
    JsonNode phone = signUp(email);
    changePassword(phone, PASSWORD, NEW_PASSWORD).andExpect(status().isNoContent());

    changePassword(phone, PASSWORD, NEW_PASSWORD)
        .andExpect(status().isForbidden())
        .andExpect(jsonPath("$.detail").value(INCORRECT_CURRENT));

    logInAs(NEW_PASSWORD).andExpect(status().isOk());
  }

  @Test
  void aNewPasswordUnderTenCharactersIsRejectedWithAFieldError() throws Exception {
    JsonNode phone = signUp(email);
    String tooShort = "nine char";

    changePassword(phone, PASSWORD, tooShort)
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.errors[0].field").value("newPassword"))
        .andExpect(jsonPath("$.errors[0].message").value("Use at least 10 characters"))
        .andExpect(content().string(not(containsString(tooShort))));
    expectPasswordUnchanged();
  }

  @Test
  void aNewPasswordOverOneHundredTwentyEightCharactersIsRejected() throws Exception {
    JsonNode phone = signUp(email);

    changePassword(phone, PASSWORD, "a".repeat(129))
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.errors[0].field").value("newPassword"))
        .andExpect(jsonPath("$.errors[0].message").value("Use at most 128 characters"));
    expectPasswordUnchanged();
  }

  @Test
  void changingThePasswordNeedsAnAccessToken() throws Exception {
    signUp(email);

    changePassword((String) null, PASSWORD, NEW_PASSWORD).andExpect(status().isUnauthorized());
    expectPasswordUnchanged();
  }

  // AC-AUTH-11

  /** 403, not 401: the token is valid, and the app treats 401 as signed out (ADR-003). */
  @Test
  void aWrongCurrentPasswordIsRefusedAndChangesNothing() throws Exception {
    JsonNode thisPhone = signUp(email);
    JsonNode otherPhone = logIn(PASSWORD);

    changePassword(thisPhone, WRONG, NEW_PASSWORD)
        .andExpect(status().isForbidden())
        .andExpect(jsonPath("$.detail").value(INCORRECT_CURRENT))
        .andExpect(content().string(not(containsString(WRONG))))
        .andExpect(content().string(not(containsString(NEW_PASSWORD))));

    expectPasswordUnchanged();
    expectSignedIn(thisPhone);
    expectSignedIn(otherPhone);
  }

  /** Not mistaken for a retry: a wrong current password is refused whatever the new one is. */
  @Test
  void aWrongCurrentPasswordIsRefusedEvenWhenTheNewOneIsTheStoredPassword() throws Exception {
    JsonNode thisPhone = signUp(email);
    JsonNode otherPhone = logIn(PASSWORD);

    changePassword(thisPhone, WRONG, PASSWORD)
        .andExpect(status().isForbidden())
        .andExpect(jsonPath("$.detail").value(INCORRECT_CURRENT));

    expectSignedIn(otherPhone);
  }

  /**
   * Phone A's change holds the lock while phone B's waits. A signed B out, so B must not overwrite
   * A's password, even though B's current password was right when it started.
   */
  @Test
  void aChangeThatWaitedOnAnotherPhonesChangeFindsItselfSignedOut() throws Exception {
    signUp(email);
    UUID account = accountId();
    UUID phoneA = sessions.start(account).sessionId();
    UUID phoneB = sessions.start(account).sessionId();

    ChangePasswordOutcome second =
        whileAChangeIsUncommitted(
            account,
            phoneA,
            () -> accounts.changePassword(account, phoneB, PASSWORD, "phone b's new"));

    assertThat(second).isEqualTo(ChangePasswordOutcome.SESSION_ENDED);
    logInAs(NEW_PASSWORD).andExpect(status().isOk());
    assertThat(sessions.isActive(phoneA)).isTrue();
  }

  /** Over HTTP: the same response as a revoked token at the filter, so the app signs out (E9). */
  @Test
  void aPhoneSignedOutWhileItsChangeWaitedGetsTheSignedOutResponse() throws Exception {
    signUp(email);
    UUID account = accountId();
    UUID phoneA = sessions.start(account).sessionId();
    JsonNode phoneB = logIn(PASSWORD);

    ResultActions second =
        whileAChangeIsUncommitted(
            account, phoneA, () -> changePassword(phoneB, PASSWORD, "phone b's new"));

    second
        .andExpect(status().isUnauthorized())
        .andExpect(header().string("WWW-Authenticate", "Bearer"))
        .andExpect(jsonPath("$.detail").value(SIGN_IN_AGAIN));
    logInAs(NEW_PASSWORD).andExpect(status().isOk());
  }

  /** A double submit from one phone: the second checks against the hash the first stored. */
  @Test
  void aChangeThatWaitedOnTheSamePhonesChangeChecksTheNewHash() throws Exception {
    signUp(email);
    UUID account = accountId();
    UUID phone = sessions.start(account).sessionId();

    ChangePasswordOutcome second =
        whileAChangeIsUncommitted(
            account,
            phone,
            () -> accounts.changePassword(account, phone, PASSWORD, "second new one"));

    assertThat(second).isEqualTo(ChangePasswordOutcome.WRONG_CURRENT_PASSWORD);
    logInAs(NEW_PASSWORD).andExpect(status().isOk());
  }

  // AC-AUTH-13

  @Test
  void aNewPasswordEqualToTheCurrentOneIsRejected() throws Exception {
    JsonNode thisPhone = signUp(email);
    JsonNode otherPhone = logIn(PASSWORD);

    changePassword(thisPhone, PASSWORD, PASSWORD)
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.errors[0].field").value("newPassword"))
        .andExpect(jsonPath("$.errors[0].message").value(SAME_PASSWORD))
        .andExpect(content().string(not(containsString(PASSWORD))));

    expectPasswordUnchanged();
    expectSignedIn(otherPhone);
  }

  // AC-AUTH-14

  @Test
  void fiveWrongCurrentPasswordsLockChangePasswordAndLogInForFifteenMinutes() throws Exception {
    JsonNode phone = signUp(email);
    failChangePassword(phone, AccountService.MAX_FAILURES);

    expectLocked(changePassword(phone, PASSWORD, NEW_PASSWORD));
    expectLocked(logInAs(PASSWORD));

    clock.advance(AccountService.LOCKOUT_WINDOW.minusSeconds(1));
    expectLocked(changePassword(phone, PASSWORD, NEW_PASSWORD));

    clock.advance(Duration.ofSeconds(1)); // 15 minutes after the 5th failure.
    // The attempts with the correct password while locked changed nothing.
    expectPasswordUnchanged();
    changePassword(phone, PASSWORD, NEW_PASSWORD).andExpect(status().isNoContent());
  }

  @Test
  void failedLogInsAndWrongCurrentPasswordsShareOneCount() throws Exception {
    JsonNode phone = signUp(email);
    for (int i = 0; i < 3; i++) {
      logInAs(WRONG).andExpect(status().isUnauthorized());
    }
    failChangePassword(phone, 2);

    expectLocked(changePassword(phone, PASSWORD, NEW_PASSWORD));
  }

  @Test
  void wrongCurrentPasswordsUseTheSlidingWindow() throws Exception {
    JsonNode phone = signUp(email);
    failChangePassword(phone, 4);
    clock.advance(Duration.ofMinutes(16)); // All four have expired.
    phone = tokens(refresh(phone).andExpect(status().isOk())); // So has the access token.

    failChangePassword(phone, 4);

    changePassword(phone, PASSWORD, NEW_PASSWORD).andExpect(status().isNoContent());
  }

  @Test
  void aSuccessfulChangeClearsTheFailures() throws Exception {
    JsonNode phone = signUp(email);
    failChangePassword(phone, 4);

    changePassword(phone, PASSWORD, NEW_PASSWORD).andExpect(status().isNoContent());
    for (int i = 0; i < 4; i++) {
      logInAs(WRONG).andExpect(status().isUnauthorized());
    }

    logInAs(NEW_PASSWORD).andExpect(status().isOk());
  }
}
