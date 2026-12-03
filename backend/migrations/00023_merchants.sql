-- +goose Up
-- Merchant profiles and QR payments (FR-MER, PRD §6.8).
-- One profile per user. code is what a customer types when the camera is not
-- an option. qr_secret signs QR payloads (HMAC-SHA256) and never leaves the API.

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
    -- Crockford base32 without I, L, O, U, same alphabet as receipt references.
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

-- FR-FEE-3: merchant payments cost the shop 1%, nothing for the payer.
-- The rule is read with the merchant's tier, not the payer's.
INSERT INTO fee_rules (
    id, kind, tier, flat_minor, rate_bps, min_minor, max_minor, waive_below_minor, effective_from
) VALUES
    ('f0000000-0000-4000-8000-000000000004', 'merchant_payment', 0, 0, 100, 0, 1000000000000000, 0, TIMESTAMPTZ '2020-01-01 00:00:00+00'),
    ('f0000000-0000-4000-8000-000000000005', 'merchant_payment', 1, 0, 100, 0, 1000000000000000, 0, TIMESTAMPTZ '2020-01-01 00:00:00+00'),
    ('f0000000-0000-4000-8000-000000000006', 'merchant_payment', 2, 0, 100, 0, 1000000000000000, 0, TIMESTAMPTZ '2020-01-01 00:00:00+00');

-- +goose Down
DELETE FROM fee_rules WHERE id IN (
    'f0000000-0000-4000-8000-000000000004',
    'f0000000-0000-4000-8000-000000000005',
    'f0000000-0000-4000-8000-000000000006'
);
DROP TABLE IF EXISTS merchants;
