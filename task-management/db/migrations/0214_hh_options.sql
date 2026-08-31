-- 0214 — Hand-holding · editable dropdown options.
--
-- Every dropdown in the room (Product, Call No, Call Type, Day, and the two
-- name rosters) is a fixed list in db/enums.ts today. This table lets those
-- lists be MANAGED without a deploy, while the code lists stay as the defaults.
--
-- HOW THE TWO COMBINE: a set with no rows here reads from the code list, so
-- nothing changes until someone edits it; the first edit copies the set in and
-- the table wins from then on. That is why this migration writes NO ROWS — an
-- empty table means "everything is still as shipped".
--
-- `set_key` names the list (hh.product, hh.call_no, …). `code` is the stored
-- value, which must not change once rows reference it; `label` is what the
-- dropdown shows, and may. `sort_order` fixes the order the options appear in,
-- since a dropdown's order is part of its meaning. `is_active` retires an
-- option without deleting it, so existing rows that hold it still resolve.

CREATE TABLE IF NOT EXISTS hh_options (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  set_key     text NOT NULL,
  code        text NOT NULL,
  label       text NOT NULL,
  sort_order  integer NOT NULL DEFAULT 0,
  is_active   boolean NOT NULL DEFAULT true,
  created_by  uuid REFERENCES employees(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS hh_options_set_code_uq ON hh_options (set_key, code);
CREATE INDEX IF NOT EXISTS hh_options_set_sort_idx ON hh_options (set_key, sort_order);
