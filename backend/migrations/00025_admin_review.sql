-- +goose Up
-- Console review (FR-ADM): staff find customers, decide KYC, freeze wallets.
-- A KYC decision names the staff member who made it and always carries a
-- reason, approve and reject alike. Nothing approves KYC before this
-- migration, so existing rows already satisfy the check.
-- Trigram indexes let support find someone by part of a name or phone
-- number without a sequential scan of users.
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

-- +goose Down
DROP INDEX IF EXISTS users_phone_trgm_idx;
DROP INDEX IF EXISTS users_display_name_trgm_idx;
DROP INDEX IF EXISTS kyc_submissions_decided_idx;
ALTER TABLE kyc_submissions DROP CONSTRAINT IF EXISTS kyc_submissions_decision_by_staff;
ALTER TABLE kyc_submissions DROP CONSTRAINT IF EXISTS kyc_submissions_reviewed_by_staff_fk;
-- pg_trgm stays installed: the migrator runs extension statements before
-- the rest of the file, so dropping it here would fail on the indexes above.
