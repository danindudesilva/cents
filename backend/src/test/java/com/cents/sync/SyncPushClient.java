package com.cents.sync;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/** A signed-in phone that pushes and pulls changes over HTTP. */
record SyncPushClient(MockMvc mvc, ObjectMapper mapper, String accessToken) {

  static SyncPushClient signUp(MockMvc mvc, ObjectMapper mapper, String email) throws Exception {
    String body =
        mapper.writeValueAsString(Map.of("email", email, "password", "correct horse battery"));
    String tokens =
        mvc.perform(
                post("/v1/auth/signup")
                    .header("X-Cents-Client-Version", "1.0.0")
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(body))
            .andExpect(status().isCreated())
            .andReturn()
            .getResponse()
            .getContentAsString();
    return new SyncPushClient(mvc, mapper, mapper.readTree(tokens).get("accessToken").asString());
  }

  ResultActions send(List<?> changes) throws Exception {
    return mvc.perform(
        post("/v1/sync/push")
            .header("X-Cents-Client-Version", "1.0.0")
            .header("Authorization", "Bearer " + accessToken)
            .contentType(MediaType.APPLICATION_JSON)
            .content(mapper.writeValueAsString(Map.of("changes", changes))));
  }

  /** Returns the outcomes of a batch that must get a 200. */
  JsonNode push(Object... changes) throws Exception {
    String body =
        send(List.of(changes))
            .andExpect(status().isOk())
            .andReturn()
            .getResponse()
            .getContentAsString();
    return mapper.readTree(body).get("outcomes");
  }

  /** Without a cursor when it is null, as on a phone that has never pulled. */
  ResultActions requestPull(Object cursor) throws Exception {
    var request =
        get("/v1/sync/pull")
            .header("X-Cents-Client-Version", "1.0.0")
            .header("Authorization", "Bearer " + accessToken);
    return mvc.perform(cursor == null ? request : request.param("cursor", cursor.toString()));
  }

  /** Returns a page that must get a 200. */
  JsonNode pull(Object cursor) throws Exception {
    String body =
        requestPull(cursor)
            .andExpect(status().isOk())
            .andReturn()
            .getResponse()
            .getContentAsString();
    return mapper.readTree(body);
  }

  static Map<String, Object> change(
      String entityType, String op, Object recordId, Integer baseVersion, Object payload) {
    Map<String, Object> change = new HashMap<>();
    change.put("changeId", UUID.randomUUID());
    change.put("entityType", entityType);
    change.put("op", op);
    change.put("recordId", recordId);
    change.put("baseVersion", baseVersion);
    change.put("payload", payload);
    return change;
  }

  static Map<String, Object> create(UUID id, Object payload) {
    return change("expense", "create", id, null, payload);
  }

  static Map<String, Object> update(UUID id, int baseVersion, Object payload) {
    return change("expense", "update", id, baseVersion, payload);
  }

  static Map<String, Object> delete(UUID id, int baseVersion) {
    return change("expense", "delete", id, baseVersion, null);
  }

  static Map<String, Object> setBudget(
      String category, int baseVersion, String effectiveMonth, Object amountMinor) {
    Map<String, Object> payload =
        Map.of("effectiveMonth", effectiveMonth, "amountMinor", amountMinor, "currency", "LKR");
    return change("budget", "set", category, baseVersion, payload);
  }

  static Map<String, Object> clearBudget(String category, int baseVersion, String effectiveMonth) {
    return change(
        "budget", "clear", category, baseVersion, Map.of("effectiveMonth", effectiveMonth));
  }

  static Map<String, Object> expense(Object amountMinor, String date, String note) {
    return Map.of(
        "amountMinor",
        amountMinor,
        "currency",
        "LKR",
        "categoryCode",
        "TRANSPORT",
        "date",
        date,
        "note",
        note);
  }
}
