-- Enable RLS on tables flagged by Supabase security advisor

-- date_format_rules: read by anon (web app rule engine), written by service_role (scraper/admin)
alter table date_format_rules enable row level security;
create policy "Public read date_format_rules" on date_format_rules for select using (true);
create policy "Service write date_format_rules" on date_format_rules for all using (auth.role() = 'service_role');

-- spatial_ref_sys: PostGIS reference table, read-only for all roles
alter table spatial_ref_sys enable row level security;
create policy "Public read spatial_ref_sys" on spatial_ref_sys for select using (true);
