# Billing form, Excel template and bulk upload — same fields

- **Date:** 2026-11-05
- **Branch:** `feature/billing-form-excel-fields` (from `origin/main` @ `6296fbf2`)
- **Status:** Released to `origin/main` (Altus-corp/Altus-OS) by fast-forward on 2026-11-06 at the owner's explicit request. Migration 0273 applied to the shared live database by the owner before release.

## Objective

Make the New Billing form (`/billing/documents/new`), the downloadable Excel template and the bulk upload carry the same fields, with every dropdown fed by a master.

## Decisions taken with the billing owner

| Topic | Decision |
|---|---|
| Contact No | Separate field from WhatsApp; stored in the document's customer snapshot (`phone`). |
| Customer PAN | Pre-filled from the customer, editable per document; stored in the snapshot (`pan`); printed under GSTIN in Bill To when present. |
| Code | New **Billing code** on each product (WKS, OS, RENT, COM, RET, BLL; blank = MISC). The existing product `code` (BSS, PSO…) is untouched because salary slips and Incentive print it and it is unique per product. |
| Narration | Same as Notes/Remarks — no new field. |
| Invoice Number | Stays automatic. The Excel column only groups rows into one document. |
| TDS | TDS % of 0/1/2/5/10 on the **taxable value** (before GST). Invoice shows Total, Less TDS, Net Receivable. |
| Tax | Excel "Tax" column maps to the form's switches: GST applicable / Reverse charge / Exempt / No GST. IGST vs CGST+SGST is still derived from place of supply. |
| Products & services | Owner asked (2026-11-05, later) for the catalogue to be added: 0273 inserts any missing item and sets `item_type` + `billing_code` on existing ones by name. Products (WKS): 2 Days / 1 Day / Half Day Workshop, PSO, PS, BSSO, BSS, Inhouse PS, Key Note, Altus Conclave, Deposit. Services: OS (OS), Rent (RENT), Commission (COM), Retainer (RET), Billing (BLL), Training Fee and Printing & Stationery (MISC). |
| Service tab | Reads Admin › Products items of Type = Service only (no free-text descriptions). Product tab reads Type = Product. |
| Excel GST | No GST Rate % column. CGST / SGST / IGST Rate % are typed by hand; upload rejects a split that does not match the place of supply (`checkGstSplit`). Address, Code and Amounts stay automatic. |

## Files changed

- `db/migrations/0273_billing_codes_and_tds.sql` — adds `outstanding_products.billing_code`, `billing_document_lines.billing_code`, `billing_documents.tds_rate`, `billing_documents.tds_amount`; backfills billing codes for existing products by name (only where NULL).
- `db/schema.ts` — matching columns.
- `lib/billing/billing-codes.ts` (new) — code list and MISC fallback.
- `lib/billing/tax.ts` — `TDS_RATES`, `computeTds`.
- `lib/validators/billing.ts` — `customerPhone`, `customerPan`, `tdsRate`.
- `lib/billing/documents.ts` — snapshot phone/PAN from the form; billing code taken from the product master server-side (client value never trusted); TDS stored; conversion copies TDS and line billing code.
- `lib/billing/form-state.ts`, `app/(app)/billing/documents/new/page.tsx`, `.../[id]/edit/page.tsx` — new state fields.
- `components/billing/document-form.tsx` — Contact No, Customer PAN, read-only Billing code on product lines, TDS % dropdown, Less TDS / Net receivable in totals.
- `lib/billing/view-model.ts`, `invoice-pdf.ts`, `invoice-email-html.ts`, `components/billing/invoice-view.tsx` — PAN row and TDS rows.
- `app/(admin)/admin/products/actions.ts`, `components/admin/product-master-list.tsx`, `lib/queries/products.ts` — Billing Code column and picker.
- `lib/queries/billing-documents.ts`, `lib/billing/master/types.ts` — billing code on billable products.
- `lib/billing/bulk-import-types.ts`, `lib/billing/template-builder.ts` — 28-column template mirroring the form; master-fed dropdowns; Address/Code/Amount columns are locked formulas; sheet protected without a password.
- Template follow-ups: CGST / SGST / IGST Rate % columns (typed); GST Rate % column removed; `outstanding_products.item_type` (product | service) added to 0273 with an Admin › Products Type picker; the form's Service tab now lists Type = Service items.
- `lib/billing/bulk-import.ts` — exact header matching; unknown entity, customer or product is now a row error (previously: entity silently defaulted to Altus Corp and unknown customers were auto-created, bypassing KYC); reads Contact No, PAN, TDS %, Tax, Invoice Number grouping.
- `tests/unit/billing-codes-and-tds.test.ts` (new).

## Behaviour changes to note

- Bulk upload no longer creates customers. A customer must exist in the Customer Master (same rule as the form).
- Bulk upload rejects an unknown Issuing Entity instead of issuing as Altus Corp.
- Sheets made from the old 18-column template still parse (aliases kept), but free-text item names now fail unless they match a product.

## Database / migration

- 0273 verified on an in-memory Postgres (PGlite, test-only), applied twice: idempotent.
- Apply `0273` with the normal process (`pnpm db:migrate:dry`, then `pnpm db:migrate`) on preview first. Additive and forward-only.
- Rollback: drop the four new columns; nothing else depends on them.

## Testing done

- Preview (manual, non-production): `https://altus-98ukwi7cs-altus-corp1.vercel.app` (first push); redeployed after the GST-split follow-up. Migration 0273 NOT applied, so billing new/edit, template download and Admin › Products error on preview until it is.
- `tsc --noEmit` (with `NODE_OPTIONS=--max-old-space-size=8192`) — passes.
- `eslint` on all changed files — clean.
- `vitest` billing suites (12 files, 246 tests) — pass; new suite 10 tests — pass.
- Template generated with synthetic masters and checked in desktop Excel: dropdowns, auto Address/Code/Amounts, MISC fallback, locked vs editable cells.
- **Not run:** `pnpm build`, `pnpm check:leaks` (no dependency/config/db-bootstrap change), integration tests, a live save against a database.

## Billing Profiles follow-up (2026-11-05)

- Card title shows the profile's **Legal Name**; for the five built-in entities the legal name also replaces the registry display name in `billingEntitiesFrom` (Issuing company dropdown, upload template, upload matching). Payroll/HR names (`lib/hr/entities.ts`) are unchanged.
- Complete GSTIN now fills **PAN and State** on Billing Profiles; PAN on the billing form's customer block.
- **Logo upload**: `uploadBillingProfileLogo` (Admin › Billing Profiles, same permission as saving a profile; button enabled only in Edit mode; client checks PNG/JPG, ≤ 500 KB, ≤ 1000 × 1000 px) puts a PNG/JPG ≤ 500 KB in the private `documents` bucket under `billing-profiles/<entity>/logo/` and sets `logo_url` to `storage:<path>`; saved with the profile on Save. Never served publicly: `lib/billing/logo-inline.ts` reads it server-side and inlines it as a data: URL for the profile card, document page, email page, PDF and sheet renderer. `lib/billing/logo-ref.ts` only accepts paths inside that folder.
- No database change for these.

## Remaining work / next steps

1. Apply 0273 to a preview database and test: save a draft with PAN/Contact/TDS, generate it, check the PDF and email.
2. Admin: add missing products (Training Fee, Printing & Stationery, workshops, Key Note, Inhouse PS, Deposit) on Admin › Products with their billing codes.
3. Upload a filled template on preview and confirm grouping by Invoice Number.
4. The Dropdown Masters "Entities" list (outstanding entities) is not the issuing-company list; the template uses Billing Profiles. IJV, Smita Raut, Sunil Raut etc. need billing profiles before they can issue invoices.

## Release record (2026-11-06)

- Approval: owner asked to push to `main` after reviewing the preview.
- Base: `origin/main` was `6296fbf2`, an ancestor of the branch — fast-forward, no merge, no force-push.
- Released head: the commit that adds this section (see `git log origin/main -1`).
- Migration: `0273_billing_codes_and_tds.sql`, applied to the shared preview/production database by the owner. The file was afterwards reworded (inline catalogue instead of a temp table + `DROP TABLE`, which tripped the destructive-SQL guard); the result is identical and the runner ledgers by filename, so it is not re-run.
- Tests: full unit suite 5417 passed; 2 failures in `tests/unit/display-scale-no-zoom.test.tsx` also fail on unchanged `main` (`6296fbf2`) — pre-existing, unrelated. Type check and lint clean. Preview `https://altus-ht5su4aig-altus-corp1.vercel.app` built and Ready.
- Deployment: pushing `main` is not known to trigger a production build (no automatic GitHub → Vercel deployment since 2026-10-12). No production deploy was run.
- Rollback: revert the released commits on `main`. The 0273 columns are additive and ignored by older code; drop them only if required.

## Follow-up after release (2026-11-06): zero-total invoices in bulk upload

- Reported on production (old importer): an exported register row "(cancelled)" at Rs. 0 passed preview, then generate failed with "The document total must be greater than zero". The old commit stops at the first failure but reports 0 created, so earlier invoices in that file may already exist on production — check Billing › Documents before re-uploading.
- Fix (branch only, not yet on `main`): preview rejects an invoice whose total is Rs. 0 and holds back every row of an invoice when any of its rows has an error; totals/counts in the preview come from valid rows only. Commit continues past a failed invoice, returns `failed` (rows + reason) and the created numbers; the dialog closes after a partial run so the same file is not uploaded twice.
- Tests: `tests/unit/billing-bulk-import-zero-total.test.ts` (3); billing suites 265 passed.

## Production release (2026-11-12)

- Approval: owner asked to "push this to live" after reviewing preview `https://altus-crd8kljvb-altus-corp1.vercel.app`.
- `origin/main` had moved to `3a68990a` (attendance #46, no overlapping files). Merged into the branch (`f9b02f89`, no conflicts), re-checked (tsc clean; billing + attendance suites 524 passed), then fast-forwarded `main` `3a68990a..f9b02f89`. No force-push.
- Deployed `f9b02f89` with `vercel deploy --prod` → `https://altus-4v94oao92-altus-corp1.vercel.app`, now serving `os.altuscorp.in` (Ready). Live site returned HTTP 200; the only log errors were logged-out "invalid session → /login" redirects from the health check.
- Migration: 0273 already applied by the owner (2026-11-05). No other database change.
- **Rollback**: promote the previous production deployment `https://altus-4lsze0yai-altus-corp1.vercel.app` (dpl_7Utitok6qCzf6dKHGSkNnintTTu4, 2026-11-07) with `vercel promote altus-4lsze0yai-altus-corp1.vercel.app`, then revert the billing commits on `main` if needed. 0273 columns stay (additive, ignored by older code).
- Open item: invoices possibly created on production by the failed old-importer upload of 2026-11-06 — check Billing › Documents for duplicates.

## Paste guard in the upload template (2026-11-12)

- Excel cannot refuse a paste (a paste replaces the cell's data validation). Owner chose highlight + reject over a macro file.
- `template-builder.ts`: one rule list (`PASTE_RULES`) drives conditional formatting (cell turns red when its value is not in its dropdown list or outside its number/date range; PAN not 10 characters) and a new locked AUTO column **Row Check** (`✓ OK` or `✗` + the bad fields). The upload ignores Row Check and still rejects those rows itself.
- Verified in desktop Excel with values written directly (equivalent to a paste). Billing suites 265 passed. Not yet on `main`/production.
