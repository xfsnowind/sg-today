-- Take the SISTIC shows outside Singapore off the site (#872).
--
-- What went wrong: SISTIC also sells shows in Japan, Australia, New Zealand,
-- Malaysia, Indonesia and Thailand. The scraper stored them like any other, and
-- the site does not say where they are.
--
-- The fixed code writes no such row again. It does not change the rows that are
-- stored either, so without this script they stay on the site, and the digest
-- names the ones that SISTIC still lists on every run.
--
-- Measured on a copy of production, 2026-12-23: 1,121 sistic rows, 17 outside
-- Singapore, all `active`. 5 are to come or still on: FOO FIGHTERS, KOOZA, NARUTO,
-- ROCKIN'ON SONIC and the VR show in Johor Bahru. 12 are over, and the site shows
-- them in its list of past events. The place is what SISTIC says of the venue, or
-- for a show that is over the name of its hall. All 279 halls were read. The 8 other
-- rows at "Various Venues" are not in the list, because nothing says that they are
-- abroad. Neither is an act from abroad that plays in Singapore.
--
-- WHEN: at the merge of `refactor/integration` into `main`, or any time after.
--
-- KNOWN LIMIT: a row cancelled here stays cancelled. No scrape and no dedup makes it
-- active again, also when SISTIC adds a night in Singapore under the same id later,
-- and the digest does not tell. This brings a row back:
--   UPDATE events SET status = 'active' WHERE source = 'sistic' AND source_id = 'axs-foofighters-2026';
--
-- Running it twice changes nothing more: a row that is `cancelled` is left alone.
--
-- Two steps, because the old code goes on storing such shows until the merge. Run
-- each one alone: the SQL editor shows only the last result.

-- STEP 1, read only. The sistic rows stored since the list below was made. Is a hall
-- outside Singapore? Then add the row to the list in step 2, and to its count.
-- The gate of step 2 finds a new show by itself when its id begins with `axs-` or its
-- hall has the name of a city. It cannot see one like `dlife1026`, at the "Huamark
-- Indoor Stadium": a stored row has the name of its hall, and no country.
SELECT source_id, title, description AS hall, start_time::date AS starts
FROM events
WHERE source = 'sistic' AND created_at > '2026-12-23 02:06:33+00'
ORDER BY hall, source_id;

-- STEP 2, from here to the end.
BEGIN;

CREATE TEMP TABLE overseas (source_id text PRIMARY KEY, place text) ON COMMIT DROP;
INSERT INTO overseas VALUES
  -- to come, or still on
  ('axs-foofighters-2026', 'Australia and New Zealand'),
  ('axs-jp-kooza', 'Tokyo'),
  ('axs-naruto-2027', 'Kyoto'),
  ('axs-rockinon-sonic', 'Tokyo'),
  ('lite_dfeimmersive26', 'Johor Bahru'),
  -- over
  ('axs-ado-2026', 'Yokohama'),
  ('axs-dena-baystars', 'Yokohama'),
  ('axs-mone-2026', 'Yokohama'),
  ('axs-rab-2026', 'Tokyo'),
  ('axs-sailormoon-sist', 'Tokyo'),
  ('axs-summersonic-2026', 'Osaka and Tokyo'),
  ('dlife1026', 'Bangkok'),
  ('personakl0626', 'Kuala Lumpur'),
  ('psm0826', 'Jakarta'),
  ('raychenjkt0626', 'Jakarta'),
  ('undertalejkt1026', 'Jakarta'),
  ('undertalekl0926', 'Kuala Lumpur');

-- Safety gate: the 17 rows are there, and no other row has an id or a hall of a show
-- abroad. On the copy none has.
DO $$
DECLARE n int; others text;
BEGIN
  SELECT count(*) INTO n FROM events JOIN overseas USING (source_id) WHERE source = 'sistic';
  IF n <> 17 THEN
    RAISE EXCEPTION 'Expected the 17 sistic rows of the list, found %. Aborting.', n;
  END IF;
  SELECT string_agg(source_id, ', ') INTO others FROM events
  WHERE source = 'sistic' AND status <> 'cancelled'
    AND source_id NOT IN (SELECT source_id FROM overseas)
    AND (source_id LIKE 'axs-%' OR description ~* ('\m(tokyo|yokohama|osaka|kyoto|nagoya|fukuoka'
      '|sapporo|seoul|busan|taipei|hong kong|macau|shanghai|beijing|bangkok|jakarta|surabaya'
      '|bali|batam|manila|kuala lumpur|johor|penang|genting|sydney|melbourne|brisbane|perth'
      '|adelaide|auckland)\M(?! (road|street))'));
  IF others IS NOT NULL THEN
    RAISE EXCEPTION 'More sistic rows that can be abroad: %. Look at their pages. Add them to the list and to the count, or leave them out of this gate if they are in Singapore. Aborting.', others;
  END IF;
END $$;

-- What this run changes: 17 rows the first time, none the second.
SELECT source_id, o.place, e.title, e.status, e.start_time, e.end_time
FROM events e JOIN overseas o USING (source_id)
WHERE e.source = 'sistic' AND e.status <> 'cancelled'
ORDER BY e.start_time;

CREATE TABLE IF NOT EXISTS events_backup_20261225_sistic_overseas AS
SELECT * FROM events WHERE false;
-- A new table in `public` is open to the site's public key until RLS is on.
ALTER TABLE events_backup_20261225_sistic_overseas ENABLE ROW LEVEL SECURITY;

INSERT INTO events_backup_20261225_sistic_overseas
SELECT events.* FROM events JOIN overseas USING (source_id)
WHERE source = 'sistic' AND status <> 'cancelled'
  AND id NOT IN (SELECT id FROM events_backup_20261225_sistic_overseas);

UPDATE events e SET status = 'cancelled'
FROM overseas o
WHERE e.source = 'sistic' AND e.source_id = o.source_id AND e.status <> 'cancelled';

COMMIT;

-- Verification: expect 17 rows, each `cancelled` and `active` before.
SELECT e.source_id, e.title, b.status AS was, e.status
FROM events e JOIN events_backup_20261225_sistic_overseas b USING (id)
ORDER BY e.source_id;

-- Rollback. The scraper writes to none of these rows, so only the status is put back:
--   UPDATE events e SET status = b.status
--   FROM events_backup_20261225_sistic_overseas b WHERE e.id = b.id;
--
-- Drop the snapshot once satisfied:
--   DROP TABLE events_backup_20261225_sistic_overseas;
