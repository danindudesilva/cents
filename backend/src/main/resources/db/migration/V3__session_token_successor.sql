-- Refresh-retry grace (ADR-003, T07): each token points at its current successor, so a retry after a
-- lost response can be told apart from reuse. NULL until the token is used, and on rows from before V3.
ALTER TABLE session_token ADD COLUMN successor_hash bytea CHECK (octet_length(successor_hash) = 32);
