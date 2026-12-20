package com.cents.config;

import java.time.Clock;
import java.time.ZoneId;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration(proxyBeanMethods = false)
public class ClockConfig {

  /**
   * For date logic ("today", months), which always uses Colombo. Logs and timestamps stay in UTC.
   */
  @Bean
  public Clock clock() {
    return Clock.system(ZoneId.of("Asia/Colombo"));
  }
}
