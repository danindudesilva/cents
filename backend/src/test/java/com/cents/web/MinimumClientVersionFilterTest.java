package com.cents.web;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@WebMvcTest(MinimumClientVersionFilterTest.TestController.class)
@Import(MinimumClientVersionFilterTest.TestController.class)
@TestPropertySource(properties = "cents.client.minimum-version=0.9.0")
class MinimumClientVersionFilterTest {

  private static final String HEADER = "X-Cents-Client-Version";

  @Autowired MockMvc mvc;

  @ParameterizedTest
  @ValueSource(strings = {"0.8.9", "0.0.1"})
  void olderClientMustUpdate(String version) throws Exception {
    expectUpgradeRequired(version);
  }

  @Test
  void clientWithoutVersionMustUpdate() throws Exception {
    expectUpgradeRequired(null);
  }

  @ParameterizedTest
  @ValueSource(strings = {"0.9.0", "0.9.1", "0.10.0", "1.0.0"})
  void currentOrNewerClientPasses(String version) throws Exception {
    mvc.perform(get("/v1/test").header(HEADER, version)).andExpect(status().isOk());
  }

  @ParameterizedTest
  @ValueSource(strings = {"abc", "1.0", "1.0.0.0", "1.0.0-beta", "-1.0.0", "v1.0.0"})
  void malformedVersionIsABadRequest(String version) throws Exception {
    mvc.perform(get("/v1/test").header(HEADER, version))
        .andExpect(status().isBadRequest())
        .andExpect(content().contentType(MediaType.APPLICATION_PROBLEM_JSON))
        .andExpect(jsonPath("$.status").value(400));
  }

  @Test
  void pathsOutsideV1AreNotGated() throws Exception {
    mvc.perform(get("/test")).andExpect(status().isOk());
  }

  @ParameterizedTest
  @NullSource
  @ValueSource(strings = {"", "1.0", "latest"})
  void malformedMinimumVersionFailsStartup(String configured) {
    assertThatThrownBy(
            () -> new MinimumClientVersionFilter(new ClientVersionProperties(configured), null))
        .isInstanceOf(IllegalStateException.class);
  }

  private void expectUpgradeRequired(String version) throws Exception {
    var request = get("/v1/test");
    if (version != null) {
      request.header(HEADER, version);
    }
    mvc.perform(request)
        .andExpect(status().is(426))
        .andExpect(content().contentType(MediaType.APPLICATION_PROBLEM_JSON))
        .andExpect(jsonPath("$.status").value(426))
        .andExpect(jsonPath("$.title").value("Upgrade Required"))
        .andExpect(jsonPath("$.detail").value("Please update Cents to keep syncing"));
  }

  @RestController
  static class TestController {

    @GetMapping({"/v1/test", "/test"})
    void ok() {}
  }
}
