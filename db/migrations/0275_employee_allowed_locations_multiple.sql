-- 0275 — EMPLOYEE ALLOWED LOCATIONS: MANY PER EMPLOYEE
--
-- 0272 allowed one extra punch location per employee (UNIQUE on employee_id).
-- Admins now need several places per person (e.g. home plus two client sites),
-- with no fixed count. This drops that unique constraint. The existing non-unique
-- index on employee_id stays, so lookups remain fast.
--
-- Existing rows are kept unchanged. Nothing is backfilled.
-- Idempotent: safe to re-apply.

ALTER TABLE employee_allowed_locations
  DROP CONSTRAINT IF EXISTS employee_allowed_locations_employee_id_uniq;
