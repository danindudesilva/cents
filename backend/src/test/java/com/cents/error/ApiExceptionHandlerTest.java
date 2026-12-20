package com.cents.error;

import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Size;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.RequestBuilder;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.ResultMatcher;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

@WebMvcTest(ApiExceptionHandlerTest.TestController.class)
@Import(ApiExceptionHandlerTest.TestController.class)
class ApiExceptionHandlerTest {

  private static final String SECRET = "hunter2";

  private static final ResultMatcher NO_SECRET = content().string(not(containsString(SECRET)));

  @Autowired MockMvc mvc;

  @Test
  void invalidFieldsAreListedWithoutTheirValues() throws Exception {
    expectProblem(postJson("{\"password\":\"" + SECRET + "\"}"), 400)
        .andExpect(NO_SECRET)
        .andExpect(jsonPath("$.errors.length()").value(1))
        .andExpect(jsonPath("$.errors[0].field").value("password"))
        .andExpect(jsonPath("$.errors[0].message").value("too short"));
  }

  @Test
  void malformedJsonIsABadRequest() throws Exception {
    expectProblem(postJson("{\"password\": " + SECRET), 400).andExpect(NO_SECRET);
  }

  @Test
  void wrongParameterTypeIsABadRequest() throws Exception {
    expectProblem(get("/test/items/" + SECRET), 400)
        .andExpect(jsonPath("$.detail").value("Invalid value for 'id'"));
  }

  @Test
  void unknownPathIsNotFound() throws Exception {
    expectProblem(get("/nope"), 404);
  }

  @Test
  void unexpectedErrorIsGeneric() throws Exception {
    expectProblem(get("/test/boom"), 500)
        .andExpect(NO_SECRET)
        .andExpect(jsonPath("$.detail").value("An unexpected error occurred"));
  }

  private static RequestBuilder postJson(String body) {
    return post("/test/passwords").contentType(MediaType.APPLICATION_JSON).content(body);
  }

  private ResultActions expectProblem(RequestBuilder request, int status) throws Exception {
    return mvc.perform(request)
        .andExpect(status().is(status))
        .andExpect(content().contentType(MediaType.APPLICATION_PROBLEM_JSON))
        .andExpect(jsonPath("$.status").value(status))
        .andExpect(jsonPath("$.title").isNotEmpty());
  }

  @RestController
  static class TestController {

    record PasswordRequest(@Size(min = 10, message = "too short") String password) {}

    @PostMapping("/test/passwords")
    void create(@Valid @RequestBody PasswordRequest request) {}

    @GetMapping("/test/items/{id}")
    void item(@PathVariable long id) {}

    @GetMapping("/test/boom")
    void boom() {
      throw new IllegalStateException("leaked " + SECRET);
    }
  }
}
