package com.cents.shared;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.UUID;
import org.junit.jupiter.api.Test;

class AccessPolicyTest {

  private final AccessPolicy policy = new AccessPolicy();
  private final UUID account = UUID.randomUUID();

  @Test
  void ownerMayAct() {
    assertThat(policy.mayAct(account, UUID.fromString(account.toString()))).isTrue();
  }

  @Test
  void otherAccountMayNot() {
    assertThat(policy.mayAct(account, UUID.randomUUID())).isFalse();
  }

  @Test
  void missingPrincipalOrOwnerMayNot() {
    assertThat(policy.mayAct(null, account)).isFalse();
    assertThat(policy.mayAct(account, null)).isFalse();
    assertThat(policy.mayAct(null, null)).isFalse();
  }
}
