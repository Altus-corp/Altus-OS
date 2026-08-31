-- 0218 — Hand-holding · which list a row belongs to.
--
-- All Participants and DropDown Master both write pa_entries, so a person added
-- on one appeared on the other. They are different lists: All Participants
-- tracks a weekly call (a day, a duration, a date range), DropDown Master files
-- a person against a product and a batch.
--
-- A COLUMN, not a second table. The two hold the same shape of row and the same
-- person may legitimately be on both; splitting the table would duplicate every
-- reader, every action and the delete/undo path for no gain.
--
-- Existing rows are told apart by what they carry, which is unambiguous here:
-- DropDown Master never asks for a day or a date range, and All Participants
-- always does.

ALTER TABLE pa_entries
  ADD COLUMN IF NOT EXISTS origin text NOT NULL DEFAULT 'participants';

UPDATE pa_entries
   SET origin = 'dropdown_master'
 WHERE origin = 'participants'
   AND section IS NOT NULL
   AND day IS NULL
   AND start_date IS NULL
   AND end_date IS NULL;
