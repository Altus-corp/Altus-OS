-- 0213 — Hand-holding · Ambassadors: the Report column.
--
-- The Add form's "Report" field names the reporting member a record is filed
-- against (HH_REPORTING_MEMBERS in db/enums). It had nowhere to go: the form
-- collected it and upsertAmbassador dropped it, so a required field silently
-- lost its answer on save.
--
-- Text, not an FK: the reporting structure lives in code (HH_REPORTING), not in
-- a table, so there is no row to point at. The name IS the value, exactly as
-- Day and Call Type are.
--
-- Nullable: every ambassador that already exists was created without one, and
-- "-" is honest where a guess would not be. Schema-only; no data is written or
-- removed.

ALTER TABLE pa_ambassadors ADD COLUMN IF NOT EXISTS report text;
