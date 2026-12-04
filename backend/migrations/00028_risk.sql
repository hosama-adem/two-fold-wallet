-- +goose Up
-- Risk rules (PRD 12.2). Every money movement is scored. A hold reserves
-- available balance without posting a journal. Day 44 reviews the flags.
-- Thresholds live in Go config. Each decision stores the rule versions that
-- fired so a later reviewer can explain it.

ALTER TABLE wallet_holds
    DROP CONSTRAINT wallet_holds_kind_known;

ALTER TABLE wallet_holds
    ADD CONSTRAINT wallet_holds_kind_known CHECK (kind IN ('withdrawal', 'risk'));

ALTER TABLE wallet_holds
    ADD COLUMN transaction_id UUID REFERENCES transactions (id);

CREATE INDEX wallet_holds_transaction_id_idx
    ON wallet_holds (transaction_id)
    WHERE transaction_id IS NOT NULL;

CREATE TABLE risk_decisions (
    id                  UUID PRIMARY KEY,
    user_id             UUID NOT NULL REFERENCES users (id),
    recipient_user_id   UUID REFERENCES users (id),
    transaction_id      UUID REFERENCES transactions (id),
    amount_minor        BIGINT NOT NULL,
    currency            TEXT NOT NULL,
    outcome             TEXT NOT NULL,
    rules_fired         JSONB NOT NULL DEFAULT '[]'::jsonb,
    device_fingerprint  TEXT,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT risk_decisions_amount_positive CHECK (
        amount_minor > 0 AND amount_minor <= 1000000000000000
    ),
    CONSTRAINT risk_decisions_currency_format CHECK (currency ~ '^[A-Z]{3}$'),
    CONSTRAINT risk_decisions_outcome_known CHECK (
        outcome IN ('allow', 'flag', 'hold', 'block')
    ),
    CONSTRAINT risk_decisions_rules_array CHECK (jsonb_typeof(rules_fired) = 'array')
);

CREATE INDEX risk_decisions_user_created_idx
    ON risk_decisions (user_id, created_at DESC);

CREATE INDEX risk_decisions_transaction_id_idx
    ON risk_decisions (transaction_id)
    WHERE transaction_id IS NOT NULL;

CREATE TABLE risk_flags (
    id            UUID PRIMARY KEY,
    user_id       UUID NOT NULL REFERENCES users (id),
    decision_id   UUID NOT NULL REFERENCES risk_decisions (id),
    status        TEXT NOT NULL DEFAULT 'open',
    notes         TEXT,
    resolved_by   UUID REFERENCES staff_users (id),
    resolution    TEXT,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    resolved_at   TIMESTAMPTZ,

    CONSTRAINT risk_flags_status_known CHECK (
        status IN ('open', 'cleared', 'confirmed')
    ),
    CONSTRAINT risk_flags_resolution_known CHECK (
        resolution IS NULL OR resolution IN ('cleared', 'confirmed')
    ),
    CONSTRAINT risk_flags_open_or_resolved CHECK (
        (
            status = 'open'
            AND resolved_by IS NULL
            AND resolved_at IS NULL
            AND resolution IS NULL
        )
        OR (
            status IN ('cleared', 'confirmed')
            AND resolved_by IS NOT NULL
            AND resolved_at IS NOT NULL
            AND resolution = status
        )
    ),
    CONSTRAINT risk_flags_decision_unique UNIQUE (decision_id)
);

CREATE INDEX risk_flags_open_idx
    ON risk_flags (created_at, id)
    WHERE status = 'open';

CREATE INDEX risk_flags_user_idx
    ON risk_flags (user_id, created_at DESC);

-- +goose Down
DROP TABLE IF EXISTS risk_flags;
DROP TABLE IF EXISTS risk_decisions;
-- Earlier tests, and any real review, leave kind = 'risk' rows behind.
-- The withdrawal-only check cannot be restored while those rows exist.
DELETE FROM wallet_holds WHERE kind = 'risk';
DROP INDEX IF EXISTS wallet_holds_transaction_id_idx;
ALTER TABLE wallet_holds DROP COLUMN IF EXISTS transaction_id;
ALTER TABLE wallet_holds DROP CONSTRAINT IF EXISTS wallet_holds_kind_known;
ALTER TABLE wallet_holds
    ADD CONSTRAINT wallet_holds_kind_known CHECK (kind IN ('withdrawal'));
