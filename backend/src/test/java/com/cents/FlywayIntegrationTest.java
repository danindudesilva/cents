package com.cents;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

class FlywayIntegrationTest extends IntegrationTest {

  @Autowired JdbcClient jdbc;

  @Test
  void baselineMigrationIsApplied() {
    Boolean success =
        jdbc.sql("SELECT success FROM flyway_schema_history WHERE version = '1'")
            .query(Boolean.class)
            .single();

    assertThat(success).isTrue();
  }
}
