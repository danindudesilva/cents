-- One counter per account for every synced record type, so pull can use a single cursor (ADR-002).
CREATE TABLE account_server_seq (
    account_id uuid   PRIMARY KEY REFERENCES account (id) ON DELETE CASCADE,
    last_seq   bigint NOT NULL
);

-- Whole rupees and the maximum are checked in Money, so allowing cents later needs no migration (ADR-004).
CREATE TABLE expense (
    id            uuid    PRIMARY KEY, -- Generated on the phone.
    account_id    uuid    NOT NULL REFERENCES account (id) ON DELETE CASCADE,
    category_code text    NOT NULL,
    amount_minor  bigint  NOT NULL CHECK (amount_minor > 0),
    currency      char(3) NOT NULL,
    expense_date  date    NOT NULL,
    note          text    NOT NULL DEFAULT '',
    source        text    NOT NULL DEFAULT 'MANUAL',
    version       bigint  NOT NULL,
    deleted       boolean NOT NULL DEFAULT false, -- Tombstone, kept until the account is deleted.
    server_seq    bigint  NOT NULL,               -- Set from account_server_seq on every change.
    UNIQUE (account_id, server_seq)
);
