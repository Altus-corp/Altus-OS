# Leave evidence and HR on-behalf submission

- Date: 2026-10-08
- Branch: `feature/leave-evidence-and-hr-submission`
- Base: `wms-local/main` at `545e1755`
- Status: Implemented and locally verified; prepared for an `Altus-corp/Altus-OS` feature-branch preview. The preview database migration is still required before functional preview testing.
- Review target: `Altus-corp/Altus-OS` `main` through a pull request; do not merge or deploy without explicit approval.
- Ancestry check: the feature commit is based on `545e1755`; the locally fetched `origin/main` is 74 commits ahead of that base and the feature branch is one commit ahead. No unrelated history is included by the feature commit.

## Objective

Allow authenticated employees to submit leave from any device with private attachments. Require a doctor's certificate when a medical-category request exceeds three scheduled working days. Permit only a user who is both HR staff and an administrator to submit an automatically approved leave for another employee, with mandatory email/screenshot proof.

## Current behavior and change

- Self-service leave remains pending and retains the existing balance, approval, attendance and payroll behavior.
- The certificate threshold is calculated from the employee's effective schedule and the merged holiday calendar. Weekly offs, non-working Saturdays and declared holidays are excluded; half-day boundaries count as half.
- Medical applicability is a database flag on the leave category, not a category-name comparison.
- HR-on-behalf writes require both the existing HR-department predicate and `employees.is_admin`; they are auto-approved and store the submitting actor.
- Evidence bytes upload directly to the private Supabase `documents` bucket through a short-lived signed URL. Vercel handles metadata only.
- Owners and authorized reviewers receive short-lived signed read URLs.

## Main files

- `db/migrations/0269_leave_evidence_and_on_behalf.sql`
- `db/schema.ts`
- `app/(app)/attendance/leave/actions.ts`
- `app/(app)/attendance/leave/attachment-actions.ts`
- `lib/attendance/leave-evidence.ts`
- `lib/attendance/leave-categories.ts`
- `lib/queries/leave.ts`
- `components/attendance/leave/apply-leave-dialog.tsx`
- `components/attendance/dashboard/employee-detail.tsx`
- `components/admin/leave-category-list.tsx`

## Database impact

Migration 0269 adds:

- `leave_categories.requires_medical_certificate`
- `leave_requests.submitted_by_id`
- private attachment metadata table `leave_request_attachments`

The migration flags the existing `Sick Leave` category as medical. It does not rewrite historical leave requests.

Do not run this migration against production solely for preview testing. Apply it through the approved migration process to the database used by the preview environment.

## Security and authorization

- No identity or email allowlist was added.
- HR status comes from the existing database-backed department relationship.
- Admin status comes from the existing `is_admin` flag.
- Attachment object paths are minted server-side beneath the uploader's employee ID and revalidated on submission.
- Storage is private; reads use ten-minute signed URLs.
- Login remains required. “Any device” means the leave flow adds no additional device/IP restriction; it does not bypass authentication.

## Verification

- `git diff --check` — passed.
- `NODE_OPTIONS=--max-old-space-size=4096 tsc --noEmit -p tsconfig.json` — passed.
- Targeted ESLint on all changed TypeScript/TSX files — no errors; two pre-existing `react-hooks/set-state-in-effect` warnings remain in `employee-detail.tsx`.
- `vitest run tests/unit/leave-half-days.test.ts tests/unit/leave-cycle.test.ts tests/unit/leave-payroll-chain.test.ts` — 3 files, 69 tests passed.
- Initial Vercel preview deployment `DSRrKuXRr65hUAAM9xkZXctZ61mY` failed before compilation because the project build command expected `build:turbopack`, which was absent from this older branch base.
- Added the same `build:turbopack` package script already present on `Altus-corp/main`; no build implementation or dependency was changed.
- Redesigned the HR-on-behalf panel in `employee-detail.tsx` into a responsive leave card with grouped fields, accessible styled evidence pickers, explicit auto-approval guidance, and a visually separate comp-off card. Submission behavior, permissions, and schema are unchanged.
- After the UI redesign, targeted ESLint completed with zero errors and the same two pre-existing `react-hooks/set-state-in-effect` warnings; `tsc --noEmit -p tsconfig.json` passed.

## Preview checklist

1. Configure/use a non-production preview database.
2. Apply migration 0269 to that preview database.
3. Confirm the private `documents` bucket and preview Supabase credentials are present.
4. Test a normal employee request with an optional attachment.
5. Test Sick Leave across three and four scheduled working days, including a holiday/weekly off.
6. Test that HR-only and admin-only users cannot submit on behalf; an HR+admin user can, but only with proof.
7. Confirm the auto-approved record affects attendance/payroll exactly once and exposes evidence only to the owner/reviewer.

## Push and release notes

- Push the feature branch to the `origin` remote configured for `Altus-corp/Altus-OS`.
- Do not push this work to `localaltuscorp-os/wms-local` when authenticated as `Altus-corp`.
- A branch push is for review and Vercel preview only. Production remains unchanged until the pull request, migration, and release are explicitly approved.

## Rollback

Disable/revert the application commit first. The added nullable actor column, category flag and attachment table can remain without affecting older application code. Do not drop evidence rows or storage objects without an approved retention decision.
