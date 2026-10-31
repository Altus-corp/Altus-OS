-- 0272 — EMPLOYEE ALLOWED LOCATIONS (Secondary Geofence Allowance)
--
-- Enables designating a single person-specific secondary geofence location
-- (e.g. Home or specific approved site) in addition to the primary office geofence.
-- When assigned, the employee is permitted to punch from the office OR this location.
-- Coordinates are latitude and longitude with an allowable radius in metres.

CREATE TABLE IF NOT EXISTS employee_allowed_locations (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id   uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  label         text NOT NULL DEFAULT 'Secondary Location',
  lat           double precision NOT NULL,
  lng           double precision NOT NULL,
  radius_m      integer NOT NULL DEFAULT 100,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  created_by_id uuid REFERENCES employees(id) ON DELETE SET NULL,
  CONSTRAINT employee_allowed_locations_employee_id_uniq UNIQUE (employee_id)
);

CREATE INDEX IF NOT EXISTS employee_allowed_locations_employee_idx
  ON employee_allowed_locations (employee_id);
