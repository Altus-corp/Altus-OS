-- 0269 — auditable leave evidence and HR-on-behalf submissions.
-- Idempotent: production migration runners may safely re-run this file.

ALTER TABLE leave_categories
  ADD COLUMN IF NOT EXISTS requires_medical_certificate boolean NOT NULL DEFAULT false;

UPDATE leave_categories
SET requires_medical_certificate = true,
    updated_at = now()
WHERE lower(name) = 'sick leave'
  AND requires_medical_certificate = false;

ALTER TABLE leave_requests
  ADD COLUMN IF NOT EXISTS submitted_by_id uuid REFERENCES employees(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS leave_request_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  leave_request_id uuid NOT NULL REFERENCES leave_requests(id) ON DELETE CASCADE,
  kind text NOT NULL,
  storage_path text NOT NULL,
  file_name text NOT NULL,
  mime text,
  size_bytes integer,
  uploaded_by_id uuid REFERENCES employees(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT leave_request_attachments_kind_chk
    CHECK (kind IN ('supporting_document', 'medical_certificate', 'on_behalf_proof'))
);

CREATE INDEX IF NOT EXISTS leave_request_attachments_request_idx
  ON leave_request_attachments (leave_request_id, created_at);

CREATE UNIQUE INDEX IF NOT EXISTS leave_request_attachments_storage_path_uq
  ON leave_request_attachments (storage_path);
