-- name: InsertIntegrityReport :one
INSERT INTO integrity_reports (
    id, kind, status, started_at, finished_at,
    accounts_checked, mismatches, provider, report_date
) VALUES (
    $1, $2, $3, $4, $5, $6, $7, $8, $9
)
RETURNING *;

-- name: GetIntegrityReport :one
SELECT * FROM integrity_reports
WHERE id = $1;

-- name: ListRecentIntegrityReports :many
SELECT * FROM integrity_reports
ORDER BY created_at DESC, id DESC
LIMIT $1;

-- name: ListAccountBalancesWithRecompute :many
-- Cached balance vs sum of postings (same CASE as RecomputeAccountBalance).
SELECT
    a.id,
    a.code,
    a.balance_minor AS cached_minor,
    COALESCE(SUM(
        CASE
            WHEN p.direction = a.normal_balance THEN p.amount_minor
            ELSE -p.amount_minor
        END
    ), 0)::bigint AS recomputed_minor
FROM accounts a
LEFT JOIN postings p ON p.account_id = a.id
GROUP BY a.id
ORDER BY a.code;

-- name: GlobalDebitCreditTotals :one
SELECT
    COALESCE(SUM(CASE WHEN direction = 'debit' THEN amount_minor ELSE 0 END), 0)::bigint AS debits_minor,
    COALESCE(SUM(CASE WHEN direction = 'credit' THEN amount_minor ELSE 0 END), 0)::bigint AS credits_minor
FROM postings;

-- name: ListProviderPaymentsInRange :many
SELECT *
FROM provider_payments
WHERE provider = sqlc.arg(provider)
  AND created_at >= sqlc.arg(from_at)
  AND created_at < sqlc.arg(until_at)
ORDER BY created_at ASC, id ASC;
