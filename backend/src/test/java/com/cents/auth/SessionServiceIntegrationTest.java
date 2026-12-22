package com.cents.auth;

import static org.assertj.core.api.Assertions.assertThat;

import com.cents.IntegrationTest;
import com.cents.MutableClock;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.HexFormat;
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
import org.springframework.transaction.support.TransactionTemplate;

class SessionServiceIntegrationTest extends IntegrationTest {

  private static final Duration SIXTY_DAYS = Duration.ofDays(60);

  @Autowired SessionService sessions;
  @Autowired JdbcClient jdbc;
  @Autowired MutableClock clock;
  @Autowired TransactionTemplate transactions;

  private UUID accountId;

  @BeforeEach
  void setUp() {
    clock.reset();
    accountId = UUID.randomUUID();
    jdbc.sql(
            "INSERT INTO account (id, email, password_hash, created_at) VALUES (?, ?, 'unused', now())")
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
  void reusingAnOldTokenAfterItsSuccessorWasUsedRevokesTheSession() {
    IssuedSession started = sessions.start(accountId);
    IssuedSession refreshed = sessions.refresh(started.refreshToken()).orElseThrow();
    IssuedSession latest = sessions.refresh(refreshed.refreshToken()).orElseThrow();

    assertThat(sessions.refresh(started.refreshToken())).isEmpty();
    assertThat(sessions.isActive(started.sessionId())).isFalse();
    assertThat(sessions.refresh(latest.refreshToken())).isEmpty();
  }

  @Test
  void retryingTheOldTokenAfterALostResponseRotatesAgain() {
    IssuedSession started = sessions.start(accountId);
    sessions.refresh(started.refreshToken()).orElseThrow(); // Response lost on the way back.
    clock.advance(Duration.ofMinutes(1));

    IssuedSession retried = sessions.refresh(started.refreshToken()).orElseThrow();

    assertThat(retried.sessionId()).isEqualTo(started.sessionId());
    assertThat(sessions.isActive(started.sessionId())).isTrue();
    assertThat(expiresAt(started.sessionId())).isEqualTo(clock.instant().plus(SIXTY_DAYS));
    assertThat(sessions.refresh(retried.refreshToken())).isPresent();
  }

  @Test
  void theDiscardedSuccessorNoLongerWorksAndRevokesIfPresented() {
    IssuedSession started = sessions.start(accountId);
    IssuedSession lost = sessions.refresh(started.refreshToken()).orElseThrow();
    IssuedSession retried = sessions.refresh(started.refreshToken()).orElseThrow();

    assertThat(sessions.refresh(lost.refreshToken())).isEmpty();
    assertThat(sessions.isActive(started.sessionId())).isFalse();
    assertThat(sessions.refresh(retried.refreshToken())).isEmpty();
  }

  @Test
  void retryingTheSameOldTokenSeveralTimesKeepsWorking() {
    IssuedSession started = sessions.start(accountId);
    sessions.refresh(started.refreshToken()).orElseThrow();
    sessions.refresh(started.refreshToken()).orElseThrow();

    IssuedSession third = sessions.refresh(started.refreshToken()).orElseThrow();

    assertThat(sessions.isActive(started.sessionId())).isTrue();
    assertThat(sessions.refresh(third.refreshToken())).isPresent();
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

  /**
   * The second refresh sees the token used and its successor unused, so it is treated as a retry
   * after a lost response: both succeed and only the later token stays live.
   */
  @Test
  void twoConcurrentRefreshesOfOneTokenBothSucceedAndOnlyTheLaterTokenStaysLive() throws Exception {
    IssuedSession started = sessions.start(accountId);
    CountDownLatch go = new CountDownLatch(1);
    Callable<Optional<IssuedSession>> refresh =
        () -> {
          go.await();
          return sessions.refresh(started.refreshToken());
        };

    List<IssuedSession> issued;
    try (ExecutorService pool = Executors.newFixedThreadPool(2)) {
      Future<Optional<IssuedSession>> first = pool.submit(refresh);
      Future<Optional<IssuedSession>> second = pool.submit(refresh);
      go.countDown();
      issued = List.of(first.get().orElseThrow(), second.get().orElseThrow());
    }

    String successor =
        jdbc.sql("SELECT encode(successor_hash, 'hex') FROM session_token WHERE hash = ?")
            .param(RefreshTokens.hash(started.refreshToken()))
            .query(String.class)
            .single();
    IssuedSession live =
        issued.stream()
            .filter(s ->
                HexFormat.of().formatHex(RefreshTokens.hash(s.refreshToken())).equals(successor))
            .findFirst()
            .orElseThrow();
    assertThat(sessions.isActive(started.sessionId())).isTrue();
    assertThat(sessions.refresh(live.refreshToken())).isPresent();
  }

  /**
   * The successor is being refreshed (holding the session lock) while the predecessor is replayed.
   * Once the successor's refresh commits, the replay must see the successor as used and revoke.
   */
  @Test
  void replayingTheOldTokenWhileItsSuccessorIsBeingRefreshedRevokesTheSession() throws Exception {
    IssuedSession started = sessions.start(accountId);
    IssuedSession successor = sessions.refresh(started.refreshToken()).orElseThrow();
    CountDownLatch successorRefreshed = new CountDownLatch(1);
    CountDownLatch commit = new CountDownLatch(1);

    try (ExecutorService pool = Executors.newFixedThreadPool(2)) {
      Future<?> honest =
          pool.submit(() ->
              transactions.executeWithoutResult(status -> {
                sessions.refresh(successor.refreshToken()).orElseThrow();
                successorRefreshed.countDown();
                await(commit);
              }));
      await(successorRefreshed);
      Future<Optional<IssuedSession>> replay =
          pool.submit(() -> sessions.refresh(started.refreshToken()));
      waitUntilABackendWaitsOnALock();
      commit.countDown();
      honest.get();

      assertThat(replay.get()).isEmpty();
    }
    assertThat(sessions.isActive(started.sessionId())).isFalse();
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
    throw new IllegalStateException("The replay never waited on the session lock");
  }
}
