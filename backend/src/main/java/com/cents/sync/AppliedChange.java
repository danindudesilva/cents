package com.cents.sync;

/** The stored result of a change: what a repeat of it returns. */
record AppliedChange(byte[] payloadHash, SyncPush.Status status, String reason, Long version) {}
