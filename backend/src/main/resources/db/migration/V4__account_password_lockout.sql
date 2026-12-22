-- Sign up and log in (T05, ADR-003). No production data exists yet, so the column can be NOT NULL.
ALTER TABLE account ADD COLUMN password_hash text NOT NULL; -- Argon2id, in its encoded $argon2id$... form.

-- Login lockout per normalised email, kept in Postgres so it survives a restart (AC-AUTH-06).
-- One row per email, so its size stays bounded however many attempts are made.
CREATE TABLE login_lockout (
    email        text          PRIMARY KEY,               -- Normalised; need not belong to an account.
    failures     timestamptz[] NOT NULL DEFAULT '{}',     -- Recent failures; older than 15 min dropped on the next.
    locked_until timestamptz
);
