-- F6: atomic occurrence replacement.
--
-- upsertOccurrences() previously ran DELETE (all of an event's occurrences)
-- then INSERT (the new set) as two independent PostgREST round-trips. A
-- failure between them — process crash, network timeout, or an INSERT error —
-- left the event with ZERO occurrence rows. Because getEvents surfaces
-- recurring events ONLY via event_occurrences, such an event silently vanished
-- from the site until the next successful scrape (up to 24h for slow-group
-- sources).
--
-- This function performs the delete + insert inside a single transaction
-- (plpgsql function bodies are atomic), so the intermediate zero-row state is
-- never observable. Passing an empty p_rows clears the event's occurrences,
-- matching the previous "no occurrences => remove them" behaviour.
--
-- p_rows shape: [{ "date": "YYYY-MM-DD", "start_time": "HH:MM"|null,
--                  "end_time": "HH:MM"|null }, ...]
-- The row-level event_id (if present) is ignored; p_event_id is authoritative.

create or replace function public.replace_event_occurrences(
  p_event_id uuid,
  p_rows jsonb
)
returns void
language plpgsql
as $$
begin
  delete from public.event_occurrences where event_id = p_event_id;

  if p_rows is not null and jsonb_array_length(p_rows) > 0 then
    insert into public.event_occurrences (event_id, date, start_time, end_time)
    select
      p_event_id,
      (r->>'date')::date,
      (r->>'start_time')::time,
      (r->>'end_time')::time
    from jsonb_array_elements(p_rows) as r;
  end if;
end;
$$;

-- This is a write path (delete + insert on event_occurrences). Only the
-- scraper's service_role should call it; the anon web key must not.
revoke execute on function public.replace_event_occurrences(uuid, jsonb) from public;
grant execute on function public.replace_event_occurrences(uuid, jsonb) to service_role;
