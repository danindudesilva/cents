package com.cents.web;

import org.springframework.boot.context.properties.ConfigurationProperties;

/** {@code cents.client.minimum-version}: the oldest app version the server still serves. */
@ConfigurationProperties("cents.client")
public record ClientVersionProperties(String minimumVersion) {}
