-- Take five events off the site that are not in Singapore or are no events (#891, #893, #895).
--
-- What went wrong: the scrapers stored them like any other.
--
--   natgallery  1  the gallery's exhibition at the Shanghai Art Museum, on until 2027-04-07
--   meetup      1  a meetup in Manila, on 2027-01-02
--   luma        3  two waitlists and a call for interest, each with 2026-12-31 for a date
--
-- The fixed code writes no such row again. It does not change the rows that are stored either,
-- so without this script they stay on the site until they are over, and the digest names the one
-- of natgallery on every run. The listings of luma and meetup are read in part, so the digest
-- says nothing of theirs.
--
-- Measured on a copy of production after the first run of the fixed code, 2026-12-25: all five
-- are `active`. Among the other 27,554 rows are more titles with "interest", and those are
-- courses with a date of their own.
--
-- WHEN: at the merge of `refactor/integration` into `main`, or any time after. After
-- 2027-01-02 only the row of natgallery still matters.
--
-- KNOWN LIMIT: a row cancelled here stays cancelled, also when the exhibition comes to
-- Singapore under the same address.
--
-- Running it twice changes nothing more: a row that is `cancelled` is left alone.

BEGIN;

CREATE TEMP TABLE not_here (source text, source_id text, PRIMARY KEY (source, source_id))
  ON COMMIT DROP;
INSERT INTO not_here VALUES
  ('natgallery', 'Lim-Tze-Peng-A-Singapore-Story-in-Ink'),
  ('meetup', '316869618'),
  ('luma', 'evt-1xVec7UzEDGpczg'),
  ('luma', 'evt-daKCu2nqF7e1ILT'),
  ('luma', 'evt-2wd5kXEsaclwef8');

-- Safety gate: the five rows are there.
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM events JOIN not_here USING (source, source_id);
  IF n <> 5 THEN
    RAISE EXCEPTION 'Expected the 5 rows of the list, found %. Aborting.', n;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS events_backup_20261225_not_here AS
SELECT * FROM events WHERE false;
-- A new table in `public` is open to the site's public key until RLS is on.
ALTER TABLE events_backup_20261225_not_here ENABLE ROW LEVEL SECURITY;

INSERT INTO events_backup_20261225_not_here
SELECT events.* FROM events JOIN not_here USING (source, source_id)
WHERE status <> 'cancelled'
  AND id NOT IN (SELECT id FROM events_backup_20261225_not_here);

UPDATE events e SET status = 'cancelled'
FROM not_here n
WHERE e.source = n.source AND e.source_id = n.source_id AND e.status <> 'cancelled';

COMMIT;

-- Verification: expect 5 rows, each `cancelled` and `active` before.
SELECT e.source, e.source_id, e.title, b.status AS was, e.status
FROM events e JOIN events_backup_20261225_not_here b USING (id)
ORDER BY e.source, e.source_id;

-- Rollback. The scrapers write to none of these rows, so only the status is put back:
--   UPDATE events e SET status = b.status
--   FROM events_backup_20261225_not_here b WHERE e.id = b.id;
--
-- Drop the snapshot once satisfied:
--   DROP TABLE events_backup_20261225_not_here;
