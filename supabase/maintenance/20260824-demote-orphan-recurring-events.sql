-- Demote `is_recurring` events that have NO occurrence rows (2026-08-24).
--
-- WHY THEY ARE INVISIBLE. `getEvents` is a dual-path query: Query 1 selects
-- `is_recurring = false` rows, and Query 2 renders recurring events FROM
-- `event_occurrences`. A row flagged `is_recurring = true` with zero occurrence
-- rows therefore appears in NEITHER path -- it is unreachable on the site even
-- though its own start_time/end_time are perfectly good. Confirmed against
-- production: a live search for "National Stadium Experience" returns
-- "No events match this view right now."
--
-- HOW THEY GET THERE. `shouldGenerateOccurrences` sets the flag from the raw
-- text (e.g. any span > 14 days, or literal "Multiple dates"), but
-- MATERIALISING the per-day rows is a separate step that can legitimately yield
-- nothing: `parseOccurrenceText` fails on the prose and the DeepSeek
-- single-occurrence backstop declines -- correctly, since "Multiple dates"
-- cannot be reduced to one day. Nothing reconciled the flag with reality
-- afterwards, so the event silently dropped off the site.
--
-- The code-side guard now lives in `lib/occurrences/persist-occurrences.ts`
-- (`demoteOrphanRecurring`), which demotes such an event at the end of each
-- scrape. This file repairs the rows that accumulated before that shipped --
-- without it they would stay hidden until their source next re-scrapes them,
-- and a row whose source has stopped listing it would stay hidden forever.
--
-- WHY DEMOTE RATHER THAN DELETE OR BACKFILL OCCURRENCES. Losing the per-day
-- breakdown is a strictly smaller fault than the event not existing; the date
-- range is real data either way. Synthesising occurrences would be worse: for
-- "Multiple dates" we do not know which days are real, and inventing a daily
-- series would advertise sessions that do not happen.
--
-- VERIFIED AGAINST PRODUCTION BEFORE WRITING THIS. Two independent methods
-- (a full paginated join over all 6,679 occurrence rows, and a per-row exact
-- count for each of the 355 active recurring events) both return the same
-- three rows:
--
--   sportshub  "National Stadium Experience"           raw="Multiple dates"
--   sistic     "Orchids & Our Heritage: A Singapore..."  raw="Sat, 09 May - Sun, 17 May 2026"
--   esplanade  "Legally Blonde - The Musical"          raw="2026-07-29T12:00:00.000Z"
--
-- All three carry a start_time, so all three are safely demotable.
--
-- NOTE ON COUNTING THIS YOURSELF: do not audit it with a client-side
-- `.in(event_id, ...)` batch lookup. PostgREST clamps every response at
-- `db-max-rows` (1000), so a truncated occurrence page makes events that DO
-- have occurrences look like orphans -- that mistake produced a phantom count
-- of 139 before the numbers were re-derived. The SQL below runs server-side and
-- is not subject to that clamp.

BEGIN;

-- Guard: `start_time IS NOT NULL` because Query 1 orders and renders by
-- start_time. Demoting a dateless row would trade an invisible event for a
-- broken one; those stay flagged and surface via admin review instead.
UPDATE events e
SET is_recurring = false
WHERE e.is_recurring = true
  AND e.start_time IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM event_occurrences o WHERE o.event_id = e.id
  );

-- Expected: UPDATE 3. Investigate before COMMIT if the count is materially
-- different -- a large number means occurrence generation is broken for a whole
-- source, which needs fixing at the source rather than papering over here.
--
-- Sanity check (should return 0 rows after the UPDATE):
--   SELECT e.source, e.title
--   FROM events e
--   WHERE e.is_recurring
--     AND e.start_time IS NOT NULL
--     AND NOT EXISTS (SELECT 1 FROM event_occurrences o WHERE o.event_id = e.id);

COMMIT;
