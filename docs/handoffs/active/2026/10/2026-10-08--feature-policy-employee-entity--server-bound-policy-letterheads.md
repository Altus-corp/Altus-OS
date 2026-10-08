# Server-bound policy letterheads

- Date: 2026-10-08
- Work item: `feature/policy-employee-entity`
- Status: ready for preview review; no production deployment.

## Objective

Brand each HR policy with the current employee's assigned legal entity, rather
than a policy-wide default or a browser-controlled selection.

## Current behavior changed

- The policy reader resolves the entity from `employees.paying_entity_id` and
  the legal-entity master before rendering its letterhead.
- Normal employees see their assigned entity as read-only.
- HR staff retain a clearly marked, visual-only letterhead preview selector.
- The acknowledgement route ignores browser entity input and resolves the
  current employee's entity server-side before filing the signable document.
- Single and combined policy downloads use the same employee-resolved entity.

## Files changed

- `lib/hr/policies/employee-entity.ts`
- `app/(app)/hr/policies/[key]/page.tsx`
- `components/hr/policies/policy-view.tsx`
- `lib/hr/policies/acknowledge-core.ts`
- `app/api/hr/policies/download/route.ts`
- `app/api/hr/policies/download-all/route.ts`
- `lib/hr/policies/types.ts`

## Database and authorization

No schema migration or database write is part of this branch. The feature reads
the existing employee-to-`paying_entities` relationship. Normal employees
cannot switch their entity. HR preview does not influence signing because the
server independently resolves the signer record.

## Testing

- `git diff --check`: passed.
- TypeScript and test commands were not run: this new isolated worktree has no
  installed dependencies, and dependency installation timed out while fetching
  the existing lockfile packages. Run `pnpm.cmd typecheck` after dependencies
  are available; inspect preview behavior as both a normal employee and HR
  staff before merging.

## Preview, deployment, rollback

Push only `feature/policy-employee-entity` for preview. Do not merge to main or
deploy production until the normal-employee, HR-preview, signing, and PDF paths
are checked. Rollback is reverting this branch's changes; no data rollback is
needed.
