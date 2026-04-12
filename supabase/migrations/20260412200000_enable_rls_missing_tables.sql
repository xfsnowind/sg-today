-- Enable RLS on tables flagged by Supabase security advisor

-- date_format_rules: read by anon (web app rule engine), written by service_role (scraper/admin)
alter table date_format_rules enable row level security;
create policy "Public read date_format_rules" on date_format_rules for select using (true);
create policy "Service write date_format_rules" on date_format_rules for all using (auth.role() = 'service_role');

-- Note: spatial_ref_sys is a PostGIS extension-owned system table.
-- RLS cannot be enabled on it (not owned by the DB user) — the Supabase advisor warning is a known false positive.
