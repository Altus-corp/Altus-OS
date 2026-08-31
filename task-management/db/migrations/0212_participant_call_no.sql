-- 0212 — Hand-holding · All Participants: Call number and Call Type split.
--
-- The table now carries BOTH: "Call" is which of the week's calls a row is
-- (1–4), and "Call Type" is what kind it is (HH / Tool / Check-in). One column
-- cannot hold two answers.
--
-- `call_type` (migration 0201) keeps its NAME and returns to its original
-- meaning — the kind of call. The number moves to `call_no`, added here, and
-- any numeric value already sitting in `call_type` is moved across: those were
-- only ever call NUMBERS, written while the two ideas shared one column, so
-- this relocates them rather than reinterpreting them.
--
-- Text, not integer, so "which call" stays a label the UI owns; nullable, since
-- neither field is required.

ALTER TABLE pa_entries ADD COLUMN IF NOT EXISTS call_no text;

UPDATE pa_entries
   SET call_no = call_type,
       call_type = NULL
 WHERE call_type ~ '^[0-9]+$'
   AND call_no IS NULL;
