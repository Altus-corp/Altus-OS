# HR letter send tracking — Sent / Downloaded / Not sent per employee

- Date: 2026-11-14
- Work item / branch: `feature/hr-letter-send-tracking` (from `origin/main` at `6c7c46ed`)
- Status: Released to production 2026-11-14 (PR #50, `e6231b52`).

## Objective

HR Record → Letters must show, for each employee, every usable letter (the 23
"ready" letters in `lib/hr/letters/catalog.ts`) as **Sent**, **Downloaded** or
**Not sent**, with how many times it was sent / downloaded, and when and by whom.

## What was wrong

- "Send Email" (`app/api/hr/send-letter-email/route.ts`) archived the letter as
  `document_instances.status = 'sent'` BEFORE emailing, so a failed email still
  showed as sent. `emailed_at` existed but was never written anywhere.
- "Export & Email PDF" (`app/api/hr/letters/email-pdf/route.ts`, no UI caller
  today) emailed a letter with no record at all.
- Downloading a PDF recorded nothing.
- HR Record's Letters card showed only UPLOADED letters (`employee_documents`);
  composed/emailed letters never appeared. (`LettersTable` / `getPersonLetters`
  exist but are not rendered anywhere — left untouched.)

## Design

- **Sent:** the existing `document_instances` row is stamped `emailed_at` only
  after the email succeeds. On failure it returns to `draft`.
- **Events:** every send, failed send and download is an append-only
  `activity_logs` row (existing table, no purge, UPDATE/DELETE blocked by
  trigger) with `resource_type='hr_letter'`, `resource_id=<recipient employee
  id>`, `resource_name=<letter key>`, `employee_id=<HR actor>`, `action` =
  `hr_letter_email_sent | hr_letter_email_failed | hr_letter_download`, using the
  existing event types `EXPORT` / `DOWNLOAD`. Indexed lookup via
  `activity_logs_resource_idx`.
- **Why not `document_instances` for downloads:** the employee Portal, HR docket,
  records export and backups list every instance for an employee; a download row
  would read as a letter the employee received.
- **Counting:** sent = sent events + legacy instances (status sent/acknowledged/
  signed with `emailed_at` NULL, i.e. sent before this change). New sends stamp
  `emailed_at`, so they are counted once (from the event).
- Candidate (pre-employee) recipients are not tracked; employees only.

## Files

- `lib/hr/letters/send-tracking.ts` (new) — record events, stamp/unsend instance, load tracker.
- `lib/hr/letters/send-tracking-types.ts` (new) — client-safe row type + status rule.
- `app/(app)/hr/record/letter-tracker.ts` (new) — HR-gated server action.
- `app/api/hr/send-letter-email/route.ts` — sent only on success; failure → draft.
- `app/api/hr/letters/email-pdf/route.ts` — records sent / failed.
- `lib/hr/letters/issue-core.ts`, `lib/hr/letters/issue-rich.ts` — same rule for Issue.
- `app/api/hr/letters/pdf/route.ts` — records a download (after response) when `employeeId` is sent.
- `components/hr/letters/letter-editor.tsx` — download request includes the attached employee.
- `components/hr/record/hr-record-screen.tsx` — Letter tracker in the Letters card.
- `tests/unit/hr-letter-send-tracking.test.ts` (new).

## Database / migrations

None. No schema change; `document_instances.status` has no CHECK constraint and
only existing values (`draft`, `sent`) are written.

## Security / access

No permission changes. Tracker read is `requireHrStaff()`; writes happen inside
routes that already enforce their existing guards.

## Testing

- `npx vitest run tests/unit/hr-letter-send-tracking.test.ts` — 7/7 passed.
- Related suites (`letter-*`, `hr-records-*`, `hub-letter-shortcuts`,
  `module-shortcut-letters`, new test) — 13 files, 133 tests passed.
- `tsc --noEmit` (NODE_OPTIONS=--max-old-space-size=8192) — passed.
- eslint on changed files — 0 errors; 7 warnings, all pre-existing lines.

## Known issues / remaining work

1. Legacy sends whose email actually failed (before this change) cannot be told
   apart and count as Sent.
2. A download is recorded only when an employee is attached in the editor.
3. Candidate letters (no employee yet) are not tracked.
4. All 23 letters show for every employee; stage-based filtering (e.g. exit
   letters only for leavers) was not requested.

## Deployment and rollback

Code-only. Rollback = revert the commit; events already written stay in
`activity_logs` and are harmless.

## Production release (2026-11-14)

- PR #50 squash-merged to `main` → `e6231b52` (parent `6c7c46ed`; no force-push). CI `test` passed (6m5s).
- Preview (manual, non-production): `https://altus-dkihvyy0w-altus-corp1.vercel.app`.
- Previous production: `https://altus-5ho6fovsc-altus-corp1.vercel.app`, created 2026-11-12 14:36 IST, one minute after #48 merged as `6c7c46ed`; `6c7c46ed..e6231b52` = this PR only.
- Deployed with `vercel deploy --prod` from a tree identical to `e6231b52` → `https://altus-5b9ty02wb-altus-corp1.vercel.app` (dpl_y2WVQXrGJQxJ72PxVemQqyatT8Cp), Ready, aliased to `os.altuscorp.in` (HTTP 200).
- Migrations: none.
- **Rollback**: `vercel promote altus-5ho6fovsc-altus-corp1.vercel.app`, then revert `e6231b52` on `main`. Events already written to `activity_logs` are harmless.
