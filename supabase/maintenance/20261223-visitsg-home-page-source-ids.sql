-- Give two stored visitsg rows the source_id the fixed scraper looks for (#263).
--
-- What went wrong: visitsg builds `source_id` from the path of an event's link.
-- A home page has no path, so every card that links to one got the id "", and
-- only the first such card was written. The fix (PR #436) names the site
-- instead. Upsert finds a stored row by its id, so the first run of the fixed
-- code would insert new rows for these two events and leave the old ones
-- active, and the site would show each event twice:
--
--   Christmas Wonderland   ""    -> "christmaswonderland-sg"
--   D23 Asia               "sg"  -> "d23asia-com"   ("sg" is from its earlier
--                                                    link, d23asia.com/sg)
--
-- Measured on a copy of production, 2026-12-23: of 148 visitsg rows, "" is the
-- only id the fixed code computes differently from the row's own link. "sg" is
-- here because the listing now links D23 Asia to its home page.
--
-- WHEN: the owner runs this by hand on production, once, after the old code's
-- last scrape and before the fixed code's first one. The fixed code goes live
-- when `refactor/integration` is merged into `main`. So merge after that day's
-- 03:00 SGT scrape has ended, and run this before the next 03:00 SGT.
--   Too early: the old code writes "" again on its next run.
--   Too late:  the new ids are taken, and the old rows stay (see the end).
--
-- Why a rename: the row keeps its id, price, image, review status and
-- occurrences, and the next scrape updates it in place.
--
-- Running it twice changes nothing more: each UPDATE names one old id together
-- with that event's own link, and skips when the new id exists.

BEGIN;

CREATE TABLE IF NOT EXISTS events_backup_20261223_visitsg_ids AS
SELECT * FROM events WHERE false;
-- A new table in `public` is open to the site's public key until RLS is on.
ALTER TABLE events_backup_20261223_visitsg_ids ENABLE ROW LEVEL SECURITY;

INSERT INTO events_backup_20261223_visitsg_ids
SELECT * FROM events WHERE source = 'visitsg' AND source_id IN ('', 'sg');

-- Safety gate: the old code stores whichever home-page card is listed first
-- under "", so once Christmas Wonderland is over (2027-01-03) another event can
-- be there. It then needs its own site as its id, not this one.
DO $$
DECLARE r record;
BEGIN
  SELECT title, source_url INTO r FROM events
  WHERE source = 'visitsg' AND source_id = ''
    AND (source_url ~* '^https?://(www\.)?christmaswonderland\.sg/') IS NOT TRUE;
  IF FOUND THEN
    RAISE EXCEPTION 'The row with source_id "" is now "%" (%). Change the link and the id in this gate and the first UPDATE to that event. Aborting.',
      r.title, r.source_url;
  END IF;
END $$;

UPDATE events
SET source_id = 'christmaswonderland-sg'
WHERE source = 'visitsg' AND source_id = ''
  AND source_url ~* '^https?://(www\.)?christmaswonderland\.sg/'
  AND NOT EXISTS (
    SELECT 1 FROM events t
    WHERE t.source = 'visitsg' AND t.source_id = 'christmaswonderland-sg'
  );

UPDATE events
SET source_id = 'd23asia-com'
WHERE source = 'visitsg' AND source_id = 'sg'
  AND source_url ~* '^https?://(www\.)?d23asia\.com/'
  AND NOT EXISTS (
    SELECT 1 FROM events t
    WHERE t.source = 'visitsg' AND t.source_id = 'd23asia-com'
  );

COMMIT;

-- Verification: expect two rows, "christmaswonderland-sg" and "d23asia-com".
SELECT source_id, title, status, start_time, source_url
FROM events
WHERE source = 'visitsg'
  AND (source_id IN ('', 'christmaswonderland-sg', 'd23asia-com')
       OR (source_id = 'sg' AND source_url ~* '^https?://(www\.)?d23asia\.com/'))
ORDER BY source_id;

-- A row still listed under "" or "sg" was skipped because its new id exists.
-- It is the second copy of that event. Hide it:
--   UPDATE events SET status = 'cancelled'
--   WHERE source = 'visitsg' AND status = 'active'
--     AND (source_id = ''
--          OR (source_id = 'sg' AND source_url ~* '^https?://(www\.)?d23asia\.com/'));
--
-- Rollback, before the fixed code has run:
--   UPDATE events e SET source_id = b.source_id
--   FROM events_backup_20261223_visitsg_ids b WHERE e.id = b.id;
--
-- Drop the snapshot once satisfied:
--   DROP TABLE events_backup_20261223_visitsg_ids;
