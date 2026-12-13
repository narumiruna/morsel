CREATE TABLE storage_locations (
    account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
    id uuid NOT NULL,
    provider text NOT NULL CHECK (provider IN ('s3','r2')),
    bucket text NOT NULL,
    region text NOT NULL,
    endpoint text NOT NULL,
    credentials bytea NOT NULL CHECK (octet_length(credentials) > 28),
    active boolean NOT NULL DEFAULT false,
    PRIMARY KEY (account_id, id),
    UNIQUE (account_id, provider, bucket, region, endpoint)
);

-- No active location means PostgreSQL.
CREATE UNIQUE INDEX storage_one_active ON storage_locations(account_id) WHERE active;

ALTER TABLE shares
    ALTER COLUMN content DROP NOT NULL,
    ADD COLUMN storage_id uuid,
    ADD COLUMN object_id uuid,
    ADD COLUMN object_size bigint,
    ADD COLUMN object_sha256 bytea,
    ADD FOREIGN KEY (account_id, storage_id) REFERENCES storage_locations(account_id, id) ON DELETE RESTRICT,
    ADD CONSTRAINT share_body CHECK (
        (content IS NOT NULL AND storage_id IS NULL AND object_id IS NULL AND object_size IS NULL AND object_sha256 IS NULL)
        OR (content IS NULL AND storage_id IS NOT NULL AND object_id IS NOT NULL AND admin_label IS NOT NULL
            AND object_size IS NOT NULL AND object_size >= 0 AND object_sha256 IS NOT NULL AND octet_length(object_sha256) = 32)
    );
