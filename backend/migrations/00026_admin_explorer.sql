-- +goose Up
-- Transaction explorer (FR-ADM): finance finds a payment by reference, by
-- the person on either side, by status, or by day. A wallet's history runs
-- off its own index instead of a scan of every transaction. The trigram
-- index serves part of a reference ("7K2M") as well as the whole one.
-- pg_trgm is installed by 00025.
CREATE INDEX transactions_from_wallet_created_idx
    ON transactions (from_wallet_id, created_at DESC, id DESC)
    WHERE from_wallet_id IS NOT NULL;

CREATE INDEX transactions_to_wallet_created_idx
    ON transactions (to_wallet_id, created_at DESC, id DESC)
    WHERE to_wallet_id IS NOT NULL;

CREATE INDEX transactions_reference_trgm_idx
    ON transactions USING gin (reference gin_trgm_ops);

-- +goose Down
DROP INDEX IF EXISTS transactions_reference_trgm_idx;
DROP INDEX IF EXISTS transactions_to_wallet_created_idx;
DROP INDEX IF EXISTS transactions_from_wallet_created_idx;
