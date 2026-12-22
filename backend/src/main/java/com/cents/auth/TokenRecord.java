package com.cents.auth;

import java.time.Instant;
import java.util.UUID;

/**
 * A stored refresh token, its current successor and the state of its session. Null instants mean
 * "not yet"; a null successor hash means the token has never been rotated.
 */
record TokenRecord(
    UUID sessionId,
    UUID accountId,
    Instant usedAt,
    Instant expiresAt,
    Instant revokedAt,
    byte[] successorHash,
    Instant successorUsedAt) {}
