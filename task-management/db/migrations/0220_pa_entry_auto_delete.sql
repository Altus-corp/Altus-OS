-- 0220 — Hand-holding · auto-delete a participant once their batch is over.
--
-- The Add Participant / Client form carries an "Auto-delete after End Date"
-- switch. This is where that answer is kept, per participant.
--
-- A COLUMN ON THE ENTRY, not a global setting: two clients can share a batch
-- and still want different treatment — one a pilot to be swept up, the other a
-- reference account that must survive. The switch is per row because the
-- decision is per row.
--
-- NOT NULL DEFAULT true — the form defaults to ON, and a nullable flag would
-- make "off" and "never asked" the same value on the one column whose job is to
-- authorise a DELETE. There is no third state worth representing.
--
-- EXISTING ROWS ARE SET false. They were entered before the switch existed, so
-- nobody consented to them being swept; inheriting the default would opt every
-- one of them into an irreversible delete on the next cron run. Turning it on
-- afterwards is one click. Turning it back on after the row is gone is not.
--
-- Wrapped in a DO block so a re-run cannot re-apply that backfill and undo a
-- choice somebody has since made.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM information_schema.columns
     WHERE table_name = 'pa_entries'
       AND column_name = 'auto_delete_after_end_date'
  ) THEN
    ALTER TABLE pa_entries
      ADD COLUMN auto_delete_after_end_date boolean NOT NULL DEFAULT true;

    UPDATE pa_entries SET auto_delete_after_end_date = false;
  END IF;
END $$;
