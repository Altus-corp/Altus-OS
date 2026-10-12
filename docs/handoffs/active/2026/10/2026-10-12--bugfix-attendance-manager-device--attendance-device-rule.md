# Attendance manager device rule

- Date: 2026-10-12
- Branch: `bugfix/attendance-manager-device`
- Objective: Allow the database-backed Attendance Manager role to edit another employee's attendance from any approved device, while retaining the general device authorization gate.
- Status: Implemented and tested locally; preview and production release pending.

## Current behavior

The attendance authorization path authenticates the actor, validates the current device, checks the database-backed `attendance_manage` role, and enforces month locks and self-correction windows. A separate manager-only rule rejected phones and required a laptop for edits to another employee.

## Change

Removed only the manager-only laptop restriction. Unknown, pending, revoked, or otherwise unauthorized devices are still rejected by the existing device gate. The database role requirement, month locks, audit trail, and self-correction rules are unchanged.

## Files changed

- `lib/security/attendance-authorization.ts`: remove the laptop-kind check for privileged edits.
- `tests/unit/attendance-authorization.test.ts`: verify approved phones can perform role-authorized edits, including locked records.

## Database and access

No schema, migration, or data change. The approved employees must still hold the existing `attendance_manage` grant in the database; no identities are hardcoded.

## Tests

- Focused Vitest: passed, 2 files / 31 tests.
- Focused ESLint: passed.
- `git diff --check`: passed.

## Deployment and rollback

Preview the bugfix branch before promotion. Rollback is a revert of the bugfix commit; database role grants are unaffected.
