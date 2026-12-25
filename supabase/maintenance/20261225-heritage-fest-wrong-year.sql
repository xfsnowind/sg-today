-- Take two events of the Singapore HeritageFest 2026 off the site, which holds
-- them for 2027 (#886).
--
-- What went wrong: the pages give days without a year, "24 Apr - 24 May" and
-- "25 Apr - 3 May". The parser took a day that was more than 120 days past for
-- one of the next year. Both rows were last written on 2026-08-24, so they were
-- moved to April and May 2027. The source is gone, so no scrape corrects them:
-- from 24 April 2027 on, the site and the social posts would announce them.
--
-- Measured on a copy of production, 2026-12-23: 160 rows of the two heritage
-- sources, and these 2 are the only ones with an end that is still to come.
--
-- WHEN: any time before April 2027.
--
-- Running it twice changes nothing more: a row that is `cancelled` is left alone.

BEGIN;

CREATE TEMP TABLE wrong_year (source_id text PRIMARY KEY) ON COMMIT DROP;
INSERT INTO wrong_year VALUES
  ('homeground-at-acm-green'),
  ('once-upon-a-maritime-heritage-mural');

-- Safety gate: both rows are there, and still in 2027.
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM events JOIN wrong_year USING (source_id)
  WHERE source = 'heritage-fest' AND start_time >= '2027-04-01' AND start_time < '2027-06-01';
  IF n <> 2 THEN
    RAISE EXCEPTION 'Expected the 2 heritage-fest rows in April 2027, found %. Aborting.', n;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS events_backup_20261225_heritage_fest AS
SELECT * FROM events WHERE false;
-- A new table in `public` is open to the site's public key until RLS is on.
ALTER TABLE events_backup_20261225_heritage_fest ENABLE ROW LEVEL SECURITY;

INSERT INTO events_backup_20261225_heritage_fest
SELECT events.* FROM events JOIN wrong_year USING (source_id)
WHERE source = 'heritage-fest' AND status <> 'cancelled';

UPDATE events e SET status = 'cancelled'
FROM wrong_year w
WHERE e.source = 'heritage-fest' AND e.source_id = w.source_id AND e.status <> 'cancelled';

COMMIT;

-- Verification: expect 2 rows, each `cancelled` and `active` before.
SELECT e.source_id, e.title, b.status AS was, e.status
FROM events e JOIN events_backup_20261225_heritage_fest b USING (id)
ORDER BY e.source_id;

-- Rollback:
--   UPDATE events e SET status = b.status
--   FROM events_backup_20261225_heritage_fest b WHERE e.id = b.id;
--
-- Drop the snapshot once satisfied:
--   DROP TABLE events_backup_20261225_heritage_fest;
