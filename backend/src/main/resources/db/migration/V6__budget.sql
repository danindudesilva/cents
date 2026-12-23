-- A month's budget is the category's latest row with effective_month <= that month (ADR-004).
CREATE TABLE budget (
    account_id      uuid    NOT NULL REFERENCES account (id) ON DELETE CASCADE,
    category_code   text    NOT NULL,
    effective_month date    NOT NULL CHECK (extract(day FROM effective_month) = 1),
    amount_minor    bigint  CHECK (amount_minor > 0), -- NULL means cleared.
    currency        char(3),
    version         bigint  NOT NULL, -- Rises per category, across its rows.
    server_seq      bigint  NOT NULL, -- Set from account_server_seq on every change.
    PRIMARY KEY (account_id, category_code, effective_month),
    UNIQUE (account_id, server_seq),
    CHECK ((amount_minor IS NULL) = (currency IS NULL))
);
