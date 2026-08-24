-- 0182 — Billing & Invoicing module.
--
-- Proforma Invoices (PI) and Tax Invoices (TI) for Altus Corp, with a customer
-- master, per-service-line numbering series, an admin-managed service/SAC
-- catalogue, GST computed from the GSTIN state pair, and a Tally-ready export.
--
-- DESIGN NOTES that the column list alone will not tell you:
--
-- • SNAPSHOTS, NOT JOINS, on the invoice. `billing_invoices` copies the
--   customer's name/address/GSTIN and the entity's PAN/bank block at issue
--   time. An invoice is a legal document: editing a customer's address in the
--   master must NEVER retroactively change an invoice already sent to them.
--   The FKs stay (ON DELETE SET NULL) purely for filtering and drill-through.
--
-- • MONEY is numeric(14,2) rupees, house style (same as outstanding_contracts /
--   salary). Read as string in app code, never float.
--
-- • NUMBERING is two-part. `billing_codes` holds the FIXED prefix per service
--   line (WMS/BSS/PS/…), separately for PI and TI as the spec requires; the
--   running counter lives in `billing_sequences`, keyed by (code, doc_type,
--   financial_year). Allocation does UPDATE … RETURNING inside the caller's
--   transaction, so two concurrent issues can never collide on a number. The
--   uniqueness is ALSO enforced at rest by billing_invoices_no_uidx — the
--   counter is an optimisation, the unique index is the guarantee.
--
-- • PI → TI CONVERSION is a NEW row, not a mutation. The proforma keeps its
--   own number and history and is marked `converted`; the tax invoice points
--   back via `converted_from_id`. Deleting either must not delete the other,
--   hence ON DELETE SET NULL. The partial unique index below allows a proforma
--   to be converted exactly once.

-- ───────────────────────────────────────────────────────────────────────────
-- MASTERS
-- ───────────────────────────────────────────────────────────────────────────

-- The ISSUING entity (who is billing). "Altus Corp" is GST-registered; the
-- Non-GST entity exists so the same UI can raise exempt/zero-tax documents.
-- `is_gst_registered = false` forces tax_mode='exempt' regardless of the
-- customer's GSTIN — see lib/billing/gst.ts.
--
-- NAMED `billing_issuers`, NOT `billing_entities`: a table called
-- `billing_entities` already exists in the database (created out-of-band, not by
-- any migration in this repo — 11 columns including `admin_email`/`notes`, and
-- referenced by no code here). `CREATE TABLE IF NOT EXISTS billing_entities`
-- would have silently no-op'd against it and every query in this module would
-- then have failed on missing columns. The guard below makes any FUTURE
-- collision fail loudly at migration time instead of at request time.
DO $$
BEGIN
  IF EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = 'billing_issuers'
      )
     AND NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'billing_issuers'
          AND column_name = 'is_gst_registered'
      )
  THEN
    RAISE EXCEPTION
      'billing_issuers already exists but is not this module''s table (no is_gst_registered column). Resolve the name collision before re-running 0182.';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS billing_issuers (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name              text NOT NULL UNIQUE,          -- picker label, e.g. "Altus Corp"
  legal_name        text NOT NULL,                 -- printed on the invoice head
  is_gst_registered boolean NOT NULL DEFAULT true,
  gstin             text,
  pan               text,                          -- footer PAN, per entity
  address           text,
  state             text,
  state_code        text,                          -- 2-digit; place of supply origin
  email             text,
  phone             text,

  -- Footer blocks. Defaults live here (not hard-coded in the renderer) so
  -- finance can change a bank account without a deploy.
  bank_name         text,
  bank_account_no   text,
  bank_ifsc         text,
  bank_branch       text,
  interest_terms    text,
  tds_note          text,
  signature_label   text,

  is_active         boolean NOT NULL DEFAULT true,
  sort_order        integer NOT NULL DEFAULT 100,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

-- Customer Master. Distinct from the existing `clients` table on purpose:
-- `clients` is a bare name roster for the task picker, with no GSTIN, address
-- or billing history. Widening it would drag billing columns into every task
-- form, so billing owns its own registry and links back via `client_id` for
-- anyone who wants to reconcile the two.
CREATE TABLE IF NOT EXISTS billing_customers (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name           text NOT NULL,
  client_id      uuid REFERENCES clients(id) ON DELETE SET NULL,

  kind_attn      text,            -- "Kind Attn." line, auto-filled onto invoices
  address        text,
  city           text,
  state          text,
  state_code     text,            -- 2-digit GST state code; drives CGST/SGST vs IGST
  pincode        text,
  gstin          text,
  pan            text,

  contact_person text,
  contact_no     text,
  email          text,
  notes          text,

  is_active      boolean NOT NULL DEFAULT true,
  created_by_id  uuid REFERENCES employees(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS billing_customers_active_name_idx
  ON billing_customers (is_active, name);
-- GSTIN is unique among LIVE customers only: a deactivated duplicate must not
-- block re-adding the same firm, and many small customers have no GSTIN at all
-- (hence the NOT NULL guard rather than a plain unique constraint).
CREATE UNIQUE INDEX IF NOT EXISTS billing_customers_gstin_uidx
  ON billing_customers (gstin) WHERE gstin IS NOT NULL AND is_active;

-- Service-line codes: the FIXED prefix of an invoice number. Separate PI and TI
-- codes per the spec ("maintain separate numbering series/codes"), so WMS can
-- bill proformas under 52 and tax invoices under 71 if finance wants that.
CREATE TABLE IF NOT EXISTS billing_codes (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key           text NOT NULL UNIQUE,   -- WMS, BSS, PS, PSO, BSSO, AC, CTY, RET
  label         text NOT NULL,          -- "Retainer / Consulting"
  proforma_code text NOT NULL,          -- the "52" in 52/48/25-26
  tax_code      text NOT NULL,
  is_active     boolean NOT NULL DEFAULT true,
  sort_order    integer NOT NULL DEFAULT 100,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

-- The running counter. One row per (code, doc_type, financial year); `next_seq`
-- is the number the NEXT invoice will take. Rows are created on demand by
-- lib/billing/numbering.ts. Never edit by hand while invoices are being raised.
CREATE TABLE IF NOT EXISTS billing_sequences (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code       text NOT NULL,
  doc_type   text NOT NULL,   -- 'proforma' | 'tax'
  fy         text NOT NULL,   -- "25-26"
  next_seq   integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT billing_sequences_scope_uq UNIQUE (code, doc_type, fy)
);

-- SAC codes (Services Accounting Code). A roster so finance owns the list.
CREATE TABLE IF NOT EXISTS billing_sac_codes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code        text NOT NULL UNIQUE,
  description text NOT NULL,
  is_active   boolean NOT NULL DEFAULT true,
  sort_order  integer NOT NULL DEFAULT 100,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Service descriptions, ONE level of nesting: a parent ("Fees for WMS") holds
-- child modules ("M1", "M2", …). `parent_id` self-reference cascades, so
-- removing a parent takes its modules with it. Depth is capped at 1 in the
-- write path (lib/validators/billing.ts), not by the schema — a second level
-- would need the UI to grow another dropdown, so it is refused at the door.
CREATE TABLE IF NOT EXISTS billing_services (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id    uuid REFERENCES billing_services(id) ON DELETE CASCADE,
  name         text NOT NULL,
  -- Default line text when this service is picked; falls back to `name`.
  description  text,
  -- The SAC pre-selected when this service is chosen. The FULL list of SACs
  -- offered for it lives in billing_service_sac_codes below.
  sac_code_id  uuid REFERENCES billing_sac_codes(id) ON DELETE SET NULL,
  is_active    boolean NOT NULL DEFAULT true,
  sort_order   integer NOT NULL DEFAULT 100,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS billing_services_parent_idx
  ON billing_services (parent_id, is_active, sort_order);

-- Which SACs the SAC dropdown offers for a given service ("dynamic selection of
-- SAC codes based on chosen service categories"). Empty set = offer all active.
CREATE TABLE IF NOT EXISTS billing_service_sac_codes (
  service_id  uuid NOT NULL REFERENCES billing_services(id) ON DELETE CASCADE,
  sac_code_id uuid NOT NULL REFERENCES billing_sac_codes(id) ON DELETE CASCADE,
  PRIMARY KEY (service_id, sac_code_id)
);

-- ───────────────────────────────────────────────────────────────────────────
-- DOCUMENTS
-- ───────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS billing_invoices (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doc_type      text NOT NULL,                       -- 'proforma' | 'tax'

  -- Number parts kept SEPARATELY as well as formatted, so the dashboard can
  -- sort by real sequence instead of lexically by "10" < "9".
  invoice_no    text NOT NULL,                       -- "52/48/25-26"
  code          text NOT NULL,
  seq           integer NOT NULL,
  fy            text NOT NULL,

  entity_id     uuid REFERENCES billing_issuers(id) ON DELETE SET NULL,
  customer_id   uuid REFERENCES billing_customers(id) ON DELETE SET NULL,

  invoice_date  date NOT NULL,
  due_date      date,

  -- Customer snapshot at issue time (see header note).
  customer_name    text NOT NULL,
  kind_attn        text,
  billing_address  text,
  contact_no       text,
  customer_gstin   text,
  customer_state      text,
  customer_state_code text,

  -- Issuing-entity snapshot: everything the footer prints.
  entity_name      text,
  entity_gstin     text,
  entity_pan       text,
  entity_address   text,
  bank_name        text,
  bank_account_no  text,
  bank_ifsc        text,
  bank_branch      text,
  interest_terms   text,
  tds_note         text,
  signature_label  text,

  -- 'cgst_sgst' (intra-state) | 'igst' (inter-state) | 'exempt' (no GST).
  -- Stored, not derived at read time: the rate that applied on the invoice date
  -- must survive a later change to the customer's GSTIN or the statutory rate.
  tax_mode      text NOT NULL,
  cgst_rate     numeric(5,2) NOT NULL DEFAULT 0,
  sgst_rate     numeric(5,2) NOT NULL DEFAULT 0,
  igst_rate     numeric(5,2) NOT NULL DEFAULT 0,

  subtotal      numeric(14,2) NOT NULL DEFAULT 0,
  cgst_amount   numeric(14,2) NOT NULL DEFAULT 0,
  sgst_amount   numeric(14,2) NOT NULL DEFAULT 0,
  igst_amount   numeric(14,2) NOT NULL DEFAULT 0,
  round_off     numeric(14,2) NOT NULL DEFAULT 0,
  total         numeric(14,2) NOT NULL DEFAULT 0,
  amount_in_words text,

  -- draft → issued → sent → paid, plus cancelled; 'converted' marks a proforma
  -- that has become a tax invoice.
  status        text NOT NULL DEFAULT 'draft',

  converted_from_id uuid REFERENCES billing_invoices(id) ON DELETE SET NULL,
  converted_at      timestamptz,

  notes         text,
  created_by_id uuid REFERENCES employees(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

-- The real guarantee that a number is never reused (billing_sequences is only
-- the allocator). Scoped by doc_type so a PI and a TI may share a printed
-- number without colliding.
CREATE UNIQUE INDEX IF NOT EXISTS billing_invoices_no_uidx
  ON billing_invoices (doc_type, invoice_no);
-- A proforma converts exactly once. Without this, a double-click on "Convert"
-- would mint two tax invoices from one proforma.
CREATE UNIQUE INDEX IF NOT EXISTS billing_invoices_converted_from_uidx
  ON billing_invoices (converted_from_id) WHERE converted_from_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS billing_invoices_list_idx
  ON billing_invoices (doc_type, invoice_date DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS billing_invoices_customer_idx
  ON billing_invoices (customer_id, invoice_date DESC);
CREATE INDEX IF NOT EXISTS billing_invoices_status_idx
  ON billing_invoices (status, doc_type);

CREATE TABLE IF NOT EXISTS billing_invoice_lines (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id     uuid NOT NULL REFERENCES billing_invoices(id) ON DELETE CASCADE,
  sort_order     integer NOT NULL DEFAULT 0,

  -- Soft pointers for reporting; the printed text is the snapshot below.
  service_id     uuid REFERENCES billing_services(id) ON DELETE SET NULL,
  sub_service_id uuid REFERENCES billing_services(id) ON DELETE SET NULL,

  description    text NOT NULL,
  sac_code       text,
  quantity       numeric(12,3) NOT NULL DEFAULT 1,
  rate           numeric(14,2) NOT NULL DEFAULT 0,
  amount         numeric(14,2) NOT NULL DEFAULT 0,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS billing_invoice_lines_invoice_idx
  ON billing_invoice_lines (invoice_id, sort_order);

-- Send log. Every email / WhatsApp / PDF download is appended here so "was this
-- actually sent, to whom, and did it fail?" is answerable months later.
CREATE TABLE IF NOT EXISTS billing_invoice_shares (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES billing_invoices(id) ON DELETE CASCADE,
  channel    text NOT NULL,      -- 'email' | 'whatsapp' | 'pdf' | 'tally'
  target     text,               -- address / phone, null for a download
  ok         boolean NOT NULL DEFAULT true,
  error      text,
  sent_by_id uuid REFERENCES employees(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS billing_invoice_shares_invoice_idx
  ON billing_invoice_shares (invoice_id, created_at DESC);

-- ───────────────────────────────────────────────────────────────────────────
-- SEED — the two issuing entities and the eight service-line codes named in
-- the spec. ON CONFLICT DO NOTHING so re-running the migration is safe and so
-- finance's later edits are never stomped.
-- ───────────────────────────────────────────────────────────────────────────

INSERT INTO billing_issuers
  (name, legal_name, is_gst_registered, state, state_code, sort_order,
   interest_terms, tds_note, signature_label)
VALUES
  ('Altus Corp', 'Altus Corp', true, 'Maharashtra', '27', 10,
   'Interest @ 18% p.a. is chargeable on all payments not made within the agreed credit period.',
   'TDS applicable under Section 194J.',
   'For Altus Corp'),
  ('Altus Corp (Non-GST)', 'Altus Corp', false, 'Maharashtra', '27', 20,
   'Interest @ 18% p.a. is chargeable on all payments not made within the agreed credit period.',
   'TDS applicable under Section 194J.',
   'For Altus Corp')
ON CONFLICT (name) DO NOTHING;

INSERT INTO billing_codes (key, label, proforma_code, tax_code, sort_order) VALUES
  ('WMS',  'WMS',                    '52', '52', 10),
  ('BSS',  'BSS',                    '53', '53', 20),
  ('PS',   'PS',                     '54', '54', 30),
  ('PSO',  'PSO',                    '55', '55', 40),
  ('BSSO', 'BSSO',                   '56', '56', 50),
  ('AC',   'AC',                     '57', '57', 60),
  ('CTY',  'CTY',                    '58', '58', 70),
  ('RET',  'Retainer / Consulting',  '59', '59', 80)
ON CONFLICT (key) DO NOTHING;
