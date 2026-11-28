-- +goose Up
-- Integrity job results (PRD §11.5). Drift and settlement write reports;
-- they never rewrite balances. Ops review mismatches; adjustments are later.

CREATE TABLE integrity_reports (
    id                UUID PRIMARY KEY,
    kind              TEXT NOT NULL,
    status            TEXT NOT NULL,
    started_at        TIMESTAMPTZ NOT NULL,
    finished_at       TIMESTAMPTZ NOT NULL,
    accounts_checked  INTEGER NOT NULL DEFAULT 0,
    mismatches        JSONB NOT NULL DEFAULT '[]'::jsonb,
    provider          TEXT,
    report_date       DATE,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT integrity_reports_kind_known CHECK (
        kind IN ('drift', 'settlement')
    ),
    CONSTRAINT integrity_reports_status_known CHECK (
        status IN ('ok', 'mismatch', 'error')
    ),
    CONSTRAINT integrity_reports_accounts_checked_nonneg CHECK (
        accounts_checked >= 0
    ),
    CONSTRAINT integrity_reports_finished_after_start CHECK (
        finished_at >= started_at
    ),
    CONSTRAINT integrity_reports_settlement_has_provider CHECK (
        kind <> 'settlement'
        OR (provider IS NOT NULL AND report_date IS NOT NULL)
    ),
    CONSTRAINT integrity_reports_provider_known CHECK (
        provider IS NULL OR provider IN ('telebirr', 'chapa', 'simulator')
    )
);

CREATE INDEX integrity_reports_kind_created_idx
    ON integrity_reports (kind, created_at DESC);

CREATE INDEX integrity_reports_open_idx
    ON integrity_reports (status, created_at DESC)
    WHERE status <> 'ok';

-- +goose Down
DROP TABLE IF EXISTS integrity_reports;
