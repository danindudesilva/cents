package com.cents.shared;

import java.util.UUID;
import org.springframework.stereotype.Component;

/**
 * The only place that decides whether a principal may act on a record (ADR-005). Controllers never
 * compare IDs. v1: the owner is the account itself; households would check membership here.
 */
@Component
public class AccessPolicy {

  public boolean mayAct(UUID principalAccountId, UUID ownerAccountId) {
    return principalAccountId != null && principalAccountId.equals(ownerAccountId);
  }
}
