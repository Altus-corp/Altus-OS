# Attendance delete audit compatibility

- Date: 2026-10-22
- Branch: `bugfix/attendance-delete-audit-fk`
- Objective: Restore authorized attendance deletion without weakening the immutable audit trail.
- Status: Implemented, validated, pushed, and built on Vercel Preview; database migration not applied.

## Root cause

`attendance_audit_log` has a database trigger that rejects every update and delete. Its `attendance_log_id` foreign key used `ON DELETE SET NULL`, so deleting a referenced punch caused PostgreSQL to update the immutable audit row. The trigger rejected that referential update and rolled back the attendance deletion/session replacement.

## Change

- `db/migrations/0271_attendance_audit_delete_compatibility.sql` drops both known names of the incompatible foreign-key constraint.
- `db/schema.ts` keeps `attendance_log_id` as a nullable historical UUID without a foreign key.
- `app/(app)/attendance/dashboard/actions.ts` documents the corrected retention behavior.
- `tests/unit/attendance-audit-delete-compatibility.test.ts` guards the migration and schema contract.

## Database and rollback

The migration changes one constraint only. It does not update or delete attendance or audit data. Existing audit rows retain their punch UUID. Rollback would require restoring the foreign key only after proving there are no retained UUIDs whose live punch was deleted; restoring `ON DELETE SET NULL` would also restore the original bug.

## Security and access

No authorization rules change. Attendance deletion still passes the existing server-side capability, device, month-lock, and target-employee checks. Audit rows remain append-only and retain more historical identity than the former set-null design intended.

## Testing

- `$env:NODE_OPTIONS='--max-old-space-size=4096'; pnpm.cmd typecheck` — passed.
- `pnpm.cmd exec vitest run tests/unit/attendance-audit-delete-compatibility.test.ts tests/unit/destructive-sql.test.ts tests/unit/attendance-validators.test.ts tests/unit/attendance-authorization.test.ts tests/unit/attendance-punch-pairs.test.ts tests/unit/forgotten-logout.test.ts` — passed; 6 files and 81 tests after the database-level regression case was added.
- Targeted ESLint for changed TypeScript files — passed with no output.
- `pnpm.cmd build` — application compilation passed; local page-data collection then stopped because the local environment lacks `DATABASE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, and `NEXT_PUBLIC_SUPABASE_ANON_KEY`. Preview must provide the deployment environment and complete this check.
- `pnpm.cmd check:leaks` — passed; zero `@electric-sql/pglite` and `drizzle-orm/pglite` route/NFT traces.

## Remaining work

- Apply migration 0271 through the approved database release process before functional deletion/session-save verification. Deploying application code alone cannot remove the existing production constraint.

## Preview

- Commit: `ac0d80bf`.
- Deployment: `Eh3nEofMJNBCKFySRWoqjumM8vAQ`.
- URL: `https://altus-kdf58t9lb-altus-corp1.vercel.app`.
- Remote Next.js build completed successfully in the existing `altus-os` project.
