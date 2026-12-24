-- Correct one guessed category answer and delete one stray one (#790).
--
-- What went wrong: "KB Spring RN - Tue and Fri" is a karaoke session, twice a
-- week. Some sessions are listed without a description, and then neither the
-- title nor the text says karaoke. DeepSeek had to guess: on 2026-11-07 it said
-- `others` about one session and `sports` about the next one, three minutes
-- later. An answer is shared by title for 365 days and the newest row is the one
-- that is read, so every later session without a description became `sports`,
-- and so will the next ones until 2027-11-07.
--
-- The second row has the id "x0". No event has that id. Its answer `others`
-- would go to the next event with the title key
-- "punggol marina rn mid autumn estate party", whose real answer is `workshops`.
--
-- Measured on a copy of production, 2026-12-23: 4,791 answers, one changed, one
-- deleted.
--   Not changed: the older `others` row of the same karaoke key. It is the own
--                answer of the session of 10 November and is never shared.
--   Not changed: the 10 sessions stored as `sports` and the one as `others`. All
--                are over, the last on 2026-12-22, and no scrape reads them again.
--
-- WHEN: any time, on the old code or the new. The next scrape uses it.
-- Running it twice changes nothing more: each statement names its row by the key
-- and by the wrong value.

BEGIN;

CREATE TABLE IF NOT EXISTS deepseek_category_cache_backup_20261224_karaoke AS
SELECT * FROM deepseek_category_cache WHERE false;
ALTER TABLE deepseek_category_cache_backup_20261224_karaoke ENABLE ROW LEVEL SECURITY;

INSERT INTO deepseek_category_cache_backup_20261224_karaoke
SELECT * FROM deepseek_category_cache c
WHERE source = 'onepa'
  AND ((title_key = 'kb spring rn tue and fri' AND categories = ARRAY['sports'])
    OR (source_id = 'x0' AND title_key = 'punggol marina rn mid autumn estate party'
        AND categories = ARRAY['others']
        AND NOT EXISTS (
          SELECT 1 FROM events e WHERE e.source = c.source AND e.source_id = c.source_id
        )));

-- Safety gate: two rows on the first run, none on a second one.
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM deepseek_category_cache c
  JOIN deepseek_category_cache_backup_20261224_karaoke b USING (source, source_id)
  WHERE c.categories = b.categories;
  IF n NOT IN (0, 2) THEN
    RAISE EXCEPTION 'Expected 2 answers to correct, found %. Aborting.', n;
  END IF;
END $$;

UPDATE deepseek_category_cache c SET categories = ARRAY['music']
FROM deepseek_category_cache_backup_20261224_karaoke b
WHERE c.source = b.source AND c.source_id = b.source_id
  AND c.title_key = 'kb spring rn tue and fri' AND c.categories = ARRAY['sports'];

DELETE FROM deepseek_category_cache c
USING deepseek_category_cache_backup_20261224_karaoke b
WHERE c.source = b.source AND c.source_id = b.source_id
  AND c.source_id = 'x0' AND c.categories = ARRAY['others'];

COMMIT;

-- Verification: expect three rows. `music` stands above `others` for the karaoke
-- key, because the newest row is the one that is shared. The other key has only
-- `workshops`, and no row has the id "x0".
SELECT title_key, source_id, categories, created_at
FROM deepseek_category_cache
WHERE source = 'onepa'
  AND (source_id = 'x0'
       OR title_key IN ('kb spring rn tue and fri', 'punggol marina rn mid autumn estate party'))
ORDER BY title_key, created_at DESC;

-- Rollback:
--   UPDATE deepseek_category_cache c SET categories = b.categories
--   FROM deepseek_category_cache_backup_20261224_karaoke b
--   WHERE c.source = b.source AND c.source_id = b.source_id;
--   INSERT INTO deepseek_category_cache
--   SELECT * FROM deepseek_category_cache_backup_20261224_karaoke WHERE source_id = 'x0'
--   ON CONFLICT (source, source_id) DO NOTHING;
--
-- Drop the snapshot once satisfied:
--   DROP TABLE deepseek_category_cache_backup_20261224_karaoke;
