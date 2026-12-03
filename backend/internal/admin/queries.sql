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
