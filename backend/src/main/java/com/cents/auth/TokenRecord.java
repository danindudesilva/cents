package com.cents.auth;

import java.time.Instant;
import java.util.UUID;

/** A stored refresh token and the state of its session. Null instants mean "not yet". */
record TokenRecord(
    UUID sessionId, UUID accountId, Instant usedAt, Instant expiresAt, Instant revokedAt) {}
