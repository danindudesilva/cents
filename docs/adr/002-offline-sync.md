# ADR-002: Offline sync

Status: Accepted · 2026-12-20

## Context
Expenses and budgets are created, edited and deleted offline, then synced (AC-EXP-06). Retries must never
duplicate (AC-EXP-07). Stale edits are rejected with no merge and no last-write-wins (AC-EXP-10..12, AC-BUD-07),
and several offline edits must give one final state and at most one conflict (AC-EXP-13). The phone has to
push 100 queued changes in ≤ 15 s at 1 Mbps / 300 ms latency (§7), and no acknowledged change may be lost.

## Decision
- **IDs:** the client generates record UUIDs, plus a **change ID** (UUID) for each change at the moment it is
  made. The change ID is the idempotency key (§5).
- **Local write:** the row and its queue entry are committed in one SQLite transaction (WAL,
  `synchronous=FULL`) before the UI confirms.
- **Ordered queue, coalesced:** an unsent entry for a record absorbs later edits. It keeps its queue position
  and earliest base version and gets a fresh change ID. An unsent create followed by a delete drops both. An
  entry in flight is immutable, so a later change queues behind it, and its base version is set from the
  in-flight outcome. If that outcome is a conflict, the follow-ups for the record are dropped and one notice
  is shown.
- **Push is batched:** `POST /v1/sync/push` takes an ordered batch (≤ 1 change per record) with one outcome per
  change: `applied | duplicate | conflict | deleted | rejected`. The next batch waits for the previous one.
  **Challenge:** a single 409 per request would mean 100 round-trips (≥ 30 s at 300 ms RTT plus TLS), so in a
  batch a conflict is a per-item outcome in a 200 response. HTTP 409 stays for single-record endpoints.
- **Server:** one transaction applies the change, bumps `version` and stores `applied_change(account_id,
  change_id, outcome)` (kept 90 days). A repeated key returns that outcome, and with a different payload is rejected.
- **Pull:** `GET /v1/sync/pull?cursor=` returns rows changed after a per-account monotonic `server_seq`,
  including **tombstones** for deletes. Tombstones tell "deleted elsewhere" (E7, AC-EXP-12) apart from unknown.

## Consequences
- Every outcome maps one-to-one to a user message: conflict → E6/E8, deleted → E7 or silent, rejected → E16.
- Tombstones live until the account is deleted. They are small, and a phone can return after 60+ days.
- The queue is generic (`entity_type, op, payload`), so budgets and future entities share it (ADR-005).

## Alternatives rejected
- **Last-write-wins / field merge / CRDTs:** the spec forbids merging and LWW.
- **Server-assigned IDs:** offline records could not be referenced or deduplicated before sync.
- **One request per change:** misses the 15 s sync budget on 3G.
- **Idempotency key minted at send time:** a cut-off retry would carry a new key and duplicate (AC-EXP-07).
