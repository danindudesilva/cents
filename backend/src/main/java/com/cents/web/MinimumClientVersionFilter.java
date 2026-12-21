package com.cents.web;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import tools.jackson.databind.ObjectMapper;

/**
 * Rejects /v1 requests from apps older than {@code cents.client.minimum-version} with 426, which
 * the app shows as E17 (ADR-005). A request without the version header counts as too old. It runs
 * before Spring Security, so an outdated app is told to update rather than to sign in.
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 1)
@EnableConfigurationProperties(ClientVersionProperties.class)
public class MinimumClientVersionFilter extends OncePerRequestFilter {

  public static final String HEADER = "X-Cents-Client-Version";

  private static final Pattern VERSION = Pattern.compile("(\\d{1,9})\\.(\\d{1,9})\\.(\\d{1,9})");

  record Version(int major, int minor, int patch) implements Comparable<Version> {

    /** Returns null if the text is not MAJOR.MINOR.PATCH. */
    static Version parse(String text) {
      Matcher m = VERSION.matcher(text);
      if (!m.matches()) {
        return null;
      }
      return new Version(
          Integer.parseInt(m.group(1)), Integer.parseInt(m.group(2)), Integer.parseInt(m.group(3)));
    }

    @Override
    public int compareTo(Version other) {
      int result = Integer.compare(major, other.major);
      if (result == 0) {
        result = Integer.compare(minor, other.minor);
      }
      return result != 0 ? result : Integer.compare(patch, other.patch);
    }
  }

  private final Version minimum;
  private final ObjectMapper mapper;

  public MinimumClientVersionFilter(ClientVersionProperties properties, ObjectMapper mapper) {
    String configured = properties.minimumVersion();
    this.minimum = configured == null ? null : Version.parse(configured);
    if (minimum == null) {
      throw new IllegalStateException("cents.client.minimum-version must be MAJOR.MINOR.PATCH");
    }
    this.mapper = mapper;
  }

  @Override
  protected boolean shouldNotFilter(HttpServletRequest request) {
    String path = request.getRequestURI().substring(request.getContextPath().length());
    return !(path.equals("/v1") || path.startsWith("/v1/"));
  }

  @Override
  protected void doFilterInternal(
      HttpServletRequest request, HttpServletResponse response, FilterChain chain)
      throws ServletException, IOException {
    String header = request.getHeader(HEADER);
    if (header == null) {
      writeProblem(response, HttpStatus.UPGRADE_REQUIRED, "Please update Cents to keep syncing");
      return;
    }
    Version version = Version.parse(header);
    if (version == null) {
      writeProblem(response, HttpStatus.BAD_REQUEST, "Invalid " + HEADER + " header");
    } else if (version.compareTo(minimum) < 0) {
      writeProblem(response, HttpStatus.UPGRADE_REQUIRED, "Please update Cents to keep syncing");
    } else {
      chain.doFilter(request, response);
    }
  }

  /** Filters run before the controller advice, so the problem+json is written here. */
  private void writeProblem(HttpServletResponse response, HttpStatus status, String detail)
      throws IOException {
    response.setStatus(status.value());
    response.setContentType(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
    mapper.writeValue(
        response.getOutputStream(),
        Map.of(
            "type",
            "about:blank",
            "title",
            status.getReasonPhrase(),
            "status",
            status.value(),
            "detail",
            detail));
  }
}
