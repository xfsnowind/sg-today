-- Give the sportshub rows that hold the price of ENHYPEN their own price (#836).
--
-- What went wrong: every event page of thekallang.com.sg ends with cards of
-- three other events. The scraper read the price from the whole page. In
-- December 2026 one card was the ENHYPEN concert, "priced from $168 to $388",
-- and every listed show was stored at 168 to 388.
--
-- The fixed code writes each show that is still listed again, with the price of
-- its own page or with none. It never reads a show that has left the listing, so
-- such a row keeps the wrong price for good. This script is for those rows.
--
-- Measured on a copy of production, 2026-12-23: of 107 sportshub rows, 24 hold
-- 168 to 388. One is ENHYPEN's own and right. The other 23 are below.
-- "BTS World Tour" had left the listing by 2026-12-25.
--
-- Where the prices are from: what the fixed code reads on the page of each show
-- as it was on 2026-12-25, and for BTS on the page of August 2026
-- (`tests/fixtures/kallang/bts-detail.html`). NULL: the page names no price.
-- "Fan Swap Zone" is free by its card in the listing.
--
-- WHEN: any time after the first scrape with the fixed code, which goes live
-- when `refactor/integration` is merged into `main`. Before that the old code
-- would write 168 to 388 again.
--
-- Running it twice changes nothing more: only a row at 168 to 388 is changed.

BEGIN;

CREATE TEMP TABLE own_price (source_id text PRIMARY KEY, price_min numeric, price_max numeric, is_free boolean)
ON COMMIT DROP;
INSERT INTO own_price VALUES
  ('2026-2027-doh-kyung-soo-concert-tour-day-off-in-singapore', 238, 328, false),
  ('BOYNEXTDOOR-TOUR--KNOCK-ON-VOL-2-IN-SINGAPORE', 188, 328, false),
  ('Bruno-Mars-The-Romantic-Tour-in-Singapore', 148, 148, false),
  ('beabadoobee-the-powerlines-tour-in-singapore', NULL, NULL, false),
  ('bts-world-tour--arirang--in-singapore', 148, 388, false),
  ('cheers-to-2027', NULL, NULL, false),
  ('disney-on-ice-presents-lets-dance', NULL, NULL, false),
  ('hsbc-svns-singapore', 28, 1200, false),
  ('jay-chou--carnival---world-tour-2027-in-singapore', 238, 398, false),
  ('katseye-the-wildworld-tour', NULL, NULL, false),
  ('kenshi-yonezu-ghost-world-tour-in-singapore-2026', NULL, NULL, false),
  ('kwm-fan-swap-zone', NULL, NULL, true),
  ('legacy-bumantara-dato-sri-siti-nurhaliza', 98, 338, false),
  ('maroon-5-asia-2027', NULL, NULL, false),
  ('singapore-smash-2027', NULL, NULL, false),
  ('stray-kids-world-tour-run-it-singapore', 168, 378, false),
  ('the-kallang-countdown', NULL, NULL, false),
  ('the-kallang-countdown-concert', 28, 38, false),
  ('the-kallang-countdown-draws', NULL, NULL, false),
  ('the-kallang-waterfront', 240, 1080, false),
  ('the-script--man-in-the-arena--tour', 118, 288, false),
  ('westlife-25--the-anniversary-world-tour', 138, 328, false),
  ('yoasobi-asia-10-city-dome-and-stadium-tour-2026-2027', 108, 498, false);

-- Safety gate: the 23 rows are there, and no show listed since holds that price.
DO $$
DECLARE n int; others text;
BEGIN
  SELECT count(*) INTO n FROM events JOIN own_price USING (source_id) WHERE source = 'sportshub';
  IF n <> 23 THEN
    RAISE EXCEPTION 'Expected the 23 sportshub rows of the list, found %. Aborting.', n;
  END IF;
  SELECT string_agg(source_id, ', ') INTO others FROM events
  WHERE source = 'sportshub' AND price_min = 168 AND price_max = 388
    AND source_id <> '2027-enhypen-world-tour-blood-saga-in-singapore'
    AND source_id NOT IN (SELECT source_id FROM own_price);
  IF others IS NOT NULL THEN
    RAISE EXCEPTION 'More sportshub rows are at 168 to 388: %. Read the price on their pages and add them to the list, or leave them out of this gate if it is their own. Aborting.', others;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS events_backup_20261225_sportshub_price AS
SELECT * FROM events WHERE false;
-- A new table in `public` is open to the site's public key until RLS is on.
ALTER TABLE events_backup_20261225_sportshub_price ENABLE ROW LEVEL SECURITY;

INSERT INTO events_backup_20261225_sportshub_price
SELECT events.* FROM events JOIN own_price USING (source_id)
WHERE source = 'sportshub' AND events.price_min = 168 AND events.price_max = 388;

UPDATE events e
SET price_min = o.price_min, price_max = o.price_max, is_free = o.is_free
FROM own_price o
WHERE e.source = 'sportshub' AND e.source_id = o.source_id
  AND e.price_min = 168 AND e.price_max = 388;

COMMIT;

-- Verification: expect one row, 2027-enhypen-world-tour-blood-saga-in-singapore.
SELECT source_id, title, status, start_time, price_min, price_max
FROM events
WHERE source = 'sportshub' AND price_min = 168 AND price_max = 388;

-- What was changed, and from which price: 1 row (BTS) when all the other shows
-- were still listed at the first scrape with the fixed code, more when some had left.
SELECT e.source_id, b.price_min AS was_min, b.price_max AS was_max, e.price_min, e.price_max, e.is_free
FROM events e JOIN events_backup_20261225_sportshub_price b USING (id)
ORDER BY e.source_id;

-- Rollback:
--   UPDATE events e SET price_min = b.price_min, price_max = b.price_max, is_free = b.is_free
--   FROM events_backup_20261225_sportshub_price b WHERE e.id = b.id;
--
-- Drop the snapshot once satisfied:
--   DROP TABLE events_backup_20261225_sportshub_price;
