-- name: CountOutgoingCompleted :one
-- Completed outgoing transfers in [since, now).
SELECT COUNT(*)::bigint AS n
FROM transactions t
JOIN wallets w ON w.id = t.from_wallet_id
WHERE w.user_id = sqlc.arg(user_id)::uuid
  AND t.status = 'completed'
  AND t.kind IN ('p2p', 'merchant_payment', 'money_request')
  AND t.created_at >= sqlc.arg(since)::timestamptz
  AND t.created_at < sqlc.arg(until_at)::timestamptz;

-- name: CountNewRecipients :one
-- Recipients first seen in the window (no earlier completed send to them).
SELECT COUNT(*)::bigint AS n
FROM (
    SELECT tw.user_id AS recipient_id, MIN(t.created_at) AS first_at
    FROM transactions t
    JOIN wallets fw ON fw.id = t.from_wallet_id
    JOIN wallets tw ON tw.id = t.to_wallet_id
    WHERE fw.user_id = sqlc.arg(user_id)::uuid
      AND t.status = 'completed'
      AND t.kind IN ('p2p', 'merchant_payment', 'money_request')
      AND t.to_wallet_id IS NOT NULL
    GROUP BY tw.user_id
) firsts
WHERE firsts.first_at >= sqlc.arg(since)::timestamptz
  AND firsts.first_at < sqlc.arg(until_at)::timestamptz;

-- name: MedianOutgoingAmount :one
-- Median completed outgoing amount over the window. Zero when there is none.
SELECT COALESCE(
    (
        SELECT PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY t.amount_minor)::bigint
        FROM transactions t
        JOIN wallets w ON w.id = t.from_wallet_id
        WHERE w.user_id = sqlc.arg(user_id)::uuid
          AND t.status = 'completed'
          AND t.kind IN ('p2p', 'merchant_payment', 'money_request', 'cash_out')
          AND t.created_at >= sqlc.arg(since)::timestamptz
          AND t.created_at < sqlc.arg(until_at)::timestamptz
    ),
    0
)::bigint AS median_minor;

-- name: DeviceFirstSeenAt :one
-- Earliest session with this fingerprint. pgx.ErrNoRows when never seen.
SELECT created_at
FROM sessions
WHERE user_id = sqlc.arg(user_id)::uuid
  AND user_agent IS NOT NULL
  AND user_agent = sqlc.arg(device)::text
ORDER BY created_at ASC
LIMIT 1;

-- name: RecentInboundTotal :one
-- Money that arrived into the user's wallets in the window.
SELECT COALESCE(SUM(t.amount_minor), 0)::bigint AS total_minor
FROM transactions t
JOIN wallets w ON w.id = t.to_wallet_id
WHERE w.user_id = sqlc.arg(user_id)::uuid
  AND t.status = 'completed'
  AND t.created_at >= sqlc.arg(since)::timestamptz
  AND t.created_at < sqlc.arg(until_at)::timestamptz;

-- name: InsertRiskDecision :one
INSERT INTO risk_decisions (
    id, user_id, recipient_user_id, transaction_id,
    amount_minor, currency, outcome, rules_fired, device_fingerprint, created_at
) VALUES (
    $1, $2, $3, $4, $5, $6, $7, $8, $9, $10
)
RETURNING *;

-- name: AttachDecisionTransaction :exec
UPDATE risk_decisions
SET transaction_id = $2
WHERE id = $1
  AND transaction_id IS NULL;

-- name: InsertRiskFlag :one
INSERT INTO risk_flags (id, user_id, decision_id, status, created_at)
VALUES ($1, $2, $3, 'open', $4)
RETURNING *;

-- name: InsertRiskHold :one
INSERT INTO wallet_holds (
    id, wallet_id, amount_minor, currency, kind, status, transaction_id, created_at
) VALUES (
    $1, $2, $3, $4, 'risk', 'pending', $5, $6
)
RETURNING *;
