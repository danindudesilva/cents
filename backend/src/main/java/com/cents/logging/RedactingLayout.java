package com.cents.logging;

import ch.qos.logback.classic.PatternLayout;
import ch.qos.logback.classic.spi.ILoggingEvent;

/** Redacts the whole formatted line, so exception messages are covered as well as log messages. */
public class RedactingLayout extends PatternLayout {

  @Override
  public String doLayout(ILoggingEvent event) {
    return LogRedactor.redact(super.doLayout(event));
  }
}
