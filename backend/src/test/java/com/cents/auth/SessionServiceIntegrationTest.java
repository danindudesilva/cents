package com.cents.auth;

import static org.assertj.core.api.Assertions.assertThat;

import com.cents.IntegrationTest;
import com.cents.MutableClock;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

class SessionServiceIntegrationTest extends IntegrationTest {

  private static final Duration SIXTY_DAYS = Duration.ofDays(60);

  @Autowired SessionService sessions;
  @Autowired JdbcClient jdbc;
  @Autowired MutableClock clock;

  private UUID accountId;

  @BeforeEach
  void setUp() {
    clock.reset();
    accountId = UUID.randomUUID();
    jdbc.sql("INSERT INTO account (id, email, created_at) VALUES (?, ?, now())")
        .params(accountId, accountId + "@example.com")
        .update();
  }

  private Instant expiresAt(UUID sessionId) {
    return jdbc.sql("SELECT expires_at FROM session WHERE id = ?")
        .param(sessionId)
        .query(OffsetDateTime.class)
        .single()
        .toInstant();
  }

  @Test
  void startCreatesAnActiveSixtyDaySession() {
    IssuedSession started = sessions.start(accountId);

    assertThat(started.accountId()).isEqualTo(accountId);
    assertThat(sessions.isActive(started.sessionId())).isTrue();
    assertThat(expiresAt(started.sessionId())).isEqualTo(MutableClock.START.plus(SIXTY_DAYS));
  }

  @Test
  void storesOnlyTheSha256HashOfTheRefreshToken() {
    IssuedSession started = sessions.start(accountId);

    List<byte[]> stored =
        jdbc.sql("SELECT hash FROM session_token WHERE session_id = ?")
            .param(started.sessionId())
            .query(byte[].class)
            .list();
    assertThat(stored).containsExactly(RefreshTokens.hash(started.refreshToken()));
  }

  @Test
  void refreshRotatesTheTokenAndExtendsTheSession() {
    IssuedSession started = sessions.start(accountId);
    clock.advance(Duration.ofDays(10));

    IssuedSession refreshed = sessions.refresh(started.refreshToken()).orElseThrow();

    assertThat(refreshed.sessionId()).isEqualTo(started.sessionId());
    assertThat(refreshed.accountId()).isEqualTo(accountId);
    assertThat(refreshed.refreshToken()).isNotEqualTo(started.refreshToken());
    assertThat(expiresAt(started.sessionId())).isEqualTo(clock.instant().plus(SIXTY_DAYS));
  }

  @Test
  void aSessionRefreshedWithinSixtyDaysStaysAliveBeyondTheFirstSixty() {
    IssuedSession current = sessions.start(accountId);

    clock.advance(Duration.ofDays(59));
    current = sessions.refresh(current.refreshToken()).orElseThrow();
    clock.advance(Duration.ofDays(59));

    assertThat(sessions.refresh(current.refreshToken())).isPresent();
  }

  @Test
  void refreshFailsSixtyDaysAfterTheLastRefresh() {
    IssuedSession started = sessions.start(accountId);
    clock.advance(SIXTY_DAYS);

    assertThat(sessions.refresh(started.refreshToken())).isEmpty();
    assertThat(sessions.isActive(started.sessionId())).isFalse();
  }

  @Test
  void refreshSucceedsOneSecondBeforeExpiry() {
    IssuedSession started = sessions.start(accountId);
    clock.advance(SIXTY_DAYS.minusSeconds(1));

    assertThat(sessions.refresh(started.refreshToken())).isPresent();
  }

  @Test
  void reusingAnOldTokenRevokesTheSession() {
    IssuedSession started = sessions.start(accountId);
    IssuedSession refreshed = sessions.refresh(started.refreshToken()).orElseThrow();

    assertThat(sessions.refresh(started.refreshToken())).isEmpty();
    assertThat(sessions.isActive(started.sessionId())).isFalse();
    assertThat(sessions.refresh(refreshed.refreshToken())).isEmpty();
  }

  @Test
  void rejectsAnUnknownTokenWithoutTouchingOtherSessions() {
    IssuedSession started = sessions.start(accountId);

    assertThat(sessions.refresh(RefreshTokens.generate())).isEmpty();
    assertThat(sessions.refresh("not a token")).isEmpty();
    assertThat(sessions.isActive(started.sessionId())).isTrue();
  }

  @Test
  void revokeEndsTheSessionAtOnce() {
    IssuedSession started = sessions.start(accountId);

    sessions.revoke(started.sessionId());

    assertThat(sessions.isActive(started.sessionId())).isFalse();
    assertThat(sessions.refresh(started.refreshToken())).isEmpty();
  }

  @Test
  void revokeLeavesTheAccountsOtherSessionsActive() {
    IssuedSession phoneA = sessions.start(accountId);
    IssuedSession phoneB = sessions.start(accountId);

    sessions.revoke(phoneA.sessionId());

    assertThat(sessions.isActive(phoneB.sessionId())).isTrue();
  }

  @Test
  void anUnknownSessionIsNotActive() {
    assertThat(sessions.isActive(UUID.randomUUID())).isFalse();
  }

  @Test
  /**
   * Until T07's grace rule, the second refresh counts as reuse: one succeeds, then the session is
   * revoked. T07 is expected to change this test.
   */
  void twoConcurrentRefreshesOfOneTokenSucceedOnceThenRevoke() throws Exception {
    IssuedSession started = sessions.start(accountId);
    CountDownLatch go = new CountDownLatch(1);
    Callable<Optional<IssuedSession>> refresh =
        () -> {
          go.await();
          return sessions.refresh(started.refreshToken());
        };

    try (ExecutorService pool = Executors.newFixedThreadPool(2)) {
      Future<Optional<IssuedSession>> first = pool.submit(refresh);
      Future<Optional<IssuedSession>> second = pool.submit(refresh);
      go.countDown();

      long succeeded =
          List.of(first.get(), second.get()).stream().filter(Optional::isPresent).count();
      assertThat(succeeded).isEqualTo(1);
    }
    assertThat(sessions.isActive(started.sessionId())).isFalse();
  }
}
