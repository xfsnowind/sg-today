-- Backfill `deepseek_date_cache.created_at` from `last_hit_at` (2026-08-10).
--
-- Why: `putCachedDeepSeekDate` upserted without setting `created_at`. A column
-- default is only evaluated on INSERT, so a conflicting upsert took the UPDATE
-- branch and kept the first-ever timestamp forever. Reads expire on
-- `created_at`, so an expired row could never be revived however often DeepSeek
-- re-answered it.
--
-- Measured before running (predicate replayed against prod): 101 rows total, 88
-- expired past the 30-day TTL. 99 rows have `last_hit_at` newer than
-- `created_at` by >1 minute -- direct proof the row was re-written while the
-- clock stayed frozen. Live rows go 13 -> 27; the rest stay expired because
-- their last real answer is itself older than the TTL, which is correct.
--
-- `last_hit_at` is the honest "when did we last have this answer" signal: it is
-- set on every put AND bumped on every read hit. Using it as the new
-- `created_at` cannot make a row look FRESHER than its last real answer.
--
-- The code fix is committed alongside this file, so new writes keep the clock
-- correct without the backfill. This only recovers answers already paid for.

BEGIN;

-- Snapshot only the rows about to change, so a rollback needs no full-table copy.
CREATE TABLE IF NOT EXISTS deepseek_date_cache_backup_20260810 AS
SELECT * FROM deepseek_date_cache WHERE false;
-- A new table in `public` is open to the site's public key until RLS is on.
ALTER TABLE deepseek_date_cache_backup_20260810 ENABLE ROW LEVEL SECURITY;

INSERT INTO deepseek_date_cache_backup_20260810
SELECT * FROM deepseek_date_cache
WHERE last_hit_at > created_at + interval '1 minute';

-- Safety gate: abort if the population drifted far from what was measured.
DO $$
DECLARE n integer;
BEGIN
  SELECT count(*) INTO n FROM deepseek_date_cache
  WHERE last_hit_at > created_at + interval '1 minute';
  IF n NOT BETWEEN 70 AND 130 THEN
    RAISE EXCEPTION 'Expected ~99 re-written rows, found %. Aborting.', n;
  END IF;
END $$;

UPDATE deepseek_date_cache
SET created_at = last_hit_at
WHERE last_hit_at > created_at + interval '1 minute';

COMMIT;

-- Verification: expect 27 rows inside the 30-day TTL (was 13), 101 total.
SELECT
  count(*)                                                        AS total,
  count(*) FILTER (WHERE created_at >= now() - interval '30 days') AS live,
  count(*) FILTER (WHERE created_at <  now() - interval '30 days') AS expired
FROM deepseek_date_cache;

SELECT source,
       count(*) FILTER (WHERE created_at >= now() - interval '30 days') AS live
FROM deepseek_date_cache
GROUP BY source ORDER BY live DESC;

-- Rollback, if ever needed:
--   UPDATE deepseek_date_cache d
--   SET created_at = b.created_at
--   FROM deepseek_date_cache_backup_20260810 b
--   WHERE d.source = b.source AND d.raw_text_hash = b.raw_text_hash;
--
-- Drop the snapshot once satisfied:
--   DROP TABLE deepseek_date_cache_backup_20260810;
