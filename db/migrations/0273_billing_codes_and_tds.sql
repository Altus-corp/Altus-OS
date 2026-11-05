-- 0273 — BILLING CODES AND TDS
--
-- 1. outstanding_products.billing_code
--    A billing GROUP code (WKS, OS, RENT, COM, RET, BLL, MISC) shown on billing
--    documents and the bulk-upload template. It is deliberately NOT the existing
--    `code` column: `code` is the product's own short code (BSS, PSO, …), unique
--    per product (0217), and is also printed on salary slips and the Incentive
--    page. Many products share one billing code, so it needs its own column.
--    NULL means "not set" and is treated as MISC by the application.
--
-- 2. billing_document_lines.billing_code
--    The billing code copied onto the line when the document is saved, so a
--    later change in the product master does not rewrite an issued document.
--
-- 3. billing_documents.tds_rate / tds_amount
--    TDS % chosen on the document and the TDS amount, computed on the taxable
--    value (before GST). Net receivable = total − tds_amount (derived, not stored).
--
-- Additive and forward-only. Rollback: drop the four columns (no other object
-- depends on them).

ALTER TABLE outstanding_products
  ADD COLUMN IF NOT EXISTS billing_code text;

ALTER TABLE billing_document_lines
  ADD COLUMN IF NOT EXISTS billing_code text;

ALTER TABLE billing_documents
  ADD COLUMN IF NOT EXISTS tds_rate numeric(5, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS tds_amount numeric(14, 2) NOT NULL DEFAULT 0;

-- Backfill the billing code for products that already exist, by name, from the
-- mapping agreed with the billing owner. Only rows with no billing code yet are
-- touched, so a value an admin has already set is never overwritten. Products
-- not listed stay NULL (MISC).
UPDATE outstanding_products
   SET billing_code = m.billing_code, updated_at = now()
  FROM (VALUES
    ('2 days workshop',  'WKS'),
    ('1 day workshop',   'WKS'),
    ('half day workshop','WKS'),
    ('pso',              'WKS'),
    ('ps',               'WKS'),
    ('bsso',             'WKS'),
    ('bss',              'WKS'),
    ('inhouse ps',       'WKS'),
    ('key note',         'WKS'),
    ('altus conclave',   'WKS'),
    ('deposit',          'WKS'),
    ('os',               'OS'),
    ('rent',             'RENT'),
    ('commission',       'COM'),
    ('retainer',         'RET'),
    ('billing',          'BLL')
  ) AS m(name_lower, billing_code)
 WHERE lower(trim(outstanding_products.name)) = m.name_lower
   AND outstanding_products.billing_code IS NULL;
