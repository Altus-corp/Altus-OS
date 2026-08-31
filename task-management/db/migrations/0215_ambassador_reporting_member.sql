-- 0215 — Hand-holding · Ambassadors: rename the field to reporting_member.
--
-- 0204 added `report`, which is too general a name: "report" elsewhere in this
-- product means a REPORT TYPE (a document), not a person. This field holds the
-- reporting MEMBER an ambassador record is filed against (HH_REPORTING_MEMBERS
-- in db/enums), so it is named for what it holds and cannot be mistaken for, or
-- collide with, report-type data.
--
-- Additive and non-destructive. `report` is NOT dropped: dropping a column
-- destroys anything in it, and leaving it costs nothing. Any value already
-- written is copied across first, so nothing is lost either way -- there are no
-- ambassador rows yet, but the copy makes that a fact rather than an assumption.

ALTER TABLE pa_ambassadors ADD COLUMN IF NOT EXISTS reporting_member text;

UPDATE pa_ambassadors
   SET reporting_member = report
 WHERE report IS NOT NULL
   AND reporting_member IS NULL;
