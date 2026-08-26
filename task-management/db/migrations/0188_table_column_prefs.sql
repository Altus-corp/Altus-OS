-- 0188 — per-user column ORDER for every data table in the app.
--
-- THE RULE (Sir): any user may drag a table's columns into the order that suits
-- them; that arrangement is THEIRS. It survives refresh, logout/login, a new
-- browser and a new device, and it holds until that same user drags again. It
-- is never applied to anybody else.
--
-- WHY A TABLE AND NOT localStorage: the Tasks grid already shipped a
-- localStorage version keyed by employee id. That covers refresh + re-login on
-- ONE browser, but the arrangement is lost on a second device or a cache clear
-- — which fails the "persists across logins and sessions" requirement. A row
-- per (employee, table) follows the person instead of the machine. The client
-- still mirrors it to localStorage, purely so the first paint is instant and
-- the header never flashes through the default order.
--
-- SHAPE: one row per user per table. `column_order` is the ordered list of
-- column ids; ids that no longer exist are ignored and columns missing from it
-- are appended on read (see lib/table-prefs/core.ts). So shipping, renaming or
-- removing a column can never strand a user on a stale layout.
--
-- FULLY IDEMPOTENT (IF NOT EXISTS everywhere) — the drizzle journal in this repo
-- is out of sync, so migrations are applied by running this SQL directly.

CREATE TABLE IF NOT EXISTS table_column_prefs (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id  uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  -- Stable, module-scoped identifier for ONE table, e.g. 'sales.outstanding.contracts'.
  table_key    text NOT NULL,
  column_order jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_at   timestamptz NOT NULL DEFAULT now()
);

-- One arrangement per user per table. This is also the ON CONFLICT target the
-- save action upserts against, so a rapid drag-drop-drag can't race itself into
-- two rows that then fight over which layout wins.
CREATE UNIQUE INDEX IF NOT EXISTS table_column_prefs_employee_table_idx
  ON table_column_prefs (employee_id, table_key);

-- The read path is "give me every saved arrangement for THIS user", issued once
-- per full page load by the app layout.
CREATE INDEX IF NOT EXISTS table_column_prefs_employee_idx
  ON table_column_prefs (employee_id);
