# ADR-003: Authentication and sessions

Status: Accepted · 2026-12-20 · Amendment proposed 2026-12-21 (Idempotency-Key exemption, #27)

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
- **Flaky-network exception (needs spec sign-off):** on 3G a refresh response can be lost and the retry then looks
  like reuse, which signs out an honest user (E9). If the predecessor is presented and its successor has
  **never been used**, rotate again and invalidate the unused successor. Reuse after the successor was used
  still revokes.
- **No Idempotency-Key on refresh or logout** (amendment, proposed). §5 Idempotency covers changes made on a
  phone. These calls change only the session. A refresh token is single-use, so the token already identifies the
  request, and a lost response is handled by the flaky-network exception (T07). A repeated logout gets 401, which
  the app treats as signed out. Sign up, change password and delete account decide this in their own tasks.
- **Passwords:** Argon2id. **Challenge:** BCrypt silently ignores bytes beyond 72, and §5 allows 128 chars.
- **Lockout:** failures are counted in Postgres per normalised email (trimmed, lower-cased), so the count
  survives a restart. The response never reveals which credential was wrong (AC-AUTH-05).
- **On the phone:** the refresh token goes in expo-secure-store and the access token stays in memory only.
  There is one SQLite file per account ID. Logout keeps it and account deletion erases it, so another account
  never sees the data (AC-SET-04..06).

## Consequences
- Per-request session lookup costs one indexed read, which is acceptable at 50 req/s on one instance.
- 401 on sync → the app pauses sync and shows "Sign in to resume sync". The queue is kept (AC-AUTH-08/09).
- Refresh and logout are the exception to the root CLAUDE.md rule that every change takes an Idempotency-Key.
  Until T07, a refresh whose response is lost signs the phone out (E9).
- Logs redact `Authorization` headers and token and password fields.

## Alternatives rejected
- **Pure stateless JWT:** can't sign phones out immediately.
- **Long-lived access tokens only:** no revocation, and a token leak lasts 60 days.
- **Server sessions with cookies:** fine for web, awkward for a mobile client and offline expiry.
- **Third-party IdP (Auth0, Firebase Auth):** cost, vendor lock-in and more moving parts for email + password.
- **Idempotency-Key on refresh:** replaying the stored response would hand the same new refresh token to a second
  caller, which breaks single-use; T07's grace rule covers the honest retry instead.
