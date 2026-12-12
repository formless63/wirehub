-- Generated from specs/postgres-backend.md §3 and docs/inventory.md. Never edit after release:
-- a change is a new migration (§6; migrations/CHECKSUMS).
-- 0045_unit_index — support test results for units beyond position 99999
-- Match UNIT_ID for the one-based place within a design batch. The API also checks
-- safe-integer precision and that the requested place exists in that particular batch.
ALTER TABLE studio.inv_unit_test
  DROP CONSTRAINT inv_unit_test_unit_id_check,
  ADD CONSTRAINT inv_unit_test_unit_id_check
    CHECK (unit_id ~ '^bat-[0-9a-f]{10}\.[1-9][0-9]{0,15}$');
