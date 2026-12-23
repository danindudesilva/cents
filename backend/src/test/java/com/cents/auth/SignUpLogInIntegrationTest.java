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
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.stream.IntStream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

class SignUpLogInIntegrationTest extends IntegrationTest {

  private static final String VERSION = "X-Cents-Client-Version";
  private static final String PASSWORD = "correct horse battery";
  private static final String WRONG = "wrong horse battery";
  private static final String TAKEN = "An account with this email already exists";
  private static final String INCORRECT = "Email or password is incorrect";
  private static final String LOCKED = "Too many attempts. Try again in 15 minutes";

  @Autowired MockMvc mvc;
  @Autowired ObjectMapper mapper;
  @Autowired JdbcClient jdbc;
  @Autowired MutableClock clock;
  @Autowired AccountService accounts;

  private String email;

  @BeforeEach
  void setUp() {
    clock.reset();
    email = "user-" + UUID.randomUUID() + "@example.com";
  }

  private ResultActions signUp(String email, String password) throws Exception {
    return send("/v1/auth/signup", email, password);
  }

  private ResultActions logIn(String email, String password) throws Exception {
    return send("/v1/auth/login", email, password);
  }

  private ResultActions send(String path, String email, String password) throws Exception {
    return mvc.perform(
        post(path)
            .header(VERSION, "1.0.0")
            .contentType(MediaType.APPLICATION_JSON)
            .content(mapper.writeValueAsString(Map.of("email", email, "password", password))));
  }

  /** Both tokens work: the refresh token rotates and the access token is accepted. */
  private void expectSignedIn(ResultActions result) throws Exception {
    JsonNode tokens = mapper.readTree(result.andReturn().getResponse().getContentAsString());
    mvc.perform(
            post("/v1/auth/refresh")
                .header(VERSION, "1.0.0")
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    mapper.writeValueAsString(
                        Map.of("refreshToken", tokens.get("refreshToken").asString()))))
        .andExpect(status().isOk());
    mvc.perform(
            post("/v1/auth/logout")
                .header(VERSION, "1.0.0")
                .header("Authorization", "Bearer " + tokens.get("accessToken").asString()))
        .andExpect(status().isNoContent());
  }

  private long accountsWithEmail(String normalised) {
    return jdbc.sql("SELECT count(*) FROM account WHERE email = ?")
        .param(normalised)
        .query(Long.class)
        .single();
  }

  private void failLogIns(String email, int times) throws Exception {
    for (int i = 0; i < times; i++) {
      logIn(email, WRONG).andExpect(status().isBadRequest());
    }
  }

  private void expectLocked(ResultActions result) throws Exception {
    result.andExpect(status().isTooManyRequests()).andExpect(jsonPath("$.detail").value(LOCKED));
  }

  // AC-AUTH-01

  @Test
  void signingUpCreatesTheAccountAndSignsIn() throws Exception {
    ResultActions result =
        signUp(email, PASSWORD)
            .andExpect(status().isCreated())
            .andExpect(jsonPath("$.accessTokenExpiresAt").value("2026-01-01T00:15:00Z"));

    expectSignedIn(result);
    assertThat(accountsWithEmail(email)).isOne();
  }

  @Test
  void theEmailIsStoredTrimmedAndLowerCased() throws Exception {
    signUp("  " + email.toUpperCase() + " ", PASSWORD).andExpect(status().isCreated());

    assertThat(accountsWithEmail(email)).isOne();
  }

  @Test
  void thePasswordIsStoredAsAnArgon2idHash() throws Exception {
    signUp(email, PASSWORD).andExpect(status().isCreated());

    String hash =
        jdbc.sql("SELECT password_hash FROM account WHERE email = ?")
            .param(email)
            .query(String.class)
            .single();
    assertThat(hash).startsWith("$argon2id$").doesNotContain(PASSWORD);
  }

  @Test
  void passwordsOfTenAndOneHundredTwentyEightCharactersAreAccepted() throws Exception {
    signUp(email, "a".repeat(10)).andExpect(status().isCreated());
    signUp("long-" + email, "a".repeat(128)).andExpect(status().isCreated());
  }

  /** Characters, not UTF-16 units: each emoji is one character but two units. */
  @Test
  void passwordLengthCountsCharacters() throws Exception {
    signUp(email, "😀".repeat(128)).andExpect(status().isCreated());
    signUp("short-" + email, "😀".repeat(9)).andExpect(status().isBadRequest());
  }

  @Test
  void aPasswordOverOneHundredTwentyEightCharactersIsRejected() throws Exception {
    String password = "a".repeat(129);

    signUp(email, password)
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.errors[0].field").value("password"))
        .andExpect(jsonPath("$.errors[0].message").value("Use at most 128 characters"))
        .andExpect(content().string(not(containsString(password))));
    assertThat(accountsWithEmail(email)).isZero();
  }

  @Test
  void anInvalidEmailIsRejected() throws Exception {
    signUp("not-an-email", PASSWORD)
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.errors[0].field").value("email"));
  }

  // AC-AUTH-02

  @Test
  void anEmailAlreadyRegisteredInAnyCaseOrSpacingIsRefused() throws Exception {
    signUp(email, PASSWORD).andExpect(status().isCreated());

    signUp(" " + email.toUpperCase() + "  ", "another password")
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.detail").value(TAKEN));
    assertThat(accountsWithEmail(email)).isOne();
  }

  // AC-AUTH-03 (the confirmation check is on the phone, T18)

  @Test
  void aPasswordUnderTenCharactersIsRejectedWithAFieldError() throws Exception {
    String password = "nine char";

    signUp(email, password)
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.errors[0].field").value("password"))
        .andExpect(jsonPath("$.errors[0].message").value("Use at least 10 characters"))
        .andExpect(content().string(not(containsString(password))));
    assertThat(accountsWithEmail(email)).isZero();
  }

  // AC-AUTH-04

  @Test
  void correctCredentialsSignIn() throws Exception {
    signUp(email, PASSWORD).andExpect(status().isCreated());

    ResultActions result =
        logIn("  " + email.toUpperCase(), PASSWORD)
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.accessTokenExpiresAt").value("2026-01-01T00:15:00Z"));

    expectSignedIn(result);
  }

  // AC-AUTH-05

  @Test
  void aWrongPasswordAndAnUnknownEmailGetTheSameAnswer() throws Exception {
    signUp(email, PASSWORD).andExpect(status().isCreated());

    String wrongPassword =
        logIn(email, WRONG)
            .andExpect(status().isBadRequest())
            .andExpect(header().doesNotExist("WWW-Authenticate"))
            .andExpect(jsonPath("$.errors").doesNotExist())
            .andExpect(jsonPath("$.detail").value(INCORRECT))
            .andReturn()
            .getResponse()
            .getContentAsString();
    String unknownEmail =
        logIn("nobody-" + email, PASSWORD)
            .andExpect(status().isBadRequest())
            .andReturn()
            .getResponse()
            .getContentAsString();

    assertThat(unknownEmail).isEqualTo(wrongPassword).doesNotContain(WRONG, PASSWORD);
  }

  // AC-AUTH-06

  @Test
  void fiveFailuresLockTheEmailForFifteenMinutesEvenWithTheCorrectPassword() throws Exception {
    signUp(email, PASSWORD).andExpect(status().isCreated());
    failLogIns(email, 4);
    clock.advance(Duration.ofMinutes(14));
    failLogIns(email, 1); // The 5th failure, 14 minutes after the 1st.

    expectLocked(logIn(email, PASSWORD));
    expectLocked(logIn(" " + email.toUpperCase(), PASSWORD));

    clock.advance(Duration.ofMinutes(10));
    expectLocked(logIn(email, WRONG)); // Attempts while locked don't extend the lock.
    clock.advance(Duration.ofMinutes(5).minusSeconds(1));
    expectLocked(logIn(email, PASSWORD));

    clock.advance(Duration.ofSeconds(1)); // 15 minutes after the 5th failure.
    logIn(email, PASSWORD).andExpect(status().isOk());
  }

  @Test
  void failuresMoreThanFifteenMinutesOldDoNotCount() throws Exception {
    signUp(email, PASSWORD).andExpect(status().isCreated());
    failLogIns(email, 1);
    clock.advance(Duration.ofMinutes(10));
    failLogIns(email, 3);
    clock.advance(Duration.ofMinutes(5)); // The 1st failure is now 15 minutes old.
    failLogIns(email, 1);

    logIn(email, PASSWORD).andExpect(status().isOk());
  }

  @Test
  void fiveFailuresWithinAnyFifteenMinutesLock() throws Exception {
    signUp(email, PASSWORD).andExpect(status().isCreated());
    failLogIns(email, 1);
    clock.advance(Duration.ofMinutes(10));
    failLogIns(email, 3);
    clock.advance(Duration.ofMinutes(6)); // The 1st failure has expired; three remain.
    failLogIns(email, 2);

    expectLocked(logIn(email, PASSWORD));
  }

  @Test
  void aSuccessfulLogInClearsTheFailures() throws Exception {
    signUp(email, PASSWORD).andExpect(status().isCreated());
    failLogIns(email, 4);
    logIn(email, PASSWORD).andExpect(status().isOk());
    failLogIns(email, 4);

    logIn(email, PASSWORD).andExpect(status().isOk());
  }

  @Test
  void anUnregisteredEmailIsLockedTooSoLockoutRevealsNothing() throws Exception {
    failLogIns(email, 5);

    expectLocked(logIn(email, PASSWORD));
  }

  @Test
  void theLockIsKeptInPostgresPerNormalisedEmail() throws Exception {
    failLogIns(" " + email.toUpperCase(), 5);

    OffsetDateTime lockedUntil =
        jdbc.sql("SELECT locked_until FROM login_lockout WHERE email = ?")
            .param(email)
            .query(OffsetDateTime.class)
            .single();
    assertThat(lockedUntil.toInstant()).isEqualTo(MutableClock.START.plus(Duration.ofMinutes(15)));
  }

  @Test
  void aBlankLogInIsInvalid() throws Exception {
    logIn(" ", " ").andExpect(status().isBadRequest());
  }

  /** The email is the lockout key, so its length is capped before it reaches Postgres. */
  @Test
  void anOverlongLogInEmailIsInvalid() throws Exception {
    logIn("a".repeat(250) + "@example.com", PASSWORD).andExpect(status().isBadRequest());
  }

  private List<AccountService.LogInStatus> logInAtOnce(String password, int times)
      throws Exception {
    List<Callable<AccountService.LogInStatus>> logIns =
        IntStream.range(0, times)
            .<Callable<AccountService.LogInStatus>>mapToObj(
                i -> () -> accounts.logIn(email, password).status())
            .toList();
    try (ExecutorService pool = Executors.newFixedThreadPool(times)) {
      List<AccountService.LogInStatus> statuses = new ArrayList<>();
      for (Future<AccountService.LogInStatus> result : pool.invokeAll(logIns)) {
        statuses.add(result.get()); // Rethrows anything a login threw.
      }
      return statuses;
    }
  }

  @Test
  void concurrentFailuresAreEachCountedSoTheFifthLocks() throws Exception {
    signUp(email, PASSWORD).andExpect(status().isCreated());

    List<AccountService.LogInStatus> statuses = logInAtOnce(WRONG, 8);

    assertThat(statuses)
        .filteredOn(s -> s == AccountService.LogInStatus.WRONG_CREDENTIALS)
        .hasSize(5);
    assertThat(statuses).filteredOn(s -> s == AccountService.LogInStatus.LOCKED_OUT).hasSize(3);
  }

  /** A successful login clears the email's row while the others wait to lock it. */
  @Test
  void concurrentSuccessfulLogInsAfterAFailureAllSignIn() throws Exception {
    signUp(email, PASSWORD).andExpect(status().isCreated());
    failLogIns(email, 1);

    assertThat(logInAtOnce(PASSWORD, 8)).containsOnly(AccountService.LogInStatus.SIGNED_IN);
  }
}
