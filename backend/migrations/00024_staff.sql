-- +goose Up
-- Staff accounts and staff sessions (FR-ADM, PRD §6.10).
-- Staff never live in users or sessions: a customer row can never become a
-- staff identity, and a customer session can never open the console.
-- TOTP secrets are stored sealed (AES-256-GCM). totp_last_step is the last
-- accepted 30-second step, so a code is good once.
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

-- +goose Down
DROP INDEX IF EXISTS audit_logs_actor_staff_id_idx;
ALTER TABLE audit_logs DROP CONSTRAINT IF EXISTS audit_logs_actor_staff_kind;
ALTER TABLE audit_logs DROP COLUMN IF EXISTS actor_staff_id;
DROP INDEX IF EXISTS staff_sessions_active_staff_idx;
DROP TABLE IF EXISTS staff_sessions;
DROP TABLE IF EXISTS staff_users;
