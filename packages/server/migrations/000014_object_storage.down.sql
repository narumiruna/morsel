LOCK TABLE storage_locations IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM storage_locations) THEN
        RAISE EXCEPTION 'cannot drop retained storage locations';
    END IF;
END $$;

ALTER TABLE shares
    DROP CONSTRAINT share_body,
    DROP COLUMN storage_id,
    DROP COLUMN object_id,
    DROP COLUMN object_size,
    DROP COLUMN object_sha256,
    ALTER COLUMN content SET NOT NULL;
DROP TABLE storage_locations;
