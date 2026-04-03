create extension if not exists postgis;

create table venues (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  address text,
  area text,
  location geography(Point, 4326),
  website text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create index idx_venues_area on venues (area);

create table events (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text,
  language text not null default 'en',
  start_time timestamptz not null,
  end_time timestamptz,
  venue_id uuid references venues(id),
  category text[] not null default '{}',
  price_min decimal,
  price_max decimal,
  currency text not null default 'SGD',
  is_free boolean not null default false,
  is_sold_out boolean not null default false,
  ticket_url text,
  image_url text,
  source text not null,
  source_id text not null,
  source_url text,
  status text not null default 'active',
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  unique (source, source_id)
);
create index idx_events_start_time on events (start_time);
create index idx_events_category on events using gin (category);
create index idx_events_source on events (source);
create index idx_events_status on events (status);
create index idx_events_is_free on events (is_free);
create index idx_events_search on events using gin (
  to_tsvector('english', coalesce(title, '') || ' ' || coalesce(description, ''))
);

create table categories (
  id text primary key,
  label text not null,
  icon text not null,
  sort_order int not null default 0,
  is_active boolean not null default true
);
insert into categories (id, label, icon, sort_order) values
  ('music', 'Music & Nightlife', '🎵', 1),
  ('arts', 'Arts & Culture', '🎨', 2),
  ('food', 'Food & Drink', '🍜', 3),
  ('sports', 'Sports & Fitness', '⚽', 4),
  ('family', 'Family & Kids', '👨‍👩‍👧', 5),
  ('free', 'Free Events', '🆓', 6),
  ('workshops', 'Workshops & Classes', '🎓', 7);

create table scraper_runs (
  id uuid primary key default gen_random_uuid(),
  source text not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  events_found int not null default 0,
  events_created int not null default 0,
  events_updated int not null default 0,
  status text not null default 'running',
  error_message text
);
create index idx_scraper_runs_source on scraper_runs (source);

create or replace function update_updated_at()
returns trigger as $$ begin new.updated_at = now(); return new; end; $$ language plpgsql;

create trigger events_updated_at before update on events for each row execute function update_updated_at();
create trigger venues_updated_at before update on venues for each row execute function update_updated_at();

alter table events enable row level security;
alter table venues enable row level security;
alter table categories enable row level security;
alter table scraper_runs enable row level security;

create policy "Public read events" on events for select using (true);
create policy "Public read venues" on venues for select using (true);
create policy "Public read categories" on categories for select using (true);
create policy "Service write events" on events for all using (auth.role() = 'service_role');
create policy "Service write venues" on venues for all using (auth.role() = 'service_role');
create policy "Service write scraper_runs" on scraper_runs for all using (auth.role() = 'service_role');
