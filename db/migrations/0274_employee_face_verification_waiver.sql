-- 0274 — EMPLOYEE FACE-VERIFICATION WAIVER
--
-- Lets an admin exempt ONE employee from the in-app face check on web punches.
-- The default is FALSE, so every existing employee keeps the face check and this
-- migration changes no behaviour on the day it lands.
--
-- When TRUE, the punch server action skips the face-distance gate but still
-- requires the geofence, and records the punch with verify_method 'gps_only'.
-- Only admins can change this (editEmployee is guarded by requireAdmin).
--
-- Additive and idempotent: safe to re-apply.

ALTER TABLE employees
  ADD COLUMN IF NOT EXISTS face_verification_waived boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN employees.face_verification_waived IS
  'TRUE = this employee punches without the face check (GPS only). Admin-set.';
