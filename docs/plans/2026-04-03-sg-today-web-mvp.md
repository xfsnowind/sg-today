# SG Today Web MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship a working event discovery website for Singapore with real data from 15 sources (~1000 events), deployed on Cloudflare Pages.

**Status:** In progress — Web app running locally with 11 automated scrapers + 4 agent-browser sources (~1000 events). Remaining: Cloudflare deployment, GA4 setup, mobile app, additional data sources.

**Architecture:** Turborepo monorepo (pnpm) with a Next.js 15 web app, a Node.js scraper worker, and shared packages (types, supabase-client, analytics). Supabase provides PostgreSQL + PostGIS + REST API. Scrapers run on cron, writing events to Supabase. The web app reads from Supabase and renders a horizontal card layout with category/date filtering, search, and time-priority sections.

**Tech Stack:** Next.js 15, TypeScript, Supabase, Turborepo, pnpm, Tailwind CSS v4, oxlint, GA4 (pending), Cloudflare Pages (pending)

**Design Spec:** `docs/specs/2026-04-03-sg-today-design.md`
**Data Quality Rules:** `docs/data-quality-rules.md`

---

## File Structure

```
sg-today/
├── turbo.json
├── package.json
├── .gitignore
├── .env.example
├── packages/
│   ├── types/
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   └── src/
│   │       ├── event.ts
│   │       └── index.ts
│   ├── supabase-client/
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   └── src/
│   │       ├── client.ts
│   │       ├── events.ts
│   │       └── index.ts
│   └── analytics/
│       ├── package.json
│       ├── tsconfig.json
│       └── src/
│           ├── tracker.ts
│           ├── ga4.ts
│           └── index.ts
├── apps/
│   ├── web/
│   │   ├── package.json
│   │   ├── next.config.ts
│   │   ├── postcss.config.mjs
│   │   ├── tsconfig.json
│   │   ├── app/
│   │   │   ├── layout.tsx
│   │   │   ├── page.tsx
│   │   │   └── globals.css
│   │   ├── components/
│   │   │   ├── nav.tsx
│   │   │   ├── search-bar.tsx
│   │   │   ├── date-pills.tsx
│   │   │   ├── category-tabs.tsx
│   │   │   ├── event-card.tsx
│   │   │   ├── event-grid.tsx
│   │   │   ├── time-section.tsx
│   │   │   ├── load-more.tsx
│   │   │   ├── ga4-script.tsx
│   │   │   ├── scroll-to-top.tsx
│   │   │   ├── mobile-filters.tsx
│   │   │   ├── report-modal.tsx
│   │   │   ├── open-today.tsx
│   │   │   ├── json-ld.tsx
│   │   │   └── footer.tsx
│   │   ├── e2e/
│   │   │   ├── test1-morning-audit.spec.ts
│   │   │   ├── test2-evening-audit.spec.ts
│   │   │   ├── test3-filters-search-modal.spec.ts
│   │   │   ├── test4-mobile.spec.ts
│   │   │   └── test5-ssg-routes.spec.ts
│   │   ├── playwright.config.ts
│   │   └── lib/
│   │       └── supabase-server.ts
│   └── scraper/
│       ├── package.json
│       ├── tsconfig.json
│       ├── src/
│       │   ├── index.ts
│       │   ├── runner.ts
│       │   ├── lib/
│       │   │   ├── supabase.ts
│       │   │   ├── upsert.ts
│       │   │   └── categorize.ts
│       │   └── sources/
│       │       ├── eventbrite.ts
│       │       ├── stb.ts
│       │       ├── reddit.ts
│       │       └── meetup.ts
│       └── tests/
│           └── categorize.test.ts
└── supabase/
    └── migrations/
        └── 20260403000000_initial_schema.sql
```

---

### Task 1: Initialize Monorepo

**Files:**

- Create: `sg-today/package.json`
- Create: `sg-today/turbo.json`
- Create: `sg-today/.gitignore`
- Create: `sg-today/.env.example`

- [ ] **Step 1: Create project directory and init git**

```bash
mkdir -p /Users/huili/Projects/sg-today
cd /Users/huili/Projects/sg-today
git init
```

- [ ] **Step 2: Create root package.json**

```json
{
  "name": "sg-today",
  "private": true,
  "workspaces": ["apps/*", "packages/*"],
  "scripts": {
    "dev": "turbo dev",
    "build": "turbo build",
    "lint": "turbo lint",
    "test": "turbo test"
  },
  "devDependencies": {
    "turbo": "^2",
    "typescript": "^5"
  },
  "packageManager": "npm@10.0.0"
}
```

- [ ] **Step 3: Create turbo.json**

```json
{
  "$schema": "https://turbo.build/schema.json",
  "tasks": {
    "build": { "dependsOn": ["^build"], "outputs": [".next/**", "dist/**"] },
    "dev": { "cache": false, "persistent": true },
    "lint": {},
    "test": {}
  }
}
```

- [ ] **Step 4: Create .gitignore**

```
node_modules/
.next/
dist/
.env
.env.local
.turbo/
*.log
.DS_Store
.superpowers/
```

- [ ] **Step 5: Create .env.example**

```
NEXT_PUBLIC_SUPABASE_URL=https://xxx.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=xxx
SUPABASE_SERVICE_ROLE_KEY=xxx
EVENTBRITE_API_KEY=xxx
STB_TIH_API_KEY=xxx
NEXT_PUBLIC_GA4_MEASUREMENT_ID=G-XXXXXXXXXX
```

- [ ] **Step 6: Install and commit**

```bash
npm install
git add -A
git commit -m "chore: initialize turborepo monorepo"
```

---

### Task 2: Shared Types Package

**Files:**

- Create: `packages/types/package.json`
- Create: `packages/types/tsconfig.json`
- Create: `packages/types/src/event.ts`
- Create: `packages/types/src/index.ts`

- [ ] **Step 1: Create package.json**

```json
{
  "name": "@sg-today/types",
  "version": "0.0.1",
  "private": true,
  "main": "./src/index.ts",
  "types": "./src/index.ts",
  "scripts": { "lint": "tsc --noEmit" },
  "devDependencies": { "typescript": "^5" }
}
```

- [ ] **Step 2: Create tsconfig.json**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "declaration": true,
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true
  },
  "include": ["src"]
}
```

- [ ] **Step 3: Create src/event.ts with all types**

```typescript
export interface Event {
  id: string;
  title: string;
  description: string | null;
  language: string;
  start_time: string;
  end_time: string | null;
  venue_id: string | null;
  category: string[];
  price_min: number | null;
  price_max: number | null;
  currency: string;
  is_free: boolean;
  is_sold_out: boolean;
  ticket_url: string | null;
  image_url: string | null;
  source: string;
  source_id: string;
  source_url: string | null;
  status: "active" | "cancelled" | "postponed";
  created_at: string;
  updated_at: string;
  venue?: Venue | null;
}

export interface Venue {
  id: string;
  name: string;
  address: string | null;
  area: string | null;
  location: unknown | null;
  website: string | null;
}

export interface Category {
  id: string;
  label: string;
  icon: string;
  sort_order: number;
  is_active: boolean;
}

export interface ScraperRun {
  id: string;
  source: string;
  started_at: string;
  finished_at: string | null;
  events_found: number;
  events_created: number;
  events_updated: number;
  status: "success" | "failed" | "partial";
  error_message: string | null;
}

export type DateFilter = "today" | "tomorrow" | "weekend" | "week";

export interface EventFilters {
  category?: string;
  date?: DateFilter;
  search?: string;
  offset?: number;
  limit?: number;
}

export interface EventInsert {
  title: string;
  description?: string | null;
  language?: string;
  start_time: string;
  end_time?: string | null;
  venue_id?: string | null;
  category: string[];
  price_min?: number | null;
  price_max?: number | null;
  currency?: string;
  is_free: boolean;
  is_sold_out?: boolean;
  ticket_url?: string | null;
  image_url?: string | null;
  source: string;
  source_id: string;
  source_url?: string | null;
  status?: string;
}

export interface VenueInsert {
  name: string;
  address?: string | null;
  area?: string | null;
  website?: string | null;
}

export const CATEGORIES = [
  { id: "all", label: "All", icon: "✦" },
  { id: "music", label: "Music & Nightlife", icon: "🎵" },
  { id: "arts", label: "Arts & Culture", icon: "🎨" },
  { id: "food", label: "Food & Drink", icon: "🍜" },
  { id: "sports", label: "Sports & Fitness", icon: "⚽" },
  { id: "family", label: "Family & Kids", icon: "👨‍👩‍👧" },
  { id: "free", label: "Free Events", icon: "🆓" },
  { id: "workshops", label: "Workshops & Classes", icon: "🎓" },
] as const;

export const TIME_SECTIONS = [
  { id: "morning", label: "Early Birds", icon: "🌅", startHour: 0, endHour: 12 },
  { id: "afternoon", label: "Afternoon Plans", icon: "☀️", startHour: 12, endHour: 18 },
  { id: "evening", label: "After Dark", icon: "🌙", startHour: 18, endHour: 24 },
] as const;

export const CATEGORY_GRADIENTS: Record<string, [string, string]> = {
  music: ["#f0e8ff", "#e8f0ff"],
  food: ["#fff5e0", "#fff0e0"],
  sports: ["#e0fff5", "#e0f5ff"],
  arts: ["#e0f0ff", "#ece0ff"],
  workshops: ["#fff0e0", "#fff5e0"],
  family: ["#ffe8f0", "#ffe0e8"],
  free: ["#e0fff5", "#e8fff0"],
};
```

- [ ] **Step 4: Create src/index.ts**

```typescript
export * from "./event";
```

- [ ] **Step 5: Commit**

```bash
git add packages/types
git commit -m "feat: add shared types package"
```

---

### Task 3: Supabase Database Schema

**Files:**

- Create: `supabase/migrations/20260403000000_initial_schema.sql`

- [ ] **Step 1: Create migration file**

```sql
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
```

- [ ] **Step 2: Create Supabase project and apply migration**

```bash
npx supabase init
npx supabase link --project-ref YOUR_PROJECT_REF
npx supabase db push
```

- [ ] **Step 3: Copy credentials to .env and commit**

```bash
git add supabase/
git commit -m "feat: add database schema with events, venues, categories"
```

---

### Task 4: Supabase Client Package

**Files:**

- Create: `packages/supabase-client/package.json`
- Create: `packages/supabase-client/tsconfig.json`
- Create: `packages/supabase-client/src/client.ts`
- Create: `packages/supabase-client/src/events.ts`
- Create: `packages/supabase-client/src/index.ts`

- [ ] **Step 1: Create package.json**

```json
{
  "name": "@sg-today/supabase-client",
  "version": "0.0.1",
  "private": true,
  "main": "./src/index.ts",
  "types": "./src/index.ts",
  "dependencies": { "@supabase/supabase-js": "^2" },
  "devDependencies": { "@sg-today/types": "*", "typescript": "^5" }
}
```

- [ ] **Step 2: Create src/client.ts**

```typescript
import { createClient as createSupabaseClient } from "@supabase/supabase-js";

export function createClient(url: string, key: string) {
  return createSupabaseClient(url, key);
}

export function createServiceClient(url: string, serviceKey: string) {
  return createSupabaseClient(url, serviceKey, { auth: { persistSession: false } });
}
```

- [ ] **Step 3: Create src/events.ts**

```typescript
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Event, EventFilters } from "@sg-today/types";

function getDateRange(filter: string): { start: string; end: string } {
  const now = new Date();
  const sg = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Singapore" }));
  const sod = new Date(sg);
  sod.setHours(0, 0, 0, 0);

  switch (filter) {
    case "today": {
      const e = new Date(sod);
      e.setDate(e.getDate() + 1);
      return { start: sod.toISOString(), end: e.toISOString() };
    }
    case "tomorrow": {
      const s = new Date(sod);
      s.setDate(s.getDate() + 1);
      const e = new Date(s);
      e.setDate(e.getDate() + 1);
      return { start: s.toISOString(), end: e.toISOString() };
    }
    case "weekend": {
      const dow = sg.getDay();
      const d = dow === 0 ? -1 : 6 - dow;
      const sat = new Date(sod);
      sat.setDate(sat.getDate() + d);
      const mon = new Date(sat);
      mon.setDate(mon.getDate() + 2);
      return { start: sat.toISOString(), end: mon.toISOString() };
    }
    case "week": {
      const e = new Date(sod);
      e.setDate(e.getDate() + 7);
      return { start: sod.toISOString(), end: e.toISOString() };
    }
    default:
      return getDateRange("today");
  }
}

export async function getEvents(
  client: SupabaseClient,
  filters: EventFilters = {},
): Promise<{ data: Event[]; count: number }> {
  const { category, date = "today", search, offset = 0, limit = 30 } = filters;
  const { start, end } = getDateRange(date);

  let query = client
    .from("events")
    .select("*, venue:venues(*)", { count: "exact" })
    .eq("status", "active")
    .gte("start_time", start)
    .lt("start_time", end)
    .order("start_time", { ascending: true })
    .range(offset, offset + limit - 1);

  if (category && category !== "all") query = query.contains("category", [category]);
  if (search) query = query.textSearch("title", search, { type: "websearch" });

  const { data, error, count } = await query;
  if (error) throw error;
  return { data: (data ?? []) as Event[], count: count ?? 0 };
}
```

- [ ] **Step 4: Create src/index.ts, tsconfig.json, install, commit**

```typescript
export { createClient, createServiceClient } from "./client";
export { getEvents } from "./events";
```

```bash
npm install
git add packages/supabase-client
git commit -m "feat: add supabase client package with event queries"
```

---

### Task 5: Analytics Package

**Files:**

- Create: `packages/analytics/package.json`
- Create: `packages/analytics/src/tracker.ts`
- Create: `packages/analytics/src/ga4.ts`
- Create: `packages/analytics/src/index.ts`

- [ ] **Step 1: Create tracker.ts (abstraction layer)**

```typescript
export interface AnalyticsProvider {
  trackEvent(name: string, params?: Record<string, unknown>): void;
  trackPageView(url: string): void;
}

let provider: AnalyticsProvider | null = null;

export function setProvider(p: AnalyticsProvider) {
  provider = p;
}
export function trackEvent(name: string, params?: Record<string, unknown>) {
  provider?.trackEvent(name, params);
}
export function trackPageView(url: string) {
  provider?.trackPageView(url);
}
```

- [ ] **Step 2: Create ga4.ts**

```typescript
import type { AnalyticsProvider } from "./tracker";

declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void;
  }
}

export function createGA4Provider(): AnalyticsProvider {
  return {
    trackEvent(name, params) {
      window.gtag?.("event", name, params);
    },
    trackPageView(url) {
      window.gtag?.("event", "page_view", { page_location: url });
    },
  };
}
```

- [ ] **Step 3: Create index.ts, package.json, commit**

```bash
git add packages/analytics
git commit -m "feat: add analytics abstraction package with GA4 provider"
```

---

### Task 6: Next.js App Shell

**Files:**

- Create: `apps/web/package.json`, `next.config.ts`, `tsconfig.json`, `postcss.config.mjs`
- Create: `apps/web/app/globals.css`, `app/layout.tsx`, `app/page.tsx`
- Create: `apps/web/components/ga4-script.tsx`

- [ ] **Step 1: Create package.json**

```json
{
  "name": "@sg-today/web",
  "version": "0.0.1",
  "private": true,
  "scripts": { "dev": "next dev --turbopack", "build": "next build", "start": "next start" },
  "dependencies": {
    "next": "^15",
    "react": "^19",
    "react-dom": "^19",
    "@supabase/supabase-js": "^2",
    "@sg-today/types": "*",
    "@sg-today/supabase-client": "*",
    "@sg-today/analytics": "*"
  },
  "devDependencies": {
    "@types/react": "^19",
    "@types/react-dom": "^19",
    "typescript": "^5",
    "tailwindcss": "^4",
    "@tailwindcss/postcss": "^4",
    "postcss": "^8"
  }
}
```

- [ ] **Step 2: Create globals.css with design tokens**

```css
@import "tailwindcss";

@theme {
  --color-orange: #ff6b35;
  --color-orange-light: #ff8f4a;
  --color-surface: #f5f5f7;
  --color-text-primary: #1a1a1a;
  --color-text-secondary: #6b7280;
  --color-text-muted: #9ca3af;
  --color-border: rgba(0, 0, 0, 0.08);
  --font-display: "Outfit", sans-serif;
  --font-body: "DM Sans", sans-serif;
}
```

- [ ] **Step 3: Create components/ga4-script.tsx (safe GA4 loading)**

```tsx
import Script from "next/script";

export function GA4Script({ measurementId }: { measurementId: string }) {
  return (
    <>
      <Script
        src={`https://www.googletagmanager.com/gtag/js?id=${measurementId}`}
        strategy="afterInteractive"
      />
      <Script id="ga4-init" strategy="afterInteractive">
        {`window.dataLayer = window.dataLayer || [];
          function gtag(){dataLayer.push(arguments);}
          gtag('js', new Date());
          gtag('config', '${measurementId}');`}
      </Script>
    </>
  );
}
```

- [ ] **Step 4: Create app/layout.tsx**

```tsx
import type { Metadata } from "next";
import { GA4Script } from "@/components/ga4-script";
import "./globals.css";

export const metadata: Metadata = {
  title: "SG Today — What's Happening in Singapore",
  description: "Discover events happening today across Singapore",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const ga4Id = process.env.NEXT_PUBLIC_GA4_MEASUREMENT_ID;
  return (
    <html lang="en">
      <head>
        <link
          href="https://fonts.googleapis.com/css2?family=Outfit:wght@400;500;600;700;800;900&family=DM+Sans:wght@400;500;600;700&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="font-[family-name:var(--font-body)] bg-white text-[var(--color-text-primary)]">
        {children}
        {ga4Id && <GA4Script measurementId={ga4Id} />}
      </body>
    </html>
  );
}
```

- [ ] **Step 5: Create placeholder page.tsx, configs, install, verify dev server, commit**

```bash
npm install
cd apps/web && npx next dev --turbopack
# Verify: http://localhost:3000 shows hero headline
git add apps/web
git commit -m "feat: add Next.js app shell with Tailwind and GA4"
```

---

### Task 7: UI Components — Nav, DatePills, CategoryTabs, SearchBar

**Files:**

- Create: `apps/web/components/nav.tsx`
- Create: `apps/web/components/search-bar.tsx`
- Create: `apps/web/components/date-pills.tsx`
- Create: `apps/web/components/category-tabs.tsx`

- [ ] **Step 1: Create nav.tsx**

```tsx
"use client";
import { SearchBar } from "./search-bar";

export function Nav({ onSearch }: { onSearch: (q: string) => void }) {
  return (
    <nav className="sticky top-0 z-50 bg-white/85 backdrop-blur-xl border-b border-[var(--color-border)]">
      <div className="max-w-[1280px] mx-auto px-8 h-[58px] flex items-center justify-between gap-6">
        <div className="font-[family-name:var(--font-display)] font-black text-2xl tracking-tight cursor-pointer">
          <span className="bg-gradient-to-r from-[var(--color-orange)] to-[var(--color-orange-light)] bg-clip-text text-transparent">
            SG
          </span>
          <span className="font-normal text-[var(--color-text-secondary)]">today</span>
        </div>
        <SearchBar onSearch={onSearch} />
      </div>
    </nav>
  );
}
```

- [ ] **Step 2: Create search-bar.tsx with debounce**

```tsx
"use client";
import { useRef, useCallback } from "react";

export function SearchBar({ onSearch }: { onSearch: (q: string) => void }) {
  const timerRef = useRef<ReturnType<typeof setTimeout>>();

  const handleChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => onSearch(e.target.value), 300);
    },
    [onSearch],
  );

  return (
    <div className="flex-1 max-w-[460px] relative hidden sm:block">
      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-[var(--color-text-muted)] pointer-events-none">
        🔍
      </span>
      <input
        type="text"
        onChange={handleChange}
        placeholder="Search events, venues, artists..."
        className="w-full py-2 px-4 pl-9 bg-[var(--color-surface)] border border-[var(--color-border)] rounded-3xl text-sm outline-none focus:border-[var(--color-orange)]/25 focus:ring-2 focus:ring-[var(--color-orange)]/5 transition-all"
      />
    </div>
  );
}
```

- [ ] **Step 3: Create date-pills.tsx**

```tsx
"use client";
import type { DateFilter } from "@sg-today/types";

const OPTS: { value: DateFilter; label: string }[] = [
  { value: "today", label: "Today" },
  { value: "tomorrow", label: "Tomorrow" },
  { value: "weekend", label: "This Weekend" },
  { value: "week", label: "This Week" },
];

export function DatePills({
  selected,
  onSelect,
}: {
  selected: DateFilter;
  onSelect: (d: DateFilter) => void;
}) {
  return (
    <div className="flex gap-2 flex-wrap">
      {OPTS.map((o) => (
        <button
          key={o.value}
          onClick={() => onSelect(o.value)}
          className={`text-sm font-medium px-4 py-1.5 rounded-3xl transition-all ${
            selected === o.value
              ? "bg-gradient-to-r from-[var(--color-orange)] to-[var(--color-orange-light)] text-white shadow-md shadow-[var(--color-orange)]/25"
              : "bg-[var(--color-surface)] text-[var(--color-text-secondary)] border border-[var(--color-border)] hover:text-[var(--color-text-primary)]"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
```

- [ ] **Step 4: Create category-tabs.tsx**

```tsx
"use client";
import { CATEGORIES } from "@sg-today/types";

export function CategoryTabs({
  selected,
  onSelect,
}: {
  selected: string;
  onSelect: (c: string) => void;
}) {
  return (
    <div className="overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      <div className="flex gap-1.5 w-max">
        {CATEGORIES.map((c) => (
          <button
            key={c.id}
            onClick={() => onSelect(c.id)}
            className={`text-sm font-medium px-4 py-1.5 rounded-3xl transition-all whitespace-nowrap flex items-center gap-1.5 ${
              selected === c.id
                ? "bg-[var(--color-text-primary)] text-white font-semibold"
                : "bg-[var(--color-surface)] text-[var(--color-text-secondary)] border border-[var(--color-border)] hover:text-[var(--color-text-primary)]"
            }`}
          >
            <span>{c.icon}</span> {c.label}
          </button>
        ))}
      </div>
    </div>
  );
}
```

- [ ] **Step 5: Commit**

```bash
git add apps/web/components
git commit -m "feat: add nav, search, date pills, category tabs"
```

---

### Task 8: EventCard Component

**Files:**

- Create: `apps/web/components/event-card.tsx`

- [ ] **Step 1: Create event-card.tsx**

Full overlay card with image/gradient fallback, urgency badges, price badges, orange times. See file structure above. Card is 200px fixed height, 12px border-radius, gradient overlay from bottom for text readability. No-image events get pastel gradient + emoji icon.

Key implementation details:

- Urgency badge logic: `is_sold_out` -> "Sold Out", `is_free` -> "Free", `created_at < 24h` -> "New"
- Price display: free/paid/sold-out variants
- Time formatted in SGT with `toLocaleTimeString`
- Image lazy-loaded
- Sold-out cards at 50% opacity

- [ ] **Step 2: Commit**

```bash
git add apps/web/components/event-card.tsx
git commit -m "feat: add EventCard overlay component"
```

---

### Task 9: EventGrid, TimeSections, LoadMore, Footer

**Files:**

- Create: `apps/web/components/event-grid.tsx`
- Create: `apps/web/components/time-section.tsx`
- Create: `apps/web/components/load-more.tsx`
- Create: `apps/web/components/footer.tsx`

- [ ] **Step 1: Create event-grid.tsx** — 5-col grid (3 tablet, 2 mobile)
- [ ] **Step 2: Create time-section.tsx** — Groups events by hour into Morning/Afternoon/Evening
- [ ] **Step 3: Create load-more.tsx** — Orange outline button
- [ ] **Step 4: Create footer.tsx** — Links: About, Submit Event, API, Privacy, Contact
- [ ] **Step 5: Commit**

```bash
git add apps/web/components
git commit -m "feat: add EventGrid, TimeSections, LoadMore, Footer"
```

---

### Task 10: Wire Up Homepage

**Files:**

- Modify: `apps/web/app/page.tsx`

- [ ] **Step 1: Create client-side homepage with state management**

State: `events`, `totalCount`, `date`, `category`, `search`, `offset`, `loading`.
Effects: refetch on date/category/search change. Load more appends.
Renders: Nav -> Hero headline -> DatePills -> CategoryTabs -> TimeSections -> LoadMore -> Footer.

- [ ] **Step 2: Verify dev server renders with empty state**
- [ ] **Step 3: Commit**

```bash
git add apps/web
git commit -m "feat: wire up homepage with filters and Supabase queries"
```

---

### Task 11: Scraper Worker Setup

**Files:**

- Create: `apps/scraper/package.json`, `tsconfig.json`
- Create: `apps/scraper/src/index.ts`, `src/runner.ts`
- Create: `apps/scraper/src/lib/supabase.ts`, `src/lib/upsert.ts`, `src/lib/categorize.ts`

- [ ] **Step 1: Create scraper infrastructure** — runner with logging to scraper_runs table, upsert with dedup, keyword-based auto-categorization
- [ ] **Step 2: Write categorize test**

```typescript
// tests/categorize.test.ts
import { describe, it, expect } from "vitest";
import { categorizeEvent } from "../src/lib/categorize";

describe("categorizeEvent", () => {
  it("categorizes concerts as music", () => {
    expect(categorizeEvent("Jazz Concert at Esplanade")).toContain("music");
  });
  it("categorizes food festivals as food", () => {
    expect(categorizeEvent("Hawker Food Festival")).toContain("food");
  });
  it("returns default category for unknown text", () => {
    expect(categorizeEvent("General Meetup")).toHaveLength(1);
  });
});
```

- [ ] **Step 3: Run tests**

```bash
cd apps/scraper && npx vitest run
```

- [ ] **Step 4: Commit**

```bash
git add apps/scraper
git commit -m "feat: add scraper worker with runner, upsert, categorize"
```

---

### Task 12-15: Individual Scrapers

One task per scraper source:

- **Task 12: Eventbrite** — REST API v3, paginated, maps to EventInsert
- **Task 13: STB TIH** — Government API, paginated, maps to EventInsert
- **Task 14: Reddit** — JSON API search for event keywords in r/singapore, r/askSingapore
- **Task 15: Meetup** — GraphQL API, ranked events near Singapore coordinates

Each task:

1. Create `apps/scraper/src/sources/{source}.ts`
2. Add to `src/index.ts`
3. Test manually: `npx tsx src/index.ts`
4. Verify events appear in Supabase
5. Commit

---

### Task 16: End-to-End Verification

- [ ] **Step 1: Run scrapers** — `cd apps/scraper && npx tsx src/index.ts`
- [ ] **Step 2: Start web** — `cd apps/web && npx next dev --turbopack`
- [ ] **Step 3: Verify in browser** at http://localhost:3000:
  - Hero headline + event count > 0
  - Event cards with images/gradient fallbacks
  - Time sections grouped correctly
  - Category tabs filter
  - Date pills switch ranges
  - Search filters by text
  - Load more works
  - Responsive at 960px, 640px breakpoints
- [ ] **Step 4: Commit**

```bash
git add -A
git commit -m "feat: SG Today MVP complete — web + 4 scrapers"
```

---

### Task 17: Deploy to Cloudflare Pages

- [ ] **Step 1: Install @opennextjs/cloudflare adapter**
- [ ] **Step 2: Create Cloudflare Pages project** — `npx wrangler pages project create sg-today`
- [ ] **Step 3: Set env vars** — Supabase URL, anon key, GA4 ID
- [ ] **Step 4: Build and deploy** — `npm run build && npx wrangler pages deploy .next`
- [ ] **Step 5: Verify live site**
- [ ] **Step 6: Commit deployment config**

---

---

### Task 18: Marketing & Growth Features (Phase 1.5)

Implements action items from marketing review (`docs/marketing/review-2026-04-24.md`).

- [x] **Affiliate URL tagging** — `tagAffiliateUrl()` in `apps/scraper/src/lib/affiliate.ts`, integrated into `upsertEvents()`. Eventbrite `aff=sgtoday`, Klook `aid=sgtoday`, UTM params on all sources.
- [x] **WhatsApp share UTM** — `buildShareUrl()` in `apps/web/lib/url-utils.ts`, appends `utm_source=whatsapp_share` to shared URLs.
- [x] **GA4 conversion events** — Added `filter_change` tracking in `home-client.tsx`, `report_event_submit` in `report-modal.tsx`.
- [x] **Calendar export** — `buildGoogleCalendarUrl()` + `generateICS()` in `apps/web/lib/calendar-utils.ts`. Calendar button on event cards with Google Calendar + ICS download.
- [x] **BreadcrumbList JSON-LD** — `BreadcrumbListJsonLd` component in `json-ld.tsx`. Renders Home → Date → Category breadcrumbs on all SSG pages.
- [x] **Internal cross-links** — `RelatedLinks` component with same-date and same-category navigation on all SSG pages.

---

## Subsequent Plans

- **Plan 2: Scraper Expansion** — Week 3-8 sources (SISTIC, Esplanade, NLB, NParks, TimeOut, e27, Peatix, OnePA, ActiveSG, universities, malls, Klook, CNA, Telegram)
- **Plan 3: Expo Mobile App** — React Native app sharing types and supabase-client packages
