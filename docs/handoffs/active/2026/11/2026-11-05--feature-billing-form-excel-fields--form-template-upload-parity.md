# Billing form, Excel template and bulk upload — same fields

- **Date:** 2026-11-05
- **Branch:** `feature/billing-form-excel-fields` (from `origin/main` @ `6296fbf2`)
- **Status:** Implemented and checked locally. Not committed, not pushed, migration not applied anywhere.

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
| Missing products | Admin adds them on Admin › Products and picks their billing code there; nothing inserted by migration. |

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
- Template follow-up: CGST Rate %, SGST Rate % and IGST Rate % columns restored (as in the owner's sheet). They are locked formulas derived like `resolveGstMode`: half/half when the place of supply is the issuing company's GST state, IGST otherwise, 0 for No GST / Exempt / non-GST company. GST Rate % stays the input.
- `lib/billing/bulk-import.ts` — exact header matching; unknown entity, customer or product is now a row error (previously: entity silently defaulted to Altus Corp and unknown customers were auto-created, bypassing KYC); reads Contact No, PAN, TDS %, Tax, Invoice Number grouping.
- `tests/unit/billing-codes-and-tds.test.ts` (new).

## Behaviour changes to note

- Bulk upload no longer creates customers. A customer must exist in the Customer Master (same rule as the form).
- Bulk upload rejects an unknown Issuing Entity instead of issuing as Altus Corp.
- Sheets made from the old 18-column template still parse (aliases kept), but free-text item names now fail unless they match a product.

## Database / migration

- Apply `0273` with the normal process (`pnpm db:migrate:dry`, then `pnpm db:migrate`) on preview first. Additive and forward-only.
- Rollback: drop the four new columns; nothing else depends on them.

## Testing done

- Preview (manual, non-production): `https://altus-98ukwi7cs-altus-corp1.vercel.app` (first push); redeployed after the GST-split follow-up. Migration 0273 NOT applied, so billing new/edit, template download and Admin › Products error on preview until it is.
- `tsc --noEmit` (with `NODE_OPTIONS=--max-old-space-size=8192`) — passes.
- `eslint` on all changed files — clean.
- `vitest` billing suites (12 files, 246 tests) — pass; new suite 10 tests — pass.
- Template generated with synthetic masters and checked in desktop Excel: dropdowns, auto Address/Code/Amounts, MISC fallback, locked vs editable cells.
- **Not run:** `pnpm build`, `pnpm check:leaks` (no dependency/config/db-bootstrap change), integration tests, a live save against a database.

## Remaining work / next steps

1. Apply 0273 to a preview database and test: save a draft with PAN/Contact/TDS, generate it, check the PDF and email.
2. Admin: add missing products (Training Fee, Printing & Stationery, workshops, Key Note, Inhouse PS, Deposit) on Admin › Products with their billing codes.
3. Upload a filled template on preview and confirm grouping by Invoice Number.
4. The Dropdown Masters "Entities" list (outstanding entities) is not the issuing-company list; the template uses Billing Profiles. IJV, Smita Raut, Sunil Raut etc. need billing profiles before they can issue invoices.
