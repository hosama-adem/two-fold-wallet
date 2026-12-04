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

-- name: SearchTransactions :many
-- Newest first, one page at a time. The term matches part of a reference,
-- the transaction id, or the person on either side (name, @handle, phone).
-- Every other filter narrows the result.
SELECT
    t.id,
    t.reference,
    t.kind,
    t.status,
    t.amount_minor,
    t.fee_minor,
    t.currency,
    t.created_at,
    t.completed_at,
    t.from_wallet_id,
    fu.id AS from_user_id,
    fu.display_name AS from_name,
    t.to_wallet_id,
    tu.id AS to_user_id,
    tu.display_name AS to_name
FROM transactions t
LEFT JOIN wallets fw ON fw.id = t.from_wallet_id
LEFT JOIN users fu ON fu.id = fw.user_id
LEFT JOIN wallets tw ON tw.id = t.to_wallet_id
LEFT JOIN users tu ON tu.id = tw.user_id
WHERE (sqlc.narg(status)::text IS NULL OR t.status = sqlc.narg(status)::text)
  AND (sqlc.narg(kind)::text IS NULL OR t.kind = sqlc.narg(kind)::text)
  AND (sqlc.narg(from_at)::timestamptz IS NULL OR t.created_at >= sqlc.narg(from_at)::timestamptz)
  AND (sqlc.narg(until_at)::timestamptz IS NULL OR t.created_at < sqlc.narg(until_at)::timestamptz)
  AND (
      sqlc.narg(user_id)::uuid IS NULL
      OR t.initiator_user_id = sqlc.narg(user_id)::uuid
      OR fw.user_id = sqlc.narg(user_id)::uuid
      OR tw.user_id = sqlc.narg(user_id)::uuid
  )
  AND (
      sqlc.arg(term)::text = ''
      OR t.reference ILIKE '%' || sqlc.arg(term)::text || '%'
      OR t.id = sqlc.narg(txn_id)::uuid
      OR fu.display_name ILIKE '%' || sqlc.arg(term)::text || '%'
      OR tu.display_name ILIKE '%' || sqlc.arg(term)::text || '%'
      OR fu.handle::text ILIKE sqlc.arg(term)::text || '%'
      OR tu.handle::text ILIKE sqlc.arg(term)::text || '%'
      OR (
          sqlc.arg(digits)::text <> ''
          AND (
              fu.phone_e164::text LIKE '%' || sqlc.arg(digits)::text || '%'
              OR tu.phone_e164::text LIKE '%' || sqlc.arg(digits)::text || '%'
          )
      )
  )
  AND (
      sqlc.narg(cursor_at)::timestamptz IS NULL
      OR (t.created_at, t.id) < (sqlc.narg(cursor_at)::timestamptz, sqlc.narg(cursor_id)::uuid)
  )
ORDER BY t.created_at DESC, t.id DESC
LIMIT sqlc.arg(row_limit);

-- name: GetTransactionDetail :one
SELECT
    t.id,
    t.reference,
    t.kind,
    t.status,
    t.amount_minor,
    t.fee_minor,
    t.currency,
    t.note,
    t.created_at,
    t.completed_at,
    t.from_wallet_id,
    fu.id AS from_user_id,
    fu.display_name AS from_name,
    t.to_wallet_id,
    tu.id AS to_user_id,
    tu.display_name AS to_name,
    t.initiator_user_id,
    iu.display_name AS initiator_name
FROM transactions t
LEFT JOIN wallets fw ON fw.id = t.from_wallet_id
LEFT JOIN users fu ON fu.id = fw.user_id
LEFT JOIN wallets tw ON tw.id = t.to_wallet_id
LEFT JOIN users tu ON tu.id = tw.user_id
LEFT JOIN users iu ON iu.id = t.initiator_user_id
WHERE t.id = $1;

-- name: ListTransactionJournals :many
-- The original journal and any reversal of it share the transaction id.
SELECT
    j.id,
    j.kind,
    j.description,
    j.reverses_journal_id,
    j.created_at
FROM journal_entries j
WHERE j.transaction_id = $1
ORDER BY j.created_at, j.id;

-- name: ListJournalLines :many
-- Debits first, then credits, as a journal is read.
SELECT
    p.id,
    p.journal_id,
    p.account_id,
    a.code AS account_code,
    a.type AS account_type,
    p.direction,
    p.amount_minor,
    p.currency,
    p.balance_after_minor,
    u.id AS owner_user_id,
    u.display_name AS owner_name,
    m.display_name AS merchant_name
FROM postings p
JOIN accounts a ON a.id = p.account_id
LEFT JOIN users u ON u.id = a.owner_user_id
LEFT JOIN merchants m ON m.user_id = a.owner_user_id
WHERE p.journal_id = ANY(sqlc.arg(journal_ids)::uuid[])
ORDER BY p.journal_id, (p.direction = 'credit'), p.created_at, p.id;

-- name: GetTransactionProviderPayment :one
-- The raw provider payload stays out: it can carry the payer's details.
SELECT
    id,
    provider,
    direction,
    provider_ref,
    status,
    amount_minor,
    currency,
    created_at,
    updated_at
FROM provider_payments
WHERE transaction_id = $1;

-- name: LatestIntegrityReport :one
SELECT * FROM integrity_reports
WHERE kind = $1
ORDER BY created_at DESC, id DESC
LIMIT 1;

-- name: ListIntegrityReports :many
SELECT * FROM integrity_reports
ORDER BY created_at DESC, id DESC
LIMIT $1;

-- name: GetIntegrityReport :one
SELECT * FROM integrity_reports
WHERE id = $1;

-- name: InsertAdjustment :one
INSERT INTO adjustments (
    id,
    status,
    reason,
    evidence_url,
    currency,
    amount_minor,
    lines,
    created_by,
    created_at
) VALUES (
    $1, 'pending', $2, $3, $4, $5, $6, $7, $8
)
RETURNING *;

-- name: LockAdjustment :one
SELECT * FROM adjustments
WHERE id = $1
FOR UPDATE;

-- name: ListAdjustments :many
-- Pending is drafted oldest-first. Decided rows are newest decision first.
SELECT
    a.id,
    a.status,
    a.reason,
    a.evidence_url,
    a.currency,
    a.amount_minor,
    a.lines,
    a.created_by,
    c.display_name AS creator_name,
    a.decided_by,
    d.display_name AS decider_name,
    a.decision_reason,
    a.journal_id,
    a.transaction_id,
    a.created_at,
    a.decided_at
FROM adjustments a
JOIN staff_users c ON c.id = a.created_by
LEFT JOIN staff_users d ON d.id = a.decided_by
WHERE a.status = $1
ORDER BY
    CASE WHEN a.status = 'pending' THEN a.created_at END ASC,
    CASE WHEN a.status <> 'pending' THEN a.decided_at END DESC,
    a.id
LIMIT 100;

-- name: GetAdjustmentView :one
SELECT
    a.id,
    a.status,
    a.reason,
    a.evidence_url,
    a.currency,
    a.amount_minor,
    a.lines,
    a.created_by,
    c.display_name AS creator_name,
    a.decided_by,
    d.display_name AS decider_name,
    a.decision_reason,
    a.journal_id,
    a.transaction_id,
    a.created_at,
    a.decided_at
FROM adjustments a
JOIN staff_users c ON c.id = a.created_by
LEFT JOIN staff_users d ON d.id = a.decided_by
WHERE a.id = $1;

-- name: MarkAdjustmentApproved :one
UPDATE adjustments
SET status = 'approved',
    decided_by = sqlc.arg(decided_by),
    decision_reason = sqlc.arg(decision_reason),
    journal_id = sqlc.arg(journal_id),
    transaction_id = sqlc.arg(transaction_id),
    decided_at = sqlc.arg(decided_at)
WHERE id = sqlc.arg(id)
  AND status = 'pending'
  AND created_by <> sqlc.arg(decided_by)
RETURNING *;

-- name: MarkAdjustmentRejected :one
UPDATE adjustments
SET status = 'rejected',
    decided_by = sqlc.arg(decided_by),
    decision_reason = sqlc.arg(decision_reason),
    decided_at = sqlc.arg(decided_at)
WHERE id = sqlc.arg(id)
  AND status = 'pending'
  AND created_by <> sqlc.arg(decided_by)
RETURNING *;

-- name: SearchLedgerAccounts :many
-- An empty term lists platform accounts only. A term searches codes and names.
-- Wildcards in the term arrive escaped.
SELECT
    a.id,
    a.code,
    a.type,
    a.currency,
    a.owner_user_id,
    u.display_name AS owner_name,
    m.display_name AS merchant_name
FROM accounts a
LEFT JOIN users u ON u.id = a.owner_user_id
LEFT JOIN merchants m ON m.user_id = a.owner_user_id
WHERE (
        sqlc.arg(term)::text = ''
        OR a.code ILIKE '%' || sqlc.arg(term)::text || '%'
        OR u.display_name ILIKE '%' || sqlc.arg(term)::text || '%'
        OR m.display_name ILIKE '%' || sqlc.arg(term)::text || '%'
        OR a.id = sqlc.narg(id)::uuid
    )
  AND (
        sqlc.arg(term)::text <> ''
        OR a.owner_user_id IS NULL
    )
ORDER BY (a.owner_user_id IS NOT NULL), a.code
LIMIT 20;

-- name: GetLedgerAccounts :many
SELECT
    a.id,
    a.code,
    a.type,
    a.currency,
    a.owner_user_id,
    u.display_name AS owner_name,
    m.display_name AS merchant_name
FROM accounts a
LEFT JOIN users u ON u.id = a.owner_user_id
LEFT JOIN merchants m ON m.user_id = a.owner_user_id
WHERE a.id = ANY(sqlc.arg(ids)::uuid[]);

-- name: InsertAdjustmentTransaction :one
INSERT INTO transactions (
    id,
    reference,
    kind,
    status,
    amount_minor,
    fee_minor,
    currency,
    note,
    created_at
) VALUES (
    $1, $2, 'adjustment', 'pending', $3, 0, $4, $5, $6
)
RETURNING id;

-- name: CompleteAdjustmentTransaction :execrows
UPDATE transactions
SET status = 'completed',
    completed_at = $2
WHERE id = $1
  AND status = 'pending';

-- name: InsertAdjustmentEvent :exec
INSERT INTO transaction_events (
    id,
    transaction_id,
    from_status,
    to_status,
    reason,
    actor,
    created_at
) VALUES (
    $1, $2, 'pending', 'completed', $3, 'staff', $4
);

-- name: ListAuditLogs :many
SELECT
    a.id,
    a.actor_kind,
    a.actor_user_id,
    a.actor_staff_id,
    a.action,
    a.target_type,
    a.target_id,
    a.summary,
    a.request_id,
    a.created_at,
    s.display_name AS staff_name,
    s.role AS staff_role,
    u.display_name AS user_name
FROM audit_logs a
LEFT JOIN staff_users s ON s.id = a.actor_staff_id
LEFT JOIN users u ON u.id = a.actor_user_id
WHERE (sqlc.arg(action)::text = '' OR a.action = sqlc.arg(action))
  AND (sqlc.arg(actor_kind)::text = '' OR a.actor_kind = sqlc.arg(actor_kind))
  AND (sqlc.arg(target_type)::text = '' OR a.target_type = sqlc.arg(target_type))
  AND (sqlc.narg(from_at)::timestamptz IS NULL OR a.created_at >= sqlc.narg(from_at))
  AND (sqlc.narg(until_at)::timestamptz IS NULL OR a.created_at < sqlc.narg(until_at))
  AND (
        sqlc.arg(term)::text = ''
        OR a.action ILIKE '%' || sqlc.arg(term)::text || '%'
        OR coalesce(s.display_name, '') ILIKE '%' || sqlc.arg(term)::text || '%'
        OR coalesce(u.display_name, '') ILIKE '%' || sqlc.arg(term)::text || '%'
        OR coalesce(a.target_type, '') ILIKE '%' || sqlc.arg(term)::text || '%'
        OR a.target_id::text = sqlc.arg(term)::text
      )
  AND (
        sqlc.narg(cursor_at)::timestamptz IS NULL
        OR (a.created_at, a.id) < (sqlc.narg(cursor_at)::timestamptz, sqlc.narg(cursor_id)::uuid)
      )
ORDER BY a.created_at DESC, a.id DESC
LIMIT sqlc.arg(row_limit);

-- name: ListAuditActions :many
SELECT DISTINCT action
FROM audit_logs
ORDER BY action;

-- name: ListRiskFlags :many
-- Open flags are oldest first (who waited longest). Resolved flags are newest first.
SELECT
    f.id,
    f.status,
    f.created_at,
    f.resolved_at,
    d.outcome,
    d.amount_minor,
    d.currency,
    d.rules_fired,
    d.transaction_id,
    t.reference,
    t.status AS transaction_status,
    t.kind AS transaction_kind,
    COALESCE(hold.status, '') AS hold_status,
    u.id AS customer_id,
    u.display_name AS customer_name,
    u.handle AS customer_handle,
    u.phone_e164 AS customer_phone
FROM risk_flags f
JOIN users u ON u.id = f.user_id
JOIN risk_decisions d ON d.id = f.decision_id
LEFT JOIN transactions t ON t.id = d.transaction_id
LEFT JOIN LATERAL (
    SELECT h.status
    FROM wallet_holds h
    WHERE h.transaction_id = d.transaction_id
      AND h.kind = 'risk'
    ORDER BY h.created_at DESC
    LIMIT 1
) hold ON true
WHERE f.status = sqlc.arg(status)
  AND (sqlc.arg(outcome)::text = '' OR d.outcome = sqlc.arg(outcome))
  AND (
        sqlc.arg(term)::text = ''
        OR u.display_name ILIKE '%' || sqlc.arg(term) || '%' ESCAPE '\'
        OR COALESCE(u.handle, '') ILIKE '%' || sqlc.arg(term) || '%' ESCAPE '\'
        OR u.phone_e164 ILIKE '%' || sqlc.arg(term) || '%' ESCAPE '\'
        OR COALESCE(t.reference, '') ILIKE '%' || sqlc.arg(term) || '%' ESCAPE '\'
      )
ORDER BY
    CASE WHEN sqlc.arg(newest)::bool THEN f.resolved_at END DESC NULLS LAST,
    CASE WHEN NOT sqlc.arg(newest)::bool THEN f.created_at END ASC,
    f.id
LIMIT 80;

-- name: GetRiskFlag :one
SELECT
    f.id,
    f.user_id,
    f.status,
    f.notes,
    f.resolution,
    f.created_at,
    f.resolved_at,
    d.outcome,
    d.amount_minor,
    d.currency,
    d.rules_fired,
    d.transaction_id,
    t.reference,
    t.status AS transaction_status,
    t.kind AS transaction_kind,
    t.fee_minor,
    t.note AS transaction_note,
    COALESCE(hold.status, '') AS hold_status,
    COALESCE(hold.amount_minor, 0) AS hold_amount_minor,
    u.display_name AS customer_name,
    u.handle AS customer_handle,
    u.phone_e164 AS customer_phone,
    ru.display_name AS recipient_name,
    ru.handle AS recipient_handle,
    s.display_name AS resolver_name
FROM risk_flags f
JOIN users u ON u.id = f.user_id
JOIN risk_decisions d ON d.id = f.decision_id
LEFT JOIN transactions t ON t.id = d.transaction_id
LEFT JOIN users ru ON ru.id = d.recipient_user_id
LEFT JOIN staff_users s ON s.id = f.resolved_by
LEFT JOIN LATERAL (
    SELECT h.status, h.amount_minor
    FROM wallet_holds h
    WHERE h.transaction_id = d.transaction_id
      AND h.kind = 'risk'
    ORDER BY h.created_at DESC
    LIMIT 1
) hold ON true
WHERE f.id = $1;

-- name: ListRiskHistory :many
SELECT
    t.id,
    t.reference,
    t.kind,
    t.status,
    CASE WHEN fw.user_id = sqlc.arg(user_id) THEN 'out' ELSE 'in' END::text AS direction,
    t.amount_minor,
    t.fee_minor,
    t.currency,
    t.created_at
FROM transactions t
LEFT JOIN wallets fw ON fw.id = t.from_wallet_id
LEFT JOIN wallets tw ON tw.id = t.to_wallet_id
WHERE fw.user_id = sqlc.arg(user_id)
   OR tw.user_id = sqlc.arg(user_id)
ORDER BY t.created_at DESC, t.id DESC
LIMIT 8;

-- name: LockRiskFlag :one
SELECT
    f.id,
    f.user_id,
    f.status,
    d.outcome,
    d.transaction_id
FROM risk_flags f
JOIN risk_decisions d ON d.id = f.decision_id
WHERE f.id = $1
FOR UPDATE OF f;

-- name: ResolveRiskFlag :execrows
UPDATE risk_flags
SET status = sqlc.arg(status),
    resolution = sqlc.arg(status),
    notes = sqlc.arg(notes),
    resolved_by = sqlc.arg(resolved_by),
    resolved_at = sqlc.arg(resolved_at)
WHERE id = sqlc.arg(id)
  AND status = 'open';
