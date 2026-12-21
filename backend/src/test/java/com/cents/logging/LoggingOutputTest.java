package com.cents.logging;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.context.annotation.Configuration;

/** Checks the real logging setup. The empty configuration keeps the rest of the app out. */
@ExtendWith(OutputCaptureExtension.class)
@SpringBootTest(classes = LoggingOutputTest.EmptyConfig.class, webEnvironment = WebEnvironment.NONE)
class LoggingOutputTest {

  private static final Logger log = LoggerFactory.getLogger(LoggingOutputTest.class);

  @Test
  void redactsMessages(CapturedOutput output) {
    log.info("login with password={}", "s3cret");

    assertThat(output).contains("login with password=[REDACTED]").doesNotContain("s3cret");
  }

  @Test
  void redactsExceptions(CapturedOutput output) {
    log.error("failed", new IllegalStateException("token=s3cret"));

    assertThat(output)
        .contains("IllegalStateException: token=[REDACTED]")
        .contains("at com.cents.logging.LoggingOutputTest")
        .doesNotContain("s3cret");
  }

  @Test
  void timestampsAreUtc(CapturedOutput output) {
    log.info("hello");

    assertThat(output.getOut())
        .containsPattern("(?m)^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z .*hello");
  }

  @Configuration
  static class EmptyConfig {}
}
