-- Generated from specs/postgres-backend.md §3 and docs/inventory.md. Never edit after release:
-- a change is a new migration (§6; migrations/CHECKSUMS).
-- 0046_build_variant — preserve the selected lineup variant independently of later catalog edits
ALTER TABLE studio.inv_reservation ADD COLUMN build_variant jsonb
  CHECK (build_variant IS NULL OR jsonb_typeof(build_variant) = 'object');
ALTER TABLE studio.inv_batch ADD COLUMN build_variant jsonb
  CHECK (build_variant IS NULL OR (item_kind = 'designs' AND jsonb_typeof(build_variant) = 'object'));
