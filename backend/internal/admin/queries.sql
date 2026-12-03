-- name: CountActiveAdmins :one
SELECT count(*) FROM staff_users
WHERE role = 'admin'
  AND status = 'active';

-- name: InsertStaff :one
INSERT INTO staff_users (
    id,
    email,
    display_name,
    password_hash,
    role,
    created_at,
    updated_at
) VALUES (
    $1, $2, $3, $4, $5, $6, $6
)
RETURNING *;

-- name: GetStaffByEmail :one
SELECT * FROM staff_users
WHERE email = $1;

-- name: GetStaffByID :one
SELECT * FROM staff_users
WHERE id = $1;

-- name: ListStaff :many
SELECT * FROM staff_users
ORDER BY created_at, id;

-- name: SetPendingTOTP :exec
UPDATE staff_users
SET totp_pending_secret = $2,
    totp_pending_nonce = $3,
    updated_at = $4
WHERE id = $1
  AND totp_enrolled_at IS NULL;

-- name: ConfirmTOTP :one
-- Promotes the pending secret. The step is recorded so the enrolment code
-- cannot be replayed as a login code.
UPDATE staff_users
SET totp_secret = totp_pending_secret,
    totp_nonce = totp_pending_nonce,
    totp_enrolled_at = sqlc.arg(now),
    totp_pending_secret = NULL,
    totp_pending_nonce = NULL,
    totp_last_step = sqlc.arg(step),
    failed_attempts = 0,
    locked_until = NULL,
    updated_at = sqlc.arg(now)
WHERE id = sqlc.arg(id)
  AND totp_enrolled_at IS NULL
  AND totp_pending_secret IS NOT NULL
RETURNING *;

-- name: AcceptTOTPStep :one
-- Atomic replay guard: a step is accepted once, and only moving forward.
UPDATE staff_users
SET totp_last_step = sqlc.arg(step),
    failed_attempts = 0,
    locked_until = NULL,
    updated_at = sqlc.arg(now)
WHERE id = sqlc.arg(id)
  AND totp_enrolled_at IS NOT NULL
  AND (totp_last_step IS NULL OR totp_last_step < sqlc.arg(step))
RETURNING *;

-- name: RecordStaffFailure :one
-- Every max_attempts-th failure locks the account until locked_until and
-- starts the count again.
UPDATE staff_users
SET failed_attempts = CASE
        WHEN failed_attempts + 1 >= sqlc.arg(max_attempts)::int THEN 0
        ELSE failed_attempts + 1
    END,
    locked_until = CASE
        WHEN failed_attempts + 1 >= sqlc.arg(max_attempts)::int THEN sqlc.arg(lock_until)::timestamptz
        ELSE locked_until
    END,
    updated_at = sqlc.arg(now)
WHERE id = sqlc.arg(id)
RETURNING *;

-- name: CreateStaffSession :one
INSERT INTO staff_sessions (
    id,
    staff_id,
    user_agent,
    ip,
    expires_at,
    created_at
) VALUES (
    $1, $2, $3, $4, $5, $6
)
RETURNING *;

-- name: GetStaffSession :one
SELECT * FROM staff_sessions
WHERE id = $1;

-- name: RevokeStaffSession :execrows
UPDATE staff_sessions
SET revoked_at = $2
WHERE id = $1
  AND revoked_at IS NULL;

-- name: SearchCustomers :many
-- An empty term lists the newest sign-ups. Wildcards in the term arrive
-- escaped, so a customer named "100%" matches only that.
SELECT
    u.id,
    u.phone_e164,
    u.handle,
    u.display_name,
    u.kyc_tier,
    u.status,
    u.created_at,
    EXISTS (
        SELECT 1 FROM wallets w
        WHERE w.user_id = u.id AND w.status = 'frozen'
    )::boolean AS frozen
FROM users u
WHERE sqlc.arg(term)::text = ''
   OR u.display_name ILIKE '%' || sqlc.arg(term)::text || '%'
   OR u.handle::text ILIKE sqlc.arg(term)::text || '%'
   OR (sqlc.arg(digits)::text <> '' AND u.phone_e164::text LIKE '%' || sqlc.arg(digits)::text || '%')
   OR u.id = sqlc.narg(id)::uuid
ORDER BY u.created_at DESC, u.id DESC
LIMIT sqlc.arg(row_limit);

-- name: GetCustomer :one
SELECT
    id,
    phone_e164,
    handle,
    display_name,
    kyc_tier,
    status,
    phone_verified_at,
    (pin_hash IS NOT NULL)::boolean AS pin_set,
    pin_locked_until,
    created_at
FROM users
WHERE id = $1;

-- name: ListCustomerWallets :many
SELECT
    wallet_id,
    currency,
    status,
    freeze_mode,
    frozen_reason,
    ledger_balance_minor,
    held_minor,
    available_minor
FROM wallet_balances
WHERE user_id = $1
ORDER BY currency;

-- name: ListCustomerKYC :many
SELECT
    k.id,
    k.target_tier,
    k.status,
    k.reason,
    k.reviewed_at,
    k.created_at,
    s.display_name AS reviewer_name
FROM kyc_submissions k
LEFT JOIN staff_users s ON s.id = k.reviewed_by
WHERE k.user_id = $1
ORDER BY k.created_at DESC, k.id DESC
LIMIT 10;

-- name: ListCustomerActivity :many
-- The customer's side of each transaction: outgoing when the money left one
-- of their wallets.
WITH mine AS (
    SELECT id FROM wallets WHERE user_id = sqlc.arg(user_id)::uuid
)
SELECT
    t.id,
    t.reference,
    t.kind,
    t.status,
    t.amount_minor,
    t.fee_minor,
    t.currency,
    t.created_at,
    (t.from_wallet_id IS NOT NULL AND t.from_wallet_id IN (SELECT id FROM mine))::boolean AS outgoing
FROM transactions t
WHERE t.initiator_user_id = sqlc.arg(user_id)::uuid
   OR t.from_wallet_id IN (SELECT id FROM mine)
   OR t.to_wallet_id IN (SELECT id FROM mine)
ORDER BY t.created_at DESC, t.id DESC
LIMIT 20;

-- name: ListCustomerStaffActions :many
-- Staff actions on the customer, their wallets, and their KYC submissions.
SELECT
    a.id,
    a.action,
    a.target_type,
    a.target_id,
    a.summary,
    a.created_at,
    a.actor_staff_id,
    s.display_name AS actor_name,
    s.role AS actor_role
FROM audit_logs a
LEFT JOIN staff_users s ON s.id = a.actor_staff_id
WHERE a.actor_kind = 'staff'
  AND (
      a.target_id = sqlc.arg(user_id)::uuid
      OR a.target_id IN (SELECT w.id FROM wallets w WHERE w.user_id = sqlc.arg(user_id)::uuid)
      OR a.target_id IN (SELECT k.id FROM kyc_submissions k WHERE k.user_id = sqlc.arg(user_id)::uuid)
  )
ORDER BY a.created_at DESC, a.id DESC
LIMIT 50;

-- name: CustomerExists :one
SELECT EXISTS (SELECT 1 FROM users WHERE id = $1)::boolean;

-- name: ListKYCQueue :many
-- Oldest first: whoever has waited longest is reviewed next.
SELECT
    k.id,
    k.user_id,
    k.target_tier,
    k.data,
    k.document_keys,
    k.status,
    k.reason,
    k.reviewed_at,
    k.created_at,
    u.display_name,
    u.phone_e164,
    u.kyc_tier AS current_tier,
    tl.per_txn_minor,
    tl.daily_minor,
    tl.monthly_minor,
    tl.max_balance_minor,
    tl.can_withdraw,
    s.display_name AS reviewer_name
FROM kyc_submissions k
JOIN users u ON u.id = k.user_id
JOIN tier_limits tl ON tl.tier = k.target_tier
LEFT JOIN staff_users s ON s.id = k.reviewed_by
WHERE k.status = 'submitted'
ORDER BY k.created_at, k.id
LIMIT 50;

-- name: ListKYCDecided :many
SELECT
    k.id,
    k.user_id,
    k.target_tier,
    k.data,
    k.document_keys,
    k.status,
    k.reason,
    k.reviewed_at,
    k.created_at,
    u.display_name,
    u.phone_e164,
    u.kyc_tier AS current_tier,
    tl.per_txn_minor,
    tl.daily_minor,
    tl.monthly_minor,
    tl.max_balance_minor,
    tl.can_withdraw,
    s.display_name AS reviewer_name
FROM kyc_submissions k
JOIN users u ON u.id = k.user_id
JOIN tier_limits tl ON tl.tier = k.target_tier
LEFT JOIN staff_users s ON s.id = k.reviewed_by
WHERE k.status <> 'submitted'
ORDER BY k.reviewed_at DESC, k.id DESC
LIMIT 50;

-- name: LockKYCSubmission :one
SELECT * FROM kyc_submissions
WHERE id = $1
FOR UPDATE;

-- name: DecideKYCSubmission :one
UPDATE kyc_submissions
SET status = sqlc.arg(status),
    reviewed_by = sqlc.arg(staff_id),
    reviewed_at = sqlc.arg(now),
    reason = sqlc.arg(reason)
WHERE id = sqlc.arg(id)
  AND status = 'submitted'
RETURNING *;

-- name: LockCustomerTier :one
SELECT kyc_tier FROM users
WHERE id = $1
FOR UPDATE;

-- name: SetCustomerTier :exec
UPDATE users
SET kyc_tier = $2,
    updated_at = $3
WHERE id = $1;

-- name: LockWallet :one
SELECT * FROM wallets
WHERE id = $1
FOR UPDATE;

-- name: SetWalletFreeze :one
UPDATE wallets
SET status = $2,
    freeze_mode = $3,
    frozen_reason = $4,
    updated_at = $5
WHERE id = $1
RETURNING *;
