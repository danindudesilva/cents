# ADR-002: Offline sync

Status: Accepted · 2026-12-20 · Amended 2026-12-23 (push outcomes and repeats, #33) · Amended 2026-12-24 (pull pages, #34)
· Amended 2026-12-25 (follow-ups, #39; open forms, #42) · Amended 2026-12-28 (applying answers, #44)
· Amended 2027-01-01 (notices, #45)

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
- **Follow-ups** (amendment, 2026-12-25, #39): `deleted` drops the record's follow-ups too, like a conflict. `rejected`
  drops only that change, because the server's version is unchanged and a later change can still be valid. The next
  one takes its base version. Behind a rejected create, an edit becomes the create and a delete is dropped.
- **Open forms** (amendment, 2026-12-25, #42): a pull can update a record while its form or delete confirmation is
  open. Saving would then send the new version and overwrite a change the user never saw. So before it saves or
  deletes, the form compares the stored fields with the ones it showed. If they differ, it saves nothing and shows
  E6. If the record is gone, an edit shows E7 and a delete counts as done. It does not compare versions, because
  this phone's own confirmed changes raise them too. If the server rejected this phone's own change meanwhile, the
  form shows E16 instead (2026-12-28, #44). The budgets screen (#46) needs the same check,
  and #44 must test it with a real pull.
- **Push is batched:** `POST /v1/sync/push` takes an ordered batch (≤ 1 change per record) with one outcome per
  change: `applied | duplicate | conflict | deleted | rejected`. The next batch waits for the previous one.
  **Challenge:** a single 409 per request would mean 100 round-trips (≥ 30 s at 300 ms RTT plus TLS), so in a
  batch a conflict is a per-item outcome in a 200 response. HTTP 409 stays for single-record endpoints.
- **Server:** one transaction applies the change, bumps `version` and stores `applied_change(account_id,
  change_id, outcome)` (kept 90 days). A repeated key returns that outcome, and with a different payload is rejected.
- **Repeats** (amendment, 2026-12-23, #33): a repeat of an applied change returns `duplicate`, and the phone treats it
  as applied. A repeat of any other outcome returns that outcome again, so a lost response never hides a conflict.
  `applied` and `duplicate` carry the `version` that change produced, not the current one. With the current one, a
  follow-up edit could overwrite another phone's change that this phone has never seen.
- **Stored result** (same amendment): `applied_change` also holds the rejection reason, that version and a SHA-256
  hash of the change, never the payload. The other outcomes return the record's server copy, read at response
  time, so on a repeat it can be newer than the outcome. A stored copy would keep the note of an expense deleted later.
- **Invalid pushes** (same amendment): a malformed record ID or payload, or an unknown type or op, gets `rejected` for
  that change only. A change without its ID, type, op or record ID, a malformed change ID or base version, two
  changes for one record, or more than 100 changes is a 400, and nothing is applied. The app sets these itself,
  so a 400 means an app bug.
- **Pull:** `GET /v1/sync/pull?cursor=` returns rows changed after a per-account monotonic `server_seq`,
  including **tombstones** for deletes. Tombstones tell "deleted elsewhere" (E7, AC-EXP-12) apart from unknown.
- **Pull pages** (amendment, 2026-12-24, #34): the response is `{expenses, budgets, cursor, hasMore}`, with at most
  500 rows of both types together, in `server_seq` order. The phone saves a page and its `cursor` in one transaction,
  and pulls again while `hasMore` is true. Without a cursor, pull starts from the beginning. A malformed or
  negative cursor is a 400. A cleared budget is a row with a null amount, so it needs no other tombstone. The server
  reads both types from one snapshot, or a push between the two reads could move the cursor past an unseen row.
- **Applying answers** (amendment, 2026-12-28, #44): the outcomes of a batch are saved in one transaction. A pull skips
  a row that has a queued change, because pushing that change settles the row: it is applied, or the outcome brings
  the server copy. After a refused budget change the phone stores the server copy, deletes the category's other
  months unless they have a queued change, and pulls again from the beginning, because the copy is only the latest
  month. A create rejected with `ID_TAKEN` and a server copy was applied earlier and its key has expired, so it
  counts as applied with version 1.
- **Refusals** (same amendment): a refused change that the user has to hear of is saved in a `refusal` table, in the
  transaction that removes it from the queue. Otherwise a kill before the notice would lose the change silently (§6).
  It stays there until the user has seen the notice (#45).
- **Notices** (amendment, 2027-01-01, #45): the month view shows one refusal at a time, oldest first. It counts as
  seen when the user closes it, taps Edit again or saves a new change to the expense, or when the expense's open form
  has told them itself. Edit again opens the form with the server's copy, never the refused values, so nobody
  overwrites a change they haven't seen. Only a rejected expense that the server doesn't have opens with the user's
  values, to add again. The refusal is then the only copy, so it stays until that form is saved. A queued delete holds
  no details, so its notice names the copy that came back. The notice also lists what differs now from the refused
  change. It can't say what the other phone changed, because the queue doesn't keep the version both started from. An
  edit that the server rejects without a copy is saved as a create, because it can only be added again.
- **When to sync** (same amendment): one pass at a time, and a trigger during a pass leads to one more after it.
  Returning to the app counts as opening it, because Android often resumes an app instead of starting it. Internet
  access coming back on the same network counts as the connection returning. After a failure the phone retries after
  5 s, and each retry that fails doubles the wait, up to 5 min. The wait starts over when the connection returns, on
  return to the app and on Sync now. It only retries while it has a connection, and not after a 426 or when the
  session has ended, because the user has to act first. No pass starts unless the database's own account is signed
  in: changes would be marked as sent and stop absorbing later edits, or go to another account.

## Consequences
- Every outcome maps one-to-one to a user message: conflict → E6/E8, deleted → E7 or silent, rejected → E16.
- Tombstones live until the account is deleted. They are small, and a phone can return after 60+ days.
- The queue is generic (`entity_type, op, payload`), so budgets and future entities share it (ADR-005).

## Alternatives rejected
- **Last-write-wins / field merge / CRDTs:** the spec forbids merging and LWW.
- **Server-assigned IDs:** offline records could not be referenced or deduplicated before sync.
- **One request per change:** misses the 15 s sync budget on 3G.
- **Idempotency key minted at send time:** a cut-off retry would carry a new key and duplicate (AC-EXP-07).
