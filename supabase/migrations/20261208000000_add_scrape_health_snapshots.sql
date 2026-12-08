-- One row per scrape: the warning signals the digest reported
-- (apps/scraper/src/lib/health-history.ts).
--
-- The digest lists each run's fetch failures and structure warnings, but
-- scraper_runs records neither, so it could not say how long a warning had
-- been running or what changed since the last run. On 2026-12-08 the same
-- esplanade 404s and luma truncations had arrived every morning, and a fresh
-- break would have read exactly like them. The next run reads the last 90 days
-- of rows to mark each line NEW or "N days running", diff its urls, and name
-- the warnings that cleared.
--
-- Additive and safe to apply at any time: until it exists, the read and the
-- write fail, the digest says "Warning history could not be read", and the
-- warnings themselves render as before. Written and read with the service
-- role only; RLS on with no policies keeps it out of the anon key's reach.
-- About one small row a day, so no retention job.
create table if not exists scrape_health_snapshots (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  -- [{ key, label, source, urls? }] — see HealthSignal in health-history.ts.
  signals jsonb not null
);

create index if not exists idx_scrape_health_snapshots_created_at
  on scrape_health_snapshots (created_at);

alter table scrape_health_snapshots enable row level security;
