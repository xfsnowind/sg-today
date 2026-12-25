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
--
-- Two steps, because the old code goes on storing such rows until the merge. Run each one
-- alone: the SQL editor shows only the last result.

-- STEP 1, read only. The rows still to come that were stored since the list below was made,
-- on 2026-12-25: every meetup, those with a foreign currency first, and the luma pages whose
-- title speaks of a waitlist or an interest. Until the merge the old code stores about 15
-- meetups a day.
--
-- A stored row does not say in which country it is, so open each page, and add the row to the
-- list in step 2 when
--   meetup  it is held abroad, and its text gives no place to meet in Singapore. An online
--           meetup is not abroad.
--   luma    it only takes names for something later. A full event with a waitlist is an event.
--
-- The gallery needs no look: the fixed code names each stored show abroad in the digest.
SELECT source, source_id, title, start_time, currency, source_url
FROM events
WHERE created_at > '2026-12-25 00:00:00+00'
  AND status = 'active'
  AND coalesce(end_time, start_time) > now()
  AND (source = 'meetup'
    OR (source = 'luma' AND title ~* 'wait[- ]?list|interest'))
ORDER BY source, currency = 'SGD', start_time;

-- STEP 2, from here to the end.
BEGIN;

CREATE TEMP TABLE not_here (source text, source_id text, PRIMARY KEY (source, source_id))
  ON COMMIT DROP;
INSERT INTO not_here VALUES
  ('natgallery', 'Lim-Tze-Peng-A-Singapore-Story-in-Ink'),
  ('meetup', '316869618'),
  ('luma', 'evt-1xVec7UzEDGpczg'),
  ('luma', 'evt-daKCu2nqF7e1ILT'),
  ('luma', 'evt-2wd5kXEsaclwef8');

-- Safety gate: every row of the list is there, the five and those that step 1 added.
DO $$
DECLARE listed int; missing text;
BEGIN
  SELECT count(*) INTO listed FROM not_here;
  SELECT string_agg(source || ' ' || source_id, ', ') INTO missing
  FROM not_here n
  WHERE NOT EXISTS (SELECT FROM events e WHERE e.source = n.source AND e.source_id = n.source_id);
  IF listed < 5 OR missing IS NOT NULL THEN
    RAISE EXCEPTION 'Expected 5 rows or more in the list, found %. Not in the table: %. Aborting.',
      listed, coalesce(missing, 'none');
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

-- Verification: expect every row of the list, each `cancelled` and `active` before.
SELECT e.source, e.source_id, e.title, b.status AS was, e.status
FROM events e JOIN events_backup_20261225_not_here b USING (id)
ORDER BY e.source, e.source_id;

-- Rollback. The scrapers write to none of these rows, so only the status is put back:
--   UPDATE events e SET status = b.status
--   FROM events_backup_20261225_not_here b WHERE e.id = b.id;
--
-- Drop the snapshot once satisfied:
--   DROP TABLE events_backup_20261225_not_here;
