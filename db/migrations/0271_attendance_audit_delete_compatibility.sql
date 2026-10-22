-- 0271 — Let authorized attendance corrections delete audited punch rows.
--
-- attendance_audit_log is append-only. Its original ON DELETE SET NULL foreign
-- key was incompatible with that guarantee: deleting an attendance_logs row
-- made PostgreSQL UPDATE the referencing audit row, and the immutable BEFORE
-- UPDATE trigger correctly rejected the operation.
--
-- Keep attendance_log_id as an immutable historical UUID instead. Audit reads
-- use employee/date/kind and never join through this column. No audit record or
-- attendance record is changed by this migration.

ALTER TABLE attendance_audit_log
  DROP CONSTRAINT IF EXISTS attendance_audit_log_attendance_log_id_attendance_logs_id_fk;

-- Databases created from the original SQL migration use PostgreSQL's default
-- constraint name rather than Drizzle's generated name.
ALTER TABLE attendance_audit_log
  DROP CONSTRAINT IF EXISTS attendance_audit_log_attendance_log_id_fkey;
