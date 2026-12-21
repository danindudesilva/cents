package com.cents.auth;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Base64;
import java.util.HexFormat;
import org.junit.jupiter.api.Test;

class RefreshTokensTest {

  @Test
  void generatesA256BitUrlSafeToken() {
    String token = RefreshTokens.generate();

    assertThat(Base64.getUrlDecoder().decode(token)).hasSize(32);
    assertThat(token).matches("[A-Za-z0-9_-]{43}");
  }

  @Test
  void generatesADifferentTokenEachTime() {
    assertThat(RefreshTokens.generate()).isNotEqualTo(RefreshTokens.generate());
  }

  @Test
  void hashesWithSha256() {
    assertThat(HexFormat.of().formatHex(RefreshTokens.hash("abc")))
        .isEqualTo("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  }
}
