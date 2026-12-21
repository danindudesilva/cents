package com.cents;

import org.junit.jupiter.api.Tag;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.testcontainers.postgresql.PostgreSQLContainer;

/** Base class for tests that need the whole app and a real Postgres. */
@Tag("integration")
@SpringBootTest(properties = "cents.auth.jwt-secret=integration-test-secret-at-least-32-bytes")
@AutoConfigureMockMvc
@Import(IntegrationTest.PostgresConfig.class)
public abstract class IntegrationTest {

  /** A bean, not a static field, so every class sharing the cached context shares one container. */
  @TestConfiguration(proxyBeanMethods = false)
  static class PostgresConfig {

    @Bean
    @ServiceConnection
    PostgreSQLContainer postgres() {
      return new PostgreSQLContainer("postgres:17"); // Same version as docker-compose.yml.
    }

    /** Shared by every integration test; a test that moves it resets it first. */
    @Bean
    @Primary
    MutableClock mutableClock() {
      return new MutableClock();
    }
  }
}
