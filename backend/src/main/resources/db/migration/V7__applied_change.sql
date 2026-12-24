-- The idempotency store: one row per change a phone has pushed (ADR-002).
CREATE TABLE applied_change (
    account_id   uuid        NOT NULL REFERENCES account (id) ON DELETE CASCADE,
    change_id    uuid        NOT NULL, -- Generated on the phone when the change is made.
    payload_hash bytea       NOT NULL, -- Never the payload: it holds the note and amount.
    outcome      text        NOT NULL,
    reason       text,                 -- Set only when rejected.
    version      bigint,               -- The version the change produced; set only when applied.
    created_at   timestamptz NOT NULL,
    PRIMARY KEY (account_id, change_id)
);
