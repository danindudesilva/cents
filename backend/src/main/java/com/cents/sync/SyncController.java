package com.cents.sync;

import com.cents.auth.JwtService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Min;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/v1/sync")
class SyncController {

  private final SyncPushService pushes;
  private final SyncPullService pulls;

  SyncController(SyncPushService pushes, SyncPullService pulls) {
    this.pushes = pushes;
    this.pulls = pulls;
  }

  /** A conflict is an outcome in the 200 response, not a 409, so one request syncs many changes. */
  @PostMapping("/push")
  SyncPush.Response push(
      @AuthenticationPrincipal Jwt jwt, @Valid @RequestBody SyncPush.Request request) {
    return new SyncPush.Response(pushes.push(JwtService.accountId(jwt), request.changes()));
  }

  /** A phone that has never pulled sends no cursor and gets everything. */
  @GetMapping("/pull")
  SyncPull.Response pull(
      @AuthenticationPrincipal Jwt jwt, @RequestParam(defaultValue = "0") @Min(0) long cursor) {
    return pulls.pull(JwtService.accountId(jwt), cursor);
  }
}
