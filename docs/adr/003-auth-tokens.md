# ADR-003: Authentication and sessions

Status: Accepted · 2026-12-20 · Amended 2026-12-21 (Idempotency-Key exemption, #27; flaky-network exception
signed off and implemented, #30)

## Context
Email + password. Access lasts 15 min and a session lasts 60 days, sliding on refresh. Refresh is single-use, and
reuse of an old credential signs the session out (§7). Changing the password signs out every *other* phone, and
deleting the account signs out all phones (AC-AUTH-10, AC-SET-08). Lockout is 5 failures per email in 15 min
(AC-AUTH-06). The app stays usable offline when the session expires (AC-AUTH-08).

## Decision
- **Access token:** a JWT (15 min) signed by the server, carrying `sub` (account) and `sid` (session).
  **Challenge:** a stateless JWT would let a signed-out phone keep syncing for up to 15 min. That breaks
  AC-AUTH-10 and leaves a window after a password change made because of a compromise. Every request therefore
  checks that `sid` is still active (one PK lookup), so revocation takes effect at once.
- **Refresh token:** 256-bit random and opaque. Only its SHA-256 hash is stored, in `session_token(session_id,
  hash, used_at)`. Each refresh rotates it and extends the session to now + 60 days. Presenting a used token
  revokes the whole session.
- **Flaky-network exception (signed off, SPEC §5 and §7):** on 3G a refresh response can be lost and the retry then looks
  like reuse, which signs out an honest user (E9). If the predecessor is presented and its successor has
  **never been used**, rotate again and invalidate the unused successor. Reuse after the successor was used
  still revokes. Each token records its current successor (`successor_hash`). The discarded successor is marked
  used, so presenting it later revokes the session. Tokens used before this change have no recorded successor,
  so a retry with one still revokes.
- **No Idempotency-Key on refresh or logout** (amendment, 2026-12-21). §5 Idempotency covers changes made on a
  phone. These calls change only the session. A refresh token is single-use, so the token already identifies the
  request, and a lost response is handled by the flaky-network exception (T07). A repeated logout gets 401, which
  the app treats as signed out. Sign up, change password and delete account decide this in their own tasks.
- **Passwords:** Argon2id. **Challenge:** BCrypt silently ignores bytes beyond 72, and §5 allows 128 chars.
- **Lockout:** failures are counted in Postgres per normalised email (trimmed, lower-cased), so the count
  survives a restart. The response never reveals which credential was wrong (AC-AUTH-05).
- **On the phone:** the refresh token goes in expo-secure-store and the access token stays in memory only.
  There is one SQLite file per account ID. Logout keeps it and account deletion erases it, so another account
  never sees the data (AC-SET-04..06). The app runs **at most one refresh at a time**: other requests wait for
  its result. Two parallel refreshes with one token both succeed, but only the later token stays live, and
  keeping the other one signs the phone out on its next refresh.

## Consequences
- Per-request session lookup costs one indexed read, which is acceptable at 50 req/s on one instance.
- 401 on sync → the app pauses sync and shows "Sign in to resume sync". The queue is kept (AC-AUTH-08/09).
- Refresh and logout are the exception to the root CLAUDE.md rule that every change takes an Idempotency-Key.
  A refresh whose response is lost is retried with the old token and succeeds (T07).
- Someone holding a stolen old token can keep rotating while the honest phone has not used its successor; the
  honest phone's next refresh then revokes the session, so the theft is still caught.
- Logs redact `Authorization` headers and token and password fields.

## Alternatives rejected
- **Pure stateless JWT:** can't sign phones out immediately.
- **Long-lived access tokens only:** no revocation, and a token leak lasts 60 days.
- **Server sessions with cookies:** fine for web, awkward for a mobile client and offline expiry.
- **Third-party IdP (Auth0, Firebase Auth):** cost, vendor lock-in and more moving parts for email + password.
- **Idempotency-Key on refresh:** replaying the stored response would hand the same new refresh token to a second
  caller, which breaks single-use; T07's grace rule covers the honest retry instead.
