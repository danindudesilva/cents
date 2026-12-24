package com.cents.sync;

import com.cents.auth.JwtService;
import jakarta.validation.Valid;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/v1/sync")
class SyncController {

  private final SyncPushService pushes;

  SyncController(SyncPushService pushes) {
    this.pushes = pushes;
  }

  /** A conflict is an outcome in the 200 response, not a 409, so one request syncs many changes. */
  @PostMapping("/push")
  SyncPush.Response push(
      @AuthenticationPrincipal Jwt jwt, @Valid @RequestBody SyncPush.Request request) {
    return new SyncPush.Response(pushes.push(JwtService.accountId(jwt), request.changes()));
  }
}
