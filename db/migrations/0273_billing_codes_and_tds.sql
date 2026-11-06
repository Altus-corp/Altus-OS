-- 0273 — BILLING CODES, PRODUCT/SERVICE TYPE AND TDS
--
-- 1. outstanding_products.billing_code
--    A billing GROUP code (WKS, OS, RENT, COM, RET, BLL, MISC) shown on billing
--    documents and the bulk-upload template. It is deliberately NOT the existing
--    `code` column: `code` is the product's own short code (BSS, PSO, …), unique
--    per product (0217), and is also printed on salary slips and the Incentive
--    page. Many products share one billing code, so it needs its own column.
--    NULL means "not set" and is treated as MISC by the application.
--
-- 2. outstanding_products.item_type ('product' | 'service')
--    Splits the one master into the billing form's Product and Service tabs.
--    Every existing row is a product unless listed below as a service.
--
-- 3. billing_document_lines.billing_code
--    The billing code copied onto the line when the document is saved, so a
--    later change in the product master does not rewrite an issued document.
--
-- 4. billing_documents.tds_rate / tds_amount
--    TDS % chosen on the document and the TDS amount, computed on the taxable
--    value (before GST). Net receivable = total − tds_amount (derived, not stored).
--
-- 5. The products and services agreed with the billing owner (2026-11-05) are
--    inserted if missing, and existing rows of the same name get their type and
--    billing code. Matching is case-insensitive on the name. A billing code an
--    admin has already set is never overwritten. New rows also appear in the
--    Outstanding/Incentive product pickers, which read the same master.
--
-- Forward-only. Rollback: drop the five columns; delete the inserted rows only
-- if nothing references them (outstanding_contracts / billing_document_lines).

ALTER TABLE outstanding_products
  ADD COLUMN IF NOT EXISTS billing_code text;

ALTER TABLE outstanding_products
  ADD COLUMN IF NOT EXISTS item_type text NOT NULL DEFAULT 'product';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'outstanding_products_item_type_check'
  ) THEN
    ALTER TABLE outstanding_products
      ADD CONSTRAINT outstanding_products_item_type_check
      CHECK (item_type IN ('product', 'service'));
  END IF;
END $$;

ALTER TABLE billing_document_lines
  ADD COLUMN IF NOT EXISTS billing_code text;

ALTER TABLE billing_documents
  ADD COLUMN IF NOT EXISTS tds_rate numeric(5, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS tds_amount numeric(14, 2) NOT NULL DEFAULT 0;

-- The catalogue is listed inline in both statements below (no temp table, so
-- nothing in this file is flagged by the destructive-SQL guard).

-- Existing rows: set the type, and the billing code only where it is empty.
WITH c(name, item_type, billing_code) AS (VALUES
  ('2 Days Workshop',       'product', 'WKS'),
  ('1 Day Workshop',        'product', 'WKS'),
  ('Half Day Workshop',     'product', 'WKS'),
  ('PSO',                   'product', 'WKS'),
  ('PS',                    'product', 'WKS'),
  ('BSSO',                  'product', 'WKS'),
  ('BSS',                   'product', 'WKS'),
  ('Inhouse PS',            'product', 'WKS'),
  ('Key Note',              'product', 'WKS'),
  ('Altus Conclave',        'product', 'WKS'),
  ('Deposit',               'product', 'WKS'),
  ('OS',                    'service', 'OS'),
  ('Rent',                  'service', 'RENT'),
  ('Commission',            'service', 'COM'),
  ('Retainer',              'service', 'RET'),
  ('Billing',               'service', 'BLL'),
  ('Training Fee',          'service', 'MISC'),
  ('Printing & Stationery', 'service', 'MISC')
)
UPDATE outstanding_products p
   SET item_type = c.item_type,
       billing_code = COALESCE(p.billing_code, c.billing_code),
       updated_at = now()
  FROM c
 WHERE lower(trim(p.name)) = lower(c.name);

-- Missing rows: insert, active and billable.
WITH c(name, item_type, billing_code) AS (VALUES
  ('2 Days Workshop',       'product', 'WKS'),
  ('1 Day Workshop',        'product', 'WKS'),
  ('Half Day Workshop',     'product', 'WKS'),
  ('PSO',                   'product', 'WKS'),
  ('PS',                    'product', 'WKS'),
  ('BSSO',                  'product', 'WKS'),
  ('BSS',                   'product', 'WKS'),
  ('Inhouse PS',            'product', 'WKS'),
  ('Key Note',              'product', 'WKS'),
  ('Altus Conclave',        'product', 'WKS'),
  ('Deposit',               'product', 'WKS'),
  ('OS',                    'service', 'OS'),
  ('Rent',                  'service', 'RENT'),
  ('Commission',            'service', 'COM'),
  ('Retainer',              'service', 'RET'),
  ('Billing',               'service', 'BLL'),
  ('Training Fee',          'service', 'MISC'),
  ('Printing & Stationery', 'service', 'MISC')
)
INSERT INTO outstanding_products (name, item_type, billing_code)
SELECT c.name, c.item_type, c.billing_code
  FROM c
 WHERE NOT EXISTS (
   SELECT 1 FROM outstanding_products p WHERE lower(trim(p.name)) = lower(c.name)
 );
