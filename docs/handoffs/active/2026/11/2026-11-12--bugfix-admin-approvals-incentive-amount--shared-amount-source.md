# Admin Approvals incentive amount — shared amount source

- Date: 2026-11-12
- Work item / branch: `bugfix/admin-approvals-incentive-amount` (from `origin/main` at `7461e3f4`)
- Status: Released to production 2026-11-12 (PR #47, `319ab13a`).

## Objective

Admin → Approvals → Incentive showed `Rs. 0.00` for every pending incentive
request, while Incentive → Requests showed the scheme amount (for example
Sales Pitch ₹250, Conversion 1st Attempt ₹1,000). Both screens must show the
same amount. Owner decision: keep both approval screens (no consolidation).

## Root cause

Incentive requests have no amount column. The Incentive → Requests list
derives the amount with `defaultIncentiveAmount()` (`lib/incentive-amount.ts`).
Admin → Approvals (`listCompensationApprovals` in `lib/compensation/workflow.ts`)
read the amount only from `compensation_approvals.payable_amount`, which does
not exist until a Super Admin approves on that screen — so it fell back to 0.
Reimbursement and salary rows already fall back to their source amount;
incentive rows did not.

Side effect: a request approved on the Incentive page (no compensation row)
appeared approved at ₹0 on both Admin Approvals and Accounts → Approved
payments, and Accounts could record a ₹0 payment and receipt.

## Changes

- `lib/incentive-amount.ts`: new `incentiveApprovalAmount(recorded, type, details)` —
  recorded amount when > 0, else the scheme default.
- `lib/compensation/workflow.ts`:
  - incentive rows select `details` and use `incentiveApprovalAmount`;
  - `markCompensationPaid` refuses non-attendance items whose amount is ≤ 0.
- `tests/unit/incentive-request-form.test.ts`: unit tests for the new helper.

No UI change: the admin approve dialog already pre-fills from `row.amount`, so it
now suggests the scheme amount and the admin can still override it.

## Database / migrations

None. Read-path change only; no schema or data writes added.

## Security / access

None. No permission or route-guard changes.

## Testing

- `npx vitest run tests/unit/incentive-request-form.test.ts tests/unit/incentive-approval-workflow.test.ts tests/unit/approval-permissions.test.ts` — 3 files, 133 tests passed.
- `pnpm typecheck` (NODE_OPTIONS=--max-old-space-size=8192; default heap OOMs locally) — passed.
- `npx eslint` on the three changed source/test files — passed.

## Known issues / remaining work

1. Per-batch schemes (Leads / Referrals, Breakthrough Idea, Employment
   Referral) approved on the Incentive page still have no amount, and the admin
   screen cannot add one afterwards (re-deciding an approved request is
   rejected by the incentive workflow). They now cannot be paid at ₹0; an owner
   needs to decide how their amount is recorded.
2. The Period column uses the request's creation month, not the incentive date
   (e.g. a 10-Sep incentive filed in November shows November). Not changed.
3. Split incentives show the full request amount against the requester, same
   as the Incentive → Requests list.

## Deployment and rollback

Code-only. Rollback = revert the commit. Requires preview verification on
Admin → Approvals → Incentive before release.

## Production release (2026-11-12)

- PR #47 squash-merged to `main` → `319ab13a` (parent `7461e3f4`; no force-push). CI `test` passed.
- Preview (manual, non-production): `https://altus-bh7e26836-altus-corp1.vercel.app`.
- Previous production was `f9b02f89` (ancestor of `main`); `f9b02f89..319ab13a` = one release doc + this fix only.
- Deployed with `vercel deploy --prod` from a tree identical to `319ab13a` → `https://altus-bpg1bfqj9-altus-corp1.vercel.app` (dpl_9FzTUGLzbaXU9dzSsEbeTF4WANAK), Ready, aliased to `os.altuscorp.in` (HTTP 200).
- Migrations: none.
- **Rollback**: `vercel promote altus-4v94oao92-altus-corp1.vercel.app` (previous production, `f9b02f89`), then revert `319ab13a` on `main`.
