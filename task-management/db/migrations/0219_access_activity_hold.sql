-- 0219 — Hand-holding · an access activity can be put on hold.
--
-- The Admin Panel's Access Activity rows could only be deleted. A grant that is
-- suspended is not the same as one that never existed: deleting it loses who
-- was given what and when, which is the whole point of an activity log.
--
-- NOT NULL with a default, because every existing row is live — an on-hold flag
-- that could be null would make "not on hold" and "never said" the same value.

ALTER TABLE hh_access_activity
  ADD COLUMN IF NOT EXISTS on_hold boolean NOT NULL DEFAULT false;
