-- Sessions (ADR-003). T05 adds the password columns to account.
CREATE TABLE account (
    id         uuid        PRIMARY KEY,
    email      text        NOT NULL UNIQUE, -- Normalised: trimmed and lower-cased.
    created_at timestamptz NOT NULL
);

CREATE TABLE session (
    id         uuid        PRIMARY KEY,
    account_id uuid        NOT NULL REFERENCES account (id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL,
    expires_at timestamptz NOT NULL, -- Last successful refresh + 60 days.
    revoked_at timestamptz
);

CREATE INDEX session_account_id_idx ON session (account_id);

-- Only the SHA-256 of each refresh token is stored. A used token stays, so reuse can be detected.
CREATE TABLE session_token (
    hash       bytea       PRIMARY KEY CHECK (octet_length(hash) = 32),
    session_id uuid        NOT NULL REFERENCES session (id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL,
    used_at    timestamptz
);

CREATE INDEX session_token_session_id_idx ON session_token (session_id);
