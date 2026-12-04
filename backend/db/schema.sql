-- Canonical schema snapshot for sqlc (keep in sync with goose migrations).
CREATE EXTENSION IF NOT EXISTS citext;

CREATE TABLE users (
    id                  UUID PRIMARY KEY,
    phone_e164          CITEXT NOT NULL,
    handle              CITEXT,
    display_name        TEXT NOT NULL,
    password_hash       TEXT NOT NULL,
    pin_hash            TEXT,
    pin_failed_count    INTEGER NOT NULL DEFAULT 0,
    pin_locked_until    TIMESTAMPTZ,
    kyc_tier            SMALLINT NOT NULL DEFAULT 0,
    phone_verified_at   TIMESTAMPTZ,
    status              TEXT NOT NULL DEFAULT 'pending_verification',
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT users_phone_e164_unique UNIQUE (phone_e164),
    CONSTRAINT users_handle_unique UNIQUE (handle),
    CONSTRAINT users_phone_e164_format CHECK (phone_e164::text ~ '^\+251[79][0-9]{8}$'),
    CONSTRAINT users_kyc_tier_range CHECK (kyc_tier BETWEEN 0 AND 2),
    CONSTRAINT users_pin_failed_count_nonneg CHECK (pin_failed_count >= 0),
    CONSTRAINT users_status_known CHECK (
        status IN ('pending_verification', 'active', 'suspended', 'closed')
    )
);

CREATE TABLE otp_codes (
    id           UUID PRIMARY KEY,
    phone_e164   CITEXT NOT NULL,
    purpose      TEXT NOT NULL,
    code_hash    TEXT NOT NULL,
    attempts     INTEGER NOT NULL DEFAULT 0,
    expires_at   TIMESTAMPTZ NOT NULL,
    consumed_at  TIMESTAMPTZ,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT otp_codes_attempts_nonneg CHECK (attempts >= 0),
    CONSTRAINT otp_codes_purpose_known CHECK (
        purpose IN ('verify_phone', 'reset_password', 'reset_pin')
    )
);

CREATE INDEX otp_codes_active_phone_purpose_idx
    ON otp_codes (phone_e164, purpose)
    WHERE consumed_at IS NULL;

CREATE TABLE sessions (
    id            UUID PRIMARY KEY,
    user_id       UUID NOT NULL REFERENCES users (id),
    family_id     UUID NOT NULL,
    refresh_hash  TEXT NOT NULL,
    user_agent    TEXT,
    ip            TEXT,
    expires_at    TIMESTAMPTZ NOT NULL,
    revoked_at    TIMESTAMPTZ,
    replaced_by   UUID REFERENCES sessions (id),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT sessions_refresh_hash_unique UNIQUE (refresh_hash)
);

CREATE INDEX sessions_user_id_idx ON sessions (user_id);
CREATE INDEX sessions_family_id_idx ON sessions (family_id);
CREATE INDEX sessions_active_user_idx
    ON sessions (user_id)
    WHERE revoked_at IS NULL;

CREATE TABLE audit_logs (
    id              UUID PRIMARY KEY,
    actor_user_id   UUID REFERENCES users (id),
    actor_kind      TEXT NOT NULL,
    action          TEXT NOT NULL,
    target_type     TEXT,
    target_id       UUID,
    summary         JSONB NOT NULL DEFAULT '{}'::jsonb,
    ip              TEXT,
    user_agent      TEXT,
    request_id      TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT audit_logs_actor_kind_known CHECK (
        actor_kind IN ('user', 'staff', 'system', 'anonymous')
    )
);

CREATE INDEX audit_logs_actor_user_id_idx ON audit_logs (actor_user_id);
CREATE INDEX audit_logs_action_idx ON audit_logs (action);
CREATE INDEX audit_logs_target_idx ON audit_logs (target_type, target_id);
CREATE INDEX audit_logs_created_at_idx ON audit_logs (created_at DESC);

-- Append-only. Row triggers miss TRUNCATE, so that statement has its own.
CREATE OR REPLACE FUNCTION audit_logs_append_only()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'audit_logs is append-only'
        USING ERRCODE = 'integrity_constraint_violation';
    RETURN NULL;
END;
$$;

CREATE TRIGGER audit_logs_no_update
    BEFORE UPDATE ON audit_logs
    FOR EACH ROW
    EXECUTE PROCEDURE audit_logs_append_only();

CREATE TRIGGER audit_logs_no_delete
    BEFORE DELETE ON audit_logs
    FOR EACH ROW
    EXECUTE PROCEDURE audit_logs_append_only();

CREATE TRIGGER audit_logs_no_truncate
    BEFORE TRUNCATE ON audit_logs
    FOR EACH STATEMENT
    EXECUTE PROCEDURE audit_logs_append_only();

-- Ledger (migrations 00005–00011). Seeds live in 00009, not in this snapshot.
-- A user wallet is a liability. Postings store direction + a positive amount.

CREATE TABLE accounts (
    id               UUID PRIMARY KEY,
    code             TEXT NOT NULL,
    type             TEXT NOT NULL,
    normal_balance   TEXT NOT NULL,
    currency         TEXT NOT NULL,
    allow_negative   BOOLEAN NOT NULL DEFAULT false,
    balance_minor    BIGINT NOT NULL DEFAULT 0,
    version          BIGINT NOT NULL DEFAULT 0,
    owner_user_id    UUID REFERENCES users (id),
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT accounts_code_unique UNIQUE (code),
    CONSTRAINT accounts_id_currency_unique UNIQUE (id, currency),
    CONSTRAINT accounts_code_format CHECK (code ~ '^[a-z0-9_.:-]{1,64}$'),
    CONSTRAINT accounts_type_known CHECK (
        type IN ('asset', 'liability', 'revenue', 'expense', 'equity')
    ),
    CONSTRAINT accounts_normal_balance_known CHECK (
        normal_balance IN ('debit', 'credit')
    ),
    CONSTRAINT accounts_type_normal_balance_match CHECK (
        (type IN ('asset', 'expense') AND normal_balance = 'debit')
        OR (type IN ('liability', 'revenue', 'equity') AND normal_balance = 'credit')
    ),
    CONSTRAINT accounts_currency_format CHECK (currency ~ '^[A-Z]{3}$'),
    CONSTRAINT accounts_version_nonneg CHECK (version >= 0),
    CONSTRAINT accounts_balance_nonneg_unless_allowed CHECK (
        allow_negative OR balance_minor >= 0
    ),
    CONSTRAINT accounts_system_code_iff_ownerless CHECK (
        (owner_user_id IS NULL) = (
            code IN (
                'provider_clearing:telebirr',
                'provider_clearing:chapa',
                'payouts_pending',
                'fee_revenue',
                'suspense'
            )
        )
    )
);

CREATE INDEX accounts_owner_user_id_idx ON accounts (owner_user_id);

CREATE INDEX accounts_system_idx
    ON accounts (code)
    WHERE owner_user_id IS NULL;

CREATE TABLE transactions (
    id                 UUID PRIMARY KEY,
    reference          TEXT NOT NULL,
    kind               TEXT NOT NULL,
    status             TEXT NOT NULL,
    initiator_user_id  UUID REFERENCES users (id),
    from_wallet_id     UUID,
    to_wallet_id       UUID,
    amount_minor       BIGINT NOT NULL,
    fee_minor          BIGINT NOT NULL DEFAULT 0,
    currency           TEXT NOT NULL,
    note               TEXT,
    idempotency_key    TEXT,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    completed_at       TIMESTAMPTZ,

    CONSTRAINT transactions_reference_unique UNIQUE (reference),
    CONSTRAINT transactions_reference_present CHECK (length(btrim(reference)) > 0),
    CONSTRAINT transactions_kind_known CHECK (
        kind IN (
            'p2p',
            'top_up',
            'cash_out',
            'merchant_payment',
            'money_request',
            'adjustment'
        )
    ),
    CONSTRAINT transactions_status_known CHECK (
        status IN (
            'pending',
            'processing',
            'needs_review',
            'completed',
            'failed',
            'reversed',
            'expired',
            'cancelled'
        )
    ),
    CONSTRAINT transactions_currency_format CHECK (currency ~ '^[A-Z]{3}$'),
    CONSTRAINT transactions_amount_positive CHECK (
        amount_minor > 0 AND amount_minor <= 1000000000000000
    ),
    CONSTRAINT transactions_fee_nonneg CHECK (
        fee_minor >= 0 AND fee_minor <= 1000000000000000
    ),
    CONSTRAINT transactions_wallets_distinct CHECK (
        from_wallet_id IS NULL
        OR to_wallet_id IS NULL
        OR from_wallet_id <> to_wallet_id
    ),
    CONSTRAINT transactions_idempotency_key_uuid CHECK (
        idempotency_key IS NULL
        OR idempotency_key ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    )
);

CREATE UNIQUE INDEX transactions_user_idempotency_key_idx
    ON transactions (initiator_user_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL AND initiator_user_id IS NOT NULL;

CREATE INDEX transactions_initiator_user_id_idx ON transactions (initiator_user_id);
CREATE INDEX transactions_status_idx ON transactions (status);
CREATE INDEX transactions_created_at_idx ON transactions (created_at DESC);

-- History keyset list (FR-HIS-1, migration 00016). One index per participant
-- predicate, each carrying the newest-first sort so an OR of the three can
-- BitmapOr without OFFSET.
CREATE INDEX transactions_from_wallet_created_id_idx
    ON transactions (from_wallet_id, created_at DESC, id DESC);
CREATE INDEX transactions_to_wallet_created_id_idx
    ON transactions (to_wallet_id, created_at DESC, id DESC);
CREATE INDEX transactions_initiator_created_id_idx
    ON transactions (initiator_user_id, created_at DESC, id DESC);

CREATE TABLE transaction_events (
    id               UUID PRIMARY KEY,
    transaction_id   UUID NOT NULL REFERENCES transactions (id),
    from_status      TEXT NOT NULL,
    to_status        TEXT NOT NULL,
    reason           TEXT,
    actor            TEXT NOT NULL,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT transaction_events_from_status_known CHECK (
        from_status IN (
            'pending',
            'processing',
            'needs_review',
            'completed',
            'failed',
            'reversed',
            'expired',
            'cancelled'
        )
    ),
    CONSTRAINT transaction_events_to_status_known CHECK (
        to_status IN (
            'pending',
            'processing',
            'needs_review',
            'completed',
            'failed',
            'reversed',
            'expired',
            'cancelled'
        )
    ),
    CONSTRAINT transaction_events_status_moves CHECK (from_status <> to_status),
    CONSTRAINT transaction_events_actor_known CHECK (
        actor IN ('user', 'staff', 'system', 'provider')
    )
);

CREATE INDEX transaction_events_transaction_id_idx
    ON transaction_events (transaction_id, created_at);

CREATE TABLE journal_entries (
    id                   UUID PRIMARY KEY,
    transaction_id       UUID REFERENCES transactions (id),
    kind                 TEXT NOT NULL,
    reverses_journal_id  UUID REFERENCES journal_entries (id),
    description          TEXT,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT journal_entries_reverses_unique UNIQUE (reverses_journal_id),
    CONSTRAINT journal_entries_kind_known CHECK (
        kind IN (
            'p2p',
            'top_up',
            'cash_out',
            'merchant_payment',
            'money_request',
            'adjustment',
            'reversal'
        )
    ),
    CONSTRAINT journal_entries_reversal_link CHECK (
        (
            kind = 'reversal'
            AND reverses_journal_id IS NOT NULL
            AND reverses_journal_id <> id
        )
        OR (
            kind <> 'reversal'
            AND reverses_journal_id IS NULL
        )
    )
);

CREATE INDEX journal_entries_transaction_id_idx ON journal_entries (transaction_id);
CREATE INDEX journal_entries_created_at_idx ON journal_entries (created_at DESC);

CREATE TABLE postings (
    id                   UUID PRIMARY KEY,
    journal_id           UUID NOT NULL REFERENCES journal_entries (id),
    account_id           UUID NOT NULL,
    direction            TEXT NOT NULL,
    amount_minor         BIGINT NOT NULL,
    currency             TEXT NOT NULL,
    balance_after_minor  BIGINT NOT NULL,
    account_version      BIGINT NOT NULL,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT postings_direction_known CHECK (direction IN ('debit', 'credit')),
    CONSTRAINT postings_amount_positive CHECK (
        amount_minor > 0 AND amount_minor <= 1000000000000000
    ),
    CONSTRAINT postings_currency_format CHECK (currency ~ '^[A-Z]{3}$'),
    CONSTRAINT postings_account_version_nonneg CHECK (account_version >= 0),
    CONSTRAINT postings_account_currency_fk
        FOREIGN KEY (account_id, currency) REFERENCES accounts (id, currency)
);

CREATE INDEX postings_journal_id_idx ON postings (journal_id);
CREATE INDEX postings_account_created_at_idx ON postings (account_id, created_at);

CREATE OR REPLACE FUNCTION assert_journal_balanced() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    jid uuid;
BEGIN
    IF TG_OP = 'DELETE' THEN
        jid := OLD.journal_id;
    ELSE
        jid := NEW.journal_id;
    END IF;

    IF EXISTS (
        SELECT 1
        FROM postings
        WHERE journal_id = jid
        GROUP BY currency
        HAVING SUM(CASE WHEN direction = 'debit' THEN amount_minor ELSE 0 END)
            <> SUM(CASE WHEN direction = 'credit' THEN amount_minor ELSE 0 END)
    ) THEN
        RAISE EXCEPTION
            'postings_journal_balanced: journal % debits do not equal credits',
            jid
            USING ERRCODE = '23514';
    END IF;

    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER postings_journal_balanced
    AFTER INSERT OR UPDATE OR DELETE ON postings
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    EXECUTE PROCEDURE assert_journal_balanced();

-- History. Corrections are new reversal journals (migration 00011).
CREATE OR REPLACE FUNCTION ledger_append_only()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION '% is append-only', TG_TABLE_NAME
        USING ERRCODE = 'integrity_constraint_violation';
    RETURN NULL;
END;
$$;

CREATE TRIGGER journal_entries_no_update
    BEFORE UPDATE ON journal_entries
    FOR EACH ROW
    EXECUTE PROCEDURE ledger_append_only();

CREATE TRIGGER journal_entries_no_delete
    BEFORE DELETE ON journal_entries
    FOR EACH ROW
    EXECUTE PROCEDURE ledger_append_only();

CREATE TRIGGER journal_entries_no_truncate
    BEFORE TRUNCATE ON journal_entries
    FOR EACH STATEMENT
    EXECUTE PROCEDURE ledger_append_only();

CREATE TRIGGER postings_no_update
    BEFORE UPDATE ON postings
    FOR EACH ROW
    EXECUTE PROCEDURE ledger_append_only();

CREATE TRIGGER postings_no_delete
    BEFORE DELETE ON postings
    FOR EACH ROW
    EXECUTE PROCEDURE ledger_append_only();

CREATE TRIGGER postings_no_truncate
    BEFORE TRUNCATE ON postings
    FOR EACH STATEMENT
    EXECUTE PROCEDURE ledger_append_only();

-- A wallet is the user-facing face of one liability account.
-- available balance is not stored: wallet_balances is ledger minus pending holds.
CREATE TABLE wallets (
    id             UUID PRIMARY KEY,
    user_id        UUID NOT NULL REFERENCES users (id),
    account_id     UUID NOT NULL REFERENCES accounts (id),
    currency       TEXT NOT NULL,
    status         TEXT NOT NULL DEFAULT 'active',
    freeze_mode    TEXT NOT NULL DEFAULT 'none',
    frozen_reason  TEXT,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT wallets_user_currency_unique UNIQUE (user_id, currency),
    CONSTRAINT wallets_account_id_unique UNIQUE (account_id),
    CONSTRAINT wallets_id_currency_unique UNIQUE (id, currency),
    CONSTRAINT wallets_currency_etb CHECK (currency = 'ETB'),
    CONSTRAINT wallets_status_known CHECK (status IN ('active', 'frozen', 'closed')),
    CONSTRAINT wallets_freeze_mode_known CHECK (freeze_mode IN ('none', 'debit', 'full')),
    CONSTRAINT wallets_freeze_consistent CHECK (
        (
            status = 'frozen'
            AND freeze_mode IN ('debit', 'full')
            AND frozen_reason IS NOT NULL
            AND length(btrim(frozen_reason)) BETWEEN 1 AND 200
        )
        OR (
            status IN ('active', 'closed')
            AND freeze_mode = 'none'
            AND frozen_reason IS NULL
        )
    )
);

CREATE INDEX wallets_user_id_idx ON wallets (user_id);

CREATE OR REPLACE FUNCTION wallets_require_liability_account()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    acct accounts%ROWTYPE;
BEGIN
    SELECT * INTO acct FROM accounts WHERE id = NEW.account_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'wallets_account_required'
            USING ERRCODE = '23503';
    END IF;
    IF acct.type <> 'liability'
       OR acct.normal_balance <> 'credit'
       OR acct.currency <> NEW.currency
       OR acct.owner_user_id IS DISTINCT FROM NEW.user_id
       OR acct.allow_negative THEN
        RAISE EXCEPTION 'wallets_account_must_be_user_liability'
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER wallets_require_liability_account
    BEFORE INSERT OR UPDATE OF account_id, user_id, currency ON wallets
    FOR EACH ROW
    EXECUTE PROCEDURE wallets_require_liability_account();

CREATE TABLE wallet_holds (
    id            UUID PRIMARY KEY,
    wallet_id     UUID NOT NULL,
    amount_minor  BIGINT NOT NULL,
    currency      TEXT NOT NULL,
    kind          TEXT NOT NULL,
    status        TEXT NOT NULL DEFAULT 'pending',
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    released_at   TIMESTAMPTZ,

    CONSTRAINT wallet_holds_amount_positive CHECK (amount_minor > 0),
    CONSTRAINT wallet_holds_kind_known CHECK (kind IN ('withdrawal')),
    CONSTRAINT wallet_holds_status_known CHECK (status IN ('pending', 'posted', 'released')),
    CONSTRAINT wallet_holds_released_at_consistent CHECK (
        (status = 'pending' AND released_at IS NULL)
        OR (status IN ('posted', 'released') AND released_at IS NOT NULL)
    ),
    CONSTRAINT wallet_holds_wallet_currency_fk
        FOREIGN KEY (wallet_id, currency) REFERENCES wallets (id, currency)
);

CREATE INDEX wallet_holds_pending_idx
    ON wallet_holds (wallet_id)
    WHERE status = 'pending';

CREATE VIEW wallet_balances AS
SELECT
    w.id AS wallet_id,
    w.user_id,
    w.account_id,
    w.currency,
    w.status,
    w.freeze_mode,
    w.frozen_reason,
    a.balance_minor AS ledger_balance_minor,
    COALESCE(h.held_minor, 0)::bigint AS held_minor,
    (a.balance_minor - COALESCE(h.held_minor, 0))::bigint AS available_minor
FROM wallets w
JOIN accounts a ON a.id = w.account_id
LEFT JOIN (
    SELECT wallet_id, SUM(amount_minor)::bigint AS held_minor
    FROM wallet_holds
    WHERE status = 'pending'
    GROUP BY wallet_id
) h ON h.wallet_id = w.id;

CREATE TABLE idempotency_keys (
    user_id                UUID NOT NULL REFERENCES users (id),
    key                    TEXT NOT NULL,
    request_hash           TEXT NOT NULL,
    state                  TEXT NOT NULL,
    response_code          INTEGER,
    response_body          BYTEA,
    response_content_type  TEXT,
    created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at             TIMESTAMPTZ NOT NULL,

    PRIMARY KEY (user_id, key),

    CONSTRAINT idempotency_keys_key_uuid_v4 CHECK (
        key ~* '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    ),
    CONSTRAINT idempotency_keys_request_hash_sha256 CHECK (
        request_hash ~ '^[0-9a-f]{64}$'
    ),
    CONSTRAINT idempotency_keys_state_known CHECK (
        state IN ('in_progress', 'completed')
    ),
    CONSTRAINT idempotency_keys_response_consistent CHECK (
        (
            state = 'in_progress'
            AND response_code IS NULL
            AND response_body IS NULL
            AND response_content_type IS NULL
        )
        OR (
            state = 'completed'
            AND response_code IS NOT NULL
            AND response_code BETWEEN 100 AND 599
            AND response_body IS NOT NULL
            AND response_content_type IS NOT NULL
            AND length(btrim(response_content_type)) BETWEEN 1 AND 200
        )
    ),
    CONSTRAINT idempotency_keys_expires_after_created CHECK (expires_at > created_at)
);

CREATE INDEX idempotency_keys_expires_at_idx ON idempotency_keys (expires_at);

CREATE TABLE fee_rules (
    id                 UUID PRIMARY KEY,
    kind               TEXT NOT NULL,
    tier               SMALLINT NOT NULL,
    flat_minor         BIGINT NOT NULL,
    rate_bps           INTEGER NOT NULL,
    min_minor          BIGINT NOT NULL,
    max_minor          BIGINT NOT NULL,
    waive_below_minor  BIGINT NOT NULL DEFAULT 0,
    effective_from     TIMESTAMPTZ NOT NULL,

    CONSTRAINT fee_rules_kind_known CHECK (
        kind IN (
            'p2p',
            'top_up',
            'cash_out',
            'merchant_payment',
            'money_request',
            'adjustment'
        )
    ),
    CONSTRAINT fee_rules_tier_range CHECK (tier BETWEEN 0 AND 2),
    CONSTRAINT fee_rules_flat_nonneg CHECK (flat_minor >= 0 AND flat_minor <= 1000000000000000),
    CONSTRAINT fee_rules_rate_bps_range CHECK (rate_bps >= 0 AND rate_bps <= 10000),
    CONSTRAINT fee_rules_min_nonneg CHECK (min_minor >= 0 AND min_minor <= 1000000000000000),
    CONSTRAINT fee_rules_max_bounds CHECK (
        max_minor >= min_minor AND max_minor <= 1000000000000000
    ),
    CONSTRAINT fee_rules_waive_nonneg CHECK (
        waive_below_minor >= 0 AND waive_below_minor <= 1000000000000000
    )
);

CREATE UNIQUE INDEX fee_rules_kind_tier_effective_uidx
    ON fee_rules (kind, tier, effective_from);

CREATE INDEX fee_rules_lookup_idx
    ON fee_rules (kind, tier, effective_from DESC);

CREATE TABLE tier_limits (
    tier                SMALLINT PRIMARY KEY,
    max_balance_minor   BIGINT NOT NULL,
    per_txn_minor       BIGINT NOT NULL,
    daily_minor         BIGINT NOT NULL,
    monthly_minor       BIGINT NOT NULL,
    can_withdraw        BOOLEAN NOT NULL,

    CONSTRAINT tier_limits_tier_range CHECK (tier BETWEEN 0 AND 2),
    CONSTRAINT tier_limits_max_balance_nonneg CHECK (
        max_balance_minor >= 0 AND max_balance_minor <= 1000000000000000
    ),
    CONSTRAINT tier_limits_per_txn_positive CHECK (
        per_txn_minor > 0 AND per_txn_minor <= 1000000000000000
    ),
    CONSTRAINT tier_limits_daily_positive CHECK (
        daily_minor > 0 AND daily_minor <= 1000000000000000
    ),
    CONSTRAINT tier_limits_monthly_bounds CHECK (
        monthly_minor >= daily_minor AND monthly_minor <= 1000000000000000
    )
);

CREATE TABLE kyc_submissions (
    id              UUID PRIMARY KEY,
    user_id         UUID NOT NULL REFERENCES users (id),
    target_tier     SMALLINT NOT NULL,
    data            JSONB NOT NULL DEFAULT '{}'::jsonb,
    document_keys   TEXT[] NOT NULL DEFAULT '{}'::text[],
    status          TEXT NOT NULL DEFAULT 'submitted',
    reviewed_by     UUID,
    reviewed_at     TIMESTAMPTZ,
    reason          TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT kyc_submissions_target_tier_range CHECK (target_tier BETWEEN 1 AND 2),
    CONSTRAINT kyc_submissions_status_known CHECK (
        status IN ('submitted', 'approved', 'rejected')
    ),
    CONSTRAINT kyc_submissions_review_consistent CHECK (
        (
            status = 'submitted'
            AND reviewed_by IS NULL
            AND reviewed_at IS NULL
            AND reason IS NULL
        )
        OR (
            status = 'approved'
            AND reviewed_at IS NOT NULL
        )
        OR (
            status = 'rejected'
            AND reviewed_at IS NOT NULL
            AND reason IS NOT NULL
            AND length(btrim(reason)) > 0
        )
    )
);

CREATE INDEX kyc_submissions_user_id_idx
    ON kyc_submissions (user_id, created_at DESC);

CREATE INDEX kyc_submissions_queue_idx
    ON kyc_submissions (created_at ASC)
    WHERE status = 'submitted';

CREATE UNIQUE INDEX kyc_submissions_one_open_uidx
    ON kyc_submissions (user_id)
    WHERE status = 'submitted';

-- Money requests (FR-REQ, migration 00017).
CREATE TABLE money_requests (
    id                   UUID PRIMARY KEY,
    requester_id         UUID NOT NULL REFERENCES users (id),
    payer_id             UUID NOT NULL REFERENCES users (id),
    amount_minor         BIGINT NOT NULL,
    currency             TEXT NOT NULL,
    note                 TEXT,
    status               TEXT NOT NULL DEFAULT 'pending',
    paid_transaction_id  UUID REFERENCES transactions (id),
    expires_at           TIMESTAMPTZ NOT NULL,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT money_requests_not_self CHECK (requester_id <> payer_id),
    CONSTRAINT money_requests_amount_positive CHECK (
        amount_minor > 0 AND amount_minor <= 1000000000000000
    ),
    CONSTRAINT money_requests_currency_format CHECK (currency ~ '^[A-Z]{3}$'),
    CONSTRAINT money_requests_status_known CHECK (
        status IN ('pending', 'paid', 'declined', 'cancelled', 'expired')
    ),
    CONSTRAINT money_requests_paid_txn_unique UNIQUE (paid_transaction_id),
    CONSTRAINT money_requests_paid_has_txn CHECK (
        (status = 'paid' AND paid_transaction_id IS NOT NULL)
        OR (status <> 'paid' AND paid_transaction_id IS NULL)
    ),
    CONSTRAINT money_requests_expires_after_create CHECK (expires_at > created_at)
);

CREATE INDEX money_requests_payer_created_idx
    ON money_requests (payer_id, created_at DESC);

CREATE INDEX money_requests_requester_created_idx
    ON money_requests (requester_id, created_at DESC);

CREATE INDEX money_requests_pending_expires_idx
    ON money_requests (expires_at)
    WHERE status = 'pending';

CREATE TABLE payout_destinations (
    id                      UUID PRIMARY KEY,
    user_id                 UUID NOT NULL REFERENCES users (id),
    provider                TEXT NOT NULL,
    kind                    TEXT NOT NULL,
    label                   TEXT NOT NULL,
    identifier_ciphertext   BYTEA NOT NULL,
    identifier_nonce        BYTEA NOT NULL,
    identifier_masked       TEXT NOT NULL,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at              TIMESTAMPTZ,

    CONSTRAINT payout_destinations_provider_known CHECK (
        provider IN ('telebirr', 'chapa', 'simulator')
    ),
    CONSTRAINT payout_destinations_kind_known CHECK (
        kind IN ('mobile_money', 'bank_account')
    ),
    CONSTRAINT payout_destinations_label_present CHECK (
        length(btrim(label)) BETWEEN 1 AND 80
    ),
    CONSTRAINT payout_destinations_masked_present CHECK (
        length(btrim(identifier_masked)) BETWEEN 1 AND 64
    ),
    CONSTRAINT payout_destinations_nonce_len CHECK (octet_length(identifier_nonce) = 12),
    CONSTRAINT payout_destinations_cipher_present CHECK (octet_length(identifier_ciphertext) > 0)
);

CREATE INDEX payout_destinations_user_created_idx
    ON payout_destinations (user_id, created_at DESC)
    WHERE deleted_at IS NULL;

CREATE TABLE provider_payments (
    id                 UUID PRIMARY KEY,
    transaction_id     UUID NOT NULL REFERENCES transactions (id),
    provider           TEXT NOT NULL,
    direction          TEXT NOT NULL,
    provider_ref       TEXT NOT NULL,
    status             TEXT NOT NULL,
    amount_minor       BIGINT NOT NULL,
    currency           TEXT NOT NULL,
    raw                JSONB NOT NULL DEFAULT '{}'::jsonb,
    destination_id     UUID REFERENCES payout_destinations (id),
    reserve_journal_id UUID REFERENCES journal_entries (id),
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT provider_payments_provider_known CHECK (
        provider IN ('telebirr', 'chapa', 'simulator')
    ),
    CONSTRAINT provider_payments_direction_known CHECK (
        direction IN ('collection', 'payout')
    ),
    CONSTRAINT provider_payments_status_known CHECK (
        status IN ('pending', 'succeeded', 'failed', 'expired')
    ),
    CONSTRAINT provider_payments_amount_positive CHECK (
        amount_minor > 0 AND amount_minor <= 1000000000000000
    ),
    CONSTRAINT provider_payments_currency_format CHECK (currency ~ '^[A-Z]{3}$'),
    CONSTRAINT provider_payments_provider_ref_present CHECK (
        length(btrim(provider_ref)) > 0
    ),
    CONSTRAINT provider_payments_provider_ref_unique UNIQUE (provider, provider_ref),
    CONSTRAINT provider_payments_transaction_unique UNIQUE (transaction_id)
);

CREATE INDEX provider_payments_status_created_idx
    ON provider_payments (status, created_at)
    WHERE status = 'pending';

CREATE INDEX provider_payments_provider_ref_idx
    ON provider_payments (provider_ref);

CREATE INDEX provider_payments_destination_id_idx
    ON provider_payments (destination_id)
    WHERE destination_id IS NOT NULL;

CREATE TABLE webhook_events (
    provider       TEXT NOT NULL,
    event_id       TEXT NOT NULL,
    received_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    payload_hash   TEXT NOT NULL,
    transaction_id UUID REFERENCES transactions (id),

    PRIMARY KEY (provider, event_id),

    CONSTRAINT webhook_events_provider_known CHECK (
        provider IN ('telebirr', 'chapa', 'simulator')
    ),
    CONSTRAINT webhook_events_event_id_present CHECK (length(btrim(event_id)) > 0),
    CONSTRAINT webhook_events_payload_hash_sha256 CHECK (
        payload_hash ~ '^[0-9a-f]{64}$'
    )
);

CREATE INDEX webhook_events_received_at_idx ON webhook_events (received_at DESC);

CREATE TABLE outbox_events (
    id             UUID PRIMARY KEY,
    topic          TEXT NOT NULL,
    payload        JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    dispatched_at  TIMESTAMPTZ,

    CONSTRAINT outbox_events_topic_present CHECK (length(btrim(topic)) BETWEEN 1 AND 128)
);

CREATE INDEX outbox_events_undispatched_created_idx
    ON outbox_events (created_at ASC, id ASC)
    WHERE dispatched_at IS NULL;

CREATE TABLE notifications (
    id               UUID PRIMARY KEY,
    user_id          UUID NOT NULL REFERENCES users (id),
    outbox_event_id  UUID NOT NULL REFERENCES outbox_events (id),
    topic            TEXT NOT NULL,
    title            TEXT NOT NULL,
    body             TEXT NOT NULL,
    data             JSONB NOT NULL DEFAULT '{}'::jsonb,
    read_at          TIMESTAMPTZ,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT notifications_user_event_unique UNIQUE (user_id, outbox_event_id),
    CONSTRAINT notifications_topic_present CHECK (length(btrim(topic)) BETWEEN 1 AND 128),
    CONSTRAINT notifications_title_present CHECK (length(btrim(title)) BETWEEN 1 AND 200),
    CONSTRAINT notifications_body_present CHECK (length(btrim(body)) BETWEEN 1 AND 1000)
);

CREATE INDEX notifications_user_created_idx
    ON notifications (user_id, created_at DESC, id DESC);

CREATE INDEX notifications_user_unread_idx
    ON notifications (user_id, created_at DESC)
    WHERE read_at IS NULL;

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


-- Merchants (FR-MER, migration 00023). The merchant fee rule lives in the
-- migration seed, not in this snapshot.
CREATE TABLE merchants (
    id            UUID PRIMARY KEY,
    user_id       UUID NOT NULL REFERENCES users (id),
    display_name  TEXT NOT NULL,
    category      TEXT NOT NULL,
    code          TEXT NOT NULL,
    qr_secret     BYTEA NOT NULL,
    status        TEXT NOT NULL DEFAULT 'active',
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT merchants_user_unique UNIQUE (user_id),
    CONSTRAINT merchants_code_unique UNIQUE (code),
    CONSTRAINT merchants_code_format CHECK (code ~ '^[0-9A-HJKMNP-TV-Z]{8}$'),
    CONSTRAINT merchants_display_name_length CHECK (
        length(btrim(display_name)) BETWEEN 2 AND 60
    ),
    CONSTRAINT merchants_category_known CHECK (
        category IN ('food_drink', 'grocery', 'retail', 'services', 'transport', 'other')
    ),
    CONSTRAINT merchants_qr_secret_length CHECK (octet_length(qr_secret) = 32),
    CONSTRAINT merchants_status_known CHECK (status IN ('active', 'suspended'))
);


-- Staff accounts, staff sessions, and the staff audit actor (migration 00024).
CREATE TABLE staff_users (
    id                  UUID PRIMARY KEY,
    email               TEXT NOT NULL,
    display_name        TEXT NOT NULL,
    password_hash       TEXT NOT NULL,
    role                TEXT NOT NULL,
    status              TEXT NOT NULL DEFAULT 'active',
    totp_secret         BYTEA,
    totp_nonce          BYTEA,
    totp_enrolled_at    TIMESTAMPTZ,
    totp_pending_secret BYTEA,
    totp_pending_nonce  BYTEA,
    totp_last_step      BIGINT,
    failed_attempts     INTEGER NOT NULL DEFAULT 0,
    locked_until        TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT staff_users_email_unique UNIQUE (email),
    CONSTRAINT staff_users_email_format CHECK (
        email = lower(email) AND email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' AND length(email) <= 254
    ),
    CONSTRAINT staff_users_display_name_length CHECK (
        length(btrim(display_name)) BETWEEN 2 AND 60
    ),
    CONSTRAINT staff_users_role_known CHECK (
        role IN ('support', 'compliance', 'finance', 'admin')
    ),
    CONSTRAINT staff_users_status_known CHECK (status IN ('active', 'disabled')),
    CONSTRAINT staff_users_totp_complete CHECK (
        (totp_enrolled_at IS NULL AND totp_secret IS NULL AND totp_nonce IS NULL)
        OR (totp_enrolled_at IS NOT NULL AND totp_secret IS NOT NULL AND totp_nonce IS NOT NULL)
    ),
    CONSTRAINT staff_users_totp_pending_pair CHECK (
        (totp_pending_secret IS NULL) = (totp_pending_nonce IS NULL)
    ),
    CONSTRAINT staff_users_failed_attempts_nonnegative CHECK (failed_attempts >= 0)
);

CREATE TABLE staff_sessions (
    id          UUID PRIMARY KEY,
    staff_id    UUID NOT NULL REFERENCES staff_users (id),
    user_agent  TEXT,
    ip          TEXT,
    expires_at  TIMESTAMPTZ NOT NULL,
    revoked_at  TIMESTAMPTZ,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX staff_sessions_active_staff_idx
    ON staff_sessions (staff_id)
    WHERE revoked_at IS NULL;

-- Staff actions are audited against the staff row, not a customer row.
ALTER TABLE audit_logs
    ADD COLUMN actor_staff_id UUID REFERENCES staff_users (id);

ALTER TABLE audit_logs
    ADD CONSTRAINT audit_logs_actor_staff_kind CHECK (
        actor_staff_id IS NULL OR (actor_kind = 'staff' AND actor_user_id IS NULL)
    );

CREATE INDEX audit_logs_actor_staff_id_idx
    ON audit_logs (actor_staff_id)
    WHERE actor_staff_id IS NOT NULL;

-- Console review: staff-signed KYC decisions and customer search (migration 00025).
CREATE EXTENSION IF NOT EXISTS pg_trgm;

ALTER TABLE kyc_submissions
    ADD CONSTRAINT kyc_submissions_reviewed_by_staff_fk
        FOREIGN KEY (reviewed_by) REFERENCES staff_users (id);

ALTER TABLE kyc_submissions
    ADD CONSTRAINT kyc_submissions_decision_by_staff CHECK (
        status = 'submitted'
        OR (
            reviewed_by IS NOT NULL
            AND reason IS NOT NULL
            AND length(btrim(reason)) BETWEEN 3 AND 200
        )
    );

CREATE INDEX kyc_submissions_decided_idx
    ON kyc_submissions (reviewed_at DESC, id DESC)
    WHERE status <> 'submitted';

CREATE INDEX users_display_name_trgm_idx
    ON users USING gin (display_name gin_trgm_ops);

CREATE INDEX users_phone_trgm_idx
    ON users USING gin ((phone_e164::text) gin_trgm_ops);

-- Transaction explorer search indexes (migration 00026).
CREATE INDEX transactions_from_wallet_created_idx
    ON transactions (from_wallet_id, created_at DESC, id DESC)
    WHERE from_wallet_id IS NOT NULL;

CREATE INDEX transactions_to_wallet_created_idx
    ON transactions (to_wallet_id, created_at DESC, id DESC)
    WHERE to_wallet_id IS NOT NULL;

CREATE INDEX transactions_reference_trgm_idx
    ON transactions USING gin (reference gin_trgm_ops);

-- Maker-checker adjustments (migration 00027).
-- A draft stores lines. Approval is what posts the journal.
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


-- Risk rules: decisions, flags, and risk holds (migration 00028).
ALTER TABLE wallet_holds DROP CONSTRAINT IF EXISTS wallet_holds_kind_known;
ALTER TABLE wallet_holds
    ADD CONSTRAINT wallet_holds_kind_known CHECK (kind IN ('withdrawal', 'risk'));
ALTER TABLE wallet_holds
    ADD COLUMN IF NOT EXISTS transaction_id UUID REFERENCES transactions (id);
CREATE INDEX IF NOT EXISTS wallet_holds_transaction_id_idx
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
CREATE INDEX risk_decisions_user_created_idx ON risk_decisions (user_id, created_at DESC);
CREATE INDEX risk_decisions_transaction_id_idx ON risk_decisions (transaction_id) WHERE transaction_id IS NOT NULL;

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
    CONSTRAINT risk_flags_status_known CHECK (status IN ('open', 'cleared', 'confirmed')),
    CONSTRAINT risk_flags_resolution_known CHECK (resolution IS NULL OR resolution IN ('cleared', 'confirmed')),
    CONSTRAINT risk_flags_open_or_resolved CHECK (
        (status = 'open' AND resolved_by IS NULL AND resolved_at IS NULL AND resolution IS NULL)
        OR (status IN ('cleared', 'confirmed') AND resolved_by IS NOT NULL AND resolved_at IS NOT NULL AND resolution = status)
    ),
    CONSTRAINT risk_flags_decision_unique UNIQUE (decision_id)
);
CREATE INDEX risk_flags_open_idx ON risk_flags (created_at, id) WHERE status = 'open';
CREATE INDEX risk_flags_user_idx ON risk_flags (user_id, created_at DESC);
