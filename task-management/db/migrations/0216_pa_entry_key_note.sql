-- 0216 — Hand-holding · a key note on a participant entry.
--
-- The Add form gains an "Add Key Note" section between the dates and Weekly
-- Calls. Nothing on pa_entries could hold it: `batch_no` is a batch and `name`
-- is a name, so a note written into either would be a note nobody could find.
--
-- NULLABLE and with no default, because the note is optional and every row that
-- exists today genuinely has none — a backfilled empty string would be
-- indistinguishable from a note somebody cleared.

ALTER TABLE pa_entries ADD COLUMN IF NOT EXISTS key_note text;
