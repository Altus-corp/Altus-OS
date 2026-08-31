-- 0217 — Hand-holding · several call types on one participant entry.
--
-- `call_type` holds ONE value, so a participant who takes an HH call and a tool
-- call had to be two rows or lose one of them. DropDown Master shows the first
-- and a "+2" for the rest, which needs somewhere for the rest to live.
--
-- AN ARRAY, not a child table. pa_calls already exists for call ROWS — each
-- with a day and a duration — and that is a different thing: this is the KINDS
-- of call the engagement carries, with no schedule attached. A child table
-- would need a day and duration it does not have.
--
-- `call_type` STAYS, and stays the first element. Every existing reader — the
-- All Participants picker, setParticipantCallType, the KPI detail — keeps
-- working untouched, and nothing has to be migrated in one go.

ALTER TABLE pa_entries
  ADD COLUMN IF NOT EXISTS call_types text[] NOT NULL DEFAULT '{}';

-- Backfill from the single column, so a row that already names a call type
-- reports the same list it always implied. Rows with none stay at '{}' rather
-- than gaining an array containing null.
UPDATE pa_entries
   SET call_types = ARRAY[call_type]
 WHERE call_type IS NOT NULL
   AND call_types = '{}';
