-- name: GetOwnerTier :one
SELECT kyc_tier, status
FROM users
WHERE id = $1;

-- name: InsertMerchant :one
INSERT INTO merchants (
    id, user_id, display_name, category, code, qr_secret
) VALUES (
    $1, $2, $3, $4, $5, $6
)
RETURNING *;

-- name: GetMerchantByUserID :one
SELECT * FROM merchants
WHERE user_id = $1;

-- name: GetPayableMerchantByID :one
-- A merchant can take money only while its owner is active and verified and
-- still has an open ETB wallet — the same bar a P2P recipient clears.
SELECT m.*
FROM merchants m
JOIN users u ON u.id = m.user_id
JOIN wallets w ON w.user_id = u.id AND w.currency = 'ETB' AND w.status <> 'closed'
WHERE m.id = $1
  AND u.status = 'active'
  AND u.phone_verified_at IS NOT NULL;

-- name: GetPayableMerchantByCode :one
SELECT m.*
FROM merchants m
JOIN users u ON u.id = m.user_id
JOIN wallets w ON w.user_id = u.id AND w.currency = 'ETB' AND w.status <> 'closed'
WHERE m.code = $1
  AND u.status = 'active'
  AND u.phone_verified_at IS NOT NULL;
