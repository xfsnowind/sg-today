-- Widen the event_occurrences uniqueness constraint to include start_time so
-- multi-show days (e.g. SISTIC's "Chinese Penjing in Singapore" with both
-- 09:30 and 15:00 sessions on the same Saturday) no longer collide on a bulk
-- INSERT. The previous UNIQUE(event_id, date) caused upsertOccurrences to
-- DELETE rows then fail the bulk INSERT with a 23505 constraint violation,
-- leaving zero occurrences (occurrence_empty in the 2026-05-01 audit).

ALTER TABLE event_occurrences
  DROP CONSTRAINT IF EXISTS event_occurrences_event_id_date_key;

ALTER TABLE event_occurrences
  ADD CONSTRAINT event_occurrences_event_id_date_start_time_key
  UNIQUE (event_id, date, start_time);
