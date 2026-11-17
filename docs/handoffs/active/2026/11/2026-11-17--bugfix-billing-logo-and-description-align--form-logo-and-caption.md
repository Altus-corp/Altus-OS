# Billing form logo, description caption alignment and noun

- Date: 2026-11-17
- Branch: `bugfix/billing-logo-and-description-align` (from `origin/main` @ `c902f48f`)
- Status: Released to production 2026-11-17.

## Problems reported

1. New/Edit billing form, Company details: the uploaded logo showed as a broken image — the `<img>` received the private `storage:billing-profiles/…` reference.
2. Invoice: the "Product Description" caption was centred; owner wants it left-aligned.
3. Caption noun: Product only → "Product", Service only → "Service", both → "Product / Service". Services now come from Admin › Products (Type = Service, 0273), so the old test (`productId` present = product) labelled service lines as Product.

## Changes

- `lib/queries/billing-documents.ts` — `getBillingFormData` inlines an uploaded seller logo as a data: URL for the form (display only; saves re-resolve the seller snapshot server-side). New `serviceProductIdsFor(lines)` reads which line products are Type = Service.
- `lib/billing/view-model.ts` — `buildInvoiceViewModel(document, lines, serviceProductIds?)`; a line is a service when it has no product or its product is Type = Service.
- Callers pass the set: document page, email page, email action, `invoice-files.ts`, `invoice-pdf.ts`.
- Caption left-aligned: `components/billing/invoice-view.tsx` + `app/globals.css` (`th.desc`), `invoice-pdf.ts`, `invoice-email-html.ts`.
- `tests/unit/billing-description-noun.test.ts` (new, 4 tests).

## Not a code fault — data to fix in Admin

The Altus Corp billing profile (Admin › Billing Profiles) currently has no PAN, GSTIN, State or bank details, so the form says a tax invoice cannot be generated and drops GST from its totals. Older drafts still print those values because a document keeps the seller details captured when it was saved. Re-enter them on the profile.

## Database

None.

## Testing

- `tsc --noEmit` clean; eslint on changed files clean.
- vitest billing/invoice suites: 15 files, 269 tests passed.

## Rollback

Code-only: revert the branch commit(s) / promote the previous production deployment.

## Production release (2026-11-17)

- Approval: owner asked to "push it on live" after preview `https://altus-kinxtsnlt-altus-corp1.vercel.app`.
- `main` fast-forwarded `c902f48f..24c999b9` (no merge needed, no force-push).
- Deployed with `vercel deploy --prod` → `https://altus-5ybtk6iry-altus-corp1.vercel.app`, serving `os.altuscorp.in` (Ready, `/login` HTTP 200).
- Database: none.
- **Rollback**: `vercel promote altus-lm8qxf6bi-altus-corp1.vercel.app` (dpl_9q9MDGKnF4QUUv9bccPtot4Afvoc), then revert `24c999b9` on `main`.
- Open: Altus Corp billing profile needs PAN, GSTIN, State, bank and signature path re-entered by the owner; drafts must be re-saved to pick them up.
