-- Take the SISTIC shows outside Singapore off the site (#872).
--
-- What went wrong: SISTIC also sells shows in Japan, Australia, New Zealand,
-- Malaysia and Indonesia. The scraper stored them like any other, and the site
-- does not say where they are.
--
-- The fixed code writes no such row again. It does not change the rows that are
-- stored either, so without this script they stay on the site, and the digest
-- names the ones that SISTIC still lists on every run.
--
-- Measured on a copy of production, 2026-12-23: 1,121 sistic rows, 16 outside
-- Singapore, all `active`. 5 are to come or still on: FOO FIGHTERS, KOOZA, NARUTO,
-- ROCKIN'ON SONIC and the VR show in Johor Bahru. 11 are over, and the site shows
-- them in its list of past events. The place is what SISTIC says of the venue. An
-- act from abroad that plays in Singapore is not in the list.
--
-- WHEN: at the merge of `refactor/integration` into `main`, or any time after.
-- Until then the old code can store another show, and the gate below names it.
-- No scrape and no dedup makes a `cancelled` row active again.
--
-- Running it twice changes nothing more: a row that is `cancelled` is left alone.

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
  ('personakl0626', 'Kuala Lumpur'),
  ('psm0826', 'Jakarta'),
  ('raychenjkt0626', 'Jakarta'),
  ('undertalejkt1026', 'Jakarta'),
  ('undertalekl0926', 'Kuala Lumpur');

-- Safety gate: the 16 rows are there, and SISTIC sold no other show through AXS
-- abroad since the list was made.
DO $$
DECLARE n int; others text;
BEGIN
  SELECT count(*) INTO n FROM events JOIN overseas USING (source_id) WHERE source = 'sistic';
  IF n <> 16 THEN
    RAISE EXCEPTION 'Expected the 16 sistic rows of the list, found %. Aborting.', n;
  END IF;
  SELECT string_agg(source_id, ', ') INTO others FROM events
  WHERE source = 'sistic' AND source_id LIKE 'axs-%' AND status <> 'cancelled'
    AND source_id NOT IN (SELECT source_id FROM overseas);
  IF others IS NOT NULL THEN
    RAISE EXCEPTION 'More sistic rows that can be abroad: %. Look at their pages. Add them to the list and to the count, or leave them out of this gate if they are in Singapore. Aborting.', others;
  END IF;
END $$;

-- What this run changes: 16 rows the first time, none the second.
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

-- Verification: expect 16 rows, each `cancelled` and `active` before.
SELECT e.source_id, e.title, b.status AS was, e.status
FROM events e JOIN events_backup_20261225_sistic_overseas b USING (id)
ORDER BY e.source_id;

-- Rollback. The scraper writes to none of these rows, so only the status is put back:
--   UPDATE events e SET status = b.status
--   FROM events_backup_20261225_sistic_overseas b WHERE e.id = b.id;
--
-- Drop the snapshot once satisfied:
--   DROP TABLE events_backup_20261225_sistic_overseas;
