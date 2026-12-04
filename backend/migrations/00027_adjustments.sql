-- +goose Up
-- Manual corrections are drafts until a second person decides them.
-- The row stores the lines. It does not touch accounts.balance_minor.
-- Approval is the only path that posts a journal, and the person who
-- approves cannot be the person who drafted.
-- A pending or rejected row has no journal. An approved row must have one.

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION adjustment_lines_balanced(lines jsonb, amount_minor bigint)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
    SELECT CASE
        WHEN jsonb_typeof(lines) IS DISTINCT FROM 'array' THEN false
        ELSE (
            WITH elems AS (
                SELECT value AS line
                FROM jsonb_array_elements(lines)
            ),
            parsed AS (
                SELECT
                    elems.line->>'direction' AS direction,
                    CASE
                        WHEN (elems.line->>'amount_minor') ~ '^[1-9][0-9]{0,15}$'
                        THEN (elems.line->>'amount_minor')::bigint
                    END AS amount_minor,
                    (elems.line->>'account_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' AS account_ok
                FROM elems
            )
            SELECT
                (SELECT count(*) FROM elems) BETWEEN 2 AND 12
                AND (SELECT count(*) FROM parsed
                     WHERE amount_minor IS NOT NULL
                       AND amount_minor <= 1000000000000000
                       AND account_ok
                       AND direction IN ('debit', 'credit'))
                    = (SELECT count(*) FROM elems)
                AND (SELECT coalesce(sum(amount_minor) FILTER (WHERE direction = 'debit'), 0) FROM parsed) = adjustment_lines_balanced.amount_minor
                AND (SELECT coalesce(sum(amount_minor) FILTER (WHERE direction = 'debit'), 0) FROM parsed)
                    = (SELECT coalesce(sum(amount_minor) FILTER (WHERE direction = 'credit'), 0) FROM parsed)
        )
    END;
$$;
-- +goose StatementEnd

CREATE TABLE adjustments (
    id               UUID PRIMARY KEY,
    status           TEXT NOT NULL,
    reason           TEXT NOT NULL,
    evidence_url     TEXT,
    currency         TEXT NOT NULL,
    amount_minor     BIGINT NOT NULL,
    lines            JSONB NOT NULL,
    created_by       UUID NOT NULL REFERENCES staff_users (id),
    decided_by       UUID REFERENCES staff_users (id),
    decision_reason  TEXT,
    journal_id       UUID REFERENCES journal_entries (id),
    transaction_id   UUID REFERENCES transactions (id),
    created_at       TIMESTAMPTZ NOT NULL,
    decided_at       TIMESTAMPTZ,

    CONSTRAINT adjustments_status_known CHECK (status IN ('pending', 'approved', 'rejected')),
    CONSTRAINT adjustments_reason_length CHECK (length(btrim(reason)) BETWEEN 3 AND 500),
    CONSTRAINT adjustments_currency_format CHECK (currency ~ '^[A-Z]{3}$'),
    CONSTRAINT adjustments_amount_positive CHECK (
        amount_minor > 0 AND amount_minor <= 1000000000000000
    ),
    CONSTRAINT adjustments_evidence_https CHECK (
        evidence_url IS NULL
        OR (
            length(evidence_url) <= 500
            AND evidence_url ~ '^https://[^[:space:]]+$'
        )
    ),
    CONSTRAINT adjustments_decision_reason_length CHECK (
        decision_reason IS NULL OR length(btrim(decision_reason)) BETWEEN 3 AND 200
    ),
    -- Four eyes: the person who decides is never the person who drafted.
    CONSTRAINT adjustments_decider_not_creator CHECK (
        decided_by IS NULL OR decided_by <> created_by
    ),
    CONSTRAINT adjustments_lines_balanced CHECK (
        adjustment_lines_balanced(lines, amount_minor)
    ),
    CONSTRAINT adjustments_pending_open CHECK (
        status <> 'pending'
        OR (
            decided_by IS NULL
            AND decided_at IS NULL
            AND decision_reason IS NULL
            AND journal_id IS NULL
            AND transaction_id IS NULL
        )
    ),
    CONSTRAINT adjustments_rejected_unposted CHECK (
        status <> 'rejected'
        OR (
            decided_by IS NOT NULL
            AND decided_at IS NOT NULL
            AND decision_reason IS NOT NULL
            AND journal_id IS NULL
            AND transaction_id IS NULL
        )
    ),
    -- Approved means the books moved. The journal id is not optional.
    CONSTRAINT adjustments_approved_posted CHECK (
        status <> 'approved'
        OR (
            decided_by IS NOT NULL
            AND decided_at IS NOT NULL
            AND decision_reason IS NOT NULL
            AND journal_id IS NOT NULL
            AND transaction_id IS NOT NULL
        )
    )
);

CREATE INDEX adjustments_pending_idx
    ON adjustments (created_at, id)
    WHERE status = 'pending';

CREATE INDEX adjustments_decided_idx
    ON adjustments (decided_at DESC, id DESC)
    WHERE status <> 'pending';

-- +goose Down
DROP INDEX IF EXISTS adjustments_decided_idx;
DROP INDEX IF EXISTS adjustments_pending_idx;
DROP TABLE IF EXISTS adjustments;

-- +goose StatementBegin
DROP FUNCTION IF EXISTS adjustment_lines_balanced(jsonb, bigint);
-- +goose StatementEnd
