# SG Today Marketing & Growth Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Transform SG Today from a functional MVP into a discoverable, shareable, growth-ready platform through SEO infrastructure, social media presence, content distribution channels, and partnership groundwork.

**Architecture:** The plan splits into two tracks: (1) Technical — SSR migration, SEO infrastructure, Open Graph, structured data, sitemap, and sharing optimization, all within the existing Next.js + Supabase monorepo; (2) Non-Technical — Telegram channel, social media accounts, newsletter setup, content templates, and partnership outreach materials. Technical tasks produce code changes; non-technical tasks produce documented playbooks and templates in `docs/marketing/`.

**Tech Stack:** Next.js 15 (App Router, Server Components), Supabase, Tailwind v4, Turborepo, pnpm

**Core Differentiator:** "All Singapore events, one place" — the only platform covering Eventbrite + OnePA + NParks + universities + Reddit simultaneously.

**Competitor Gaps We Exploit:**
- Fever: only self-produced premium experiences, no community events
- Eventbrite: only paid-to-list events, missing free/community activities
- TimeOut SG: editorial-only, covers ~5 events/day vs our hundreds
- Visit Singapore: tourist-focused big events only, not local/grassroots

---

## Track A: Technical (Code Changes)

### Task 1: Convert Homepage from CSR to SSR

**Why:** The entire homepage is currently `"use client"` with client-side Supabase fetching. Google can crawl CSR but ranks it significantly lower than SSR content. This is the single biggest blocker for organic search traffic.

**Files:**
- Modify: `apps/web/app/page.tsx` (complete rewrite — split into server + client parts)
- Create: `apps/web/app/page-client.tsx` (client interactive shell)
- Create: `apps/web/lib/supabase-server.ts` (server-side Supabase client)

- [ ] **Step 1: Create server-side Supabase client utility**

Create a server-side Supabase client for use in Server Components:

```ts
// apps/web/lib/supabase-server.ts
import { createClient } from "@supabase/supabase-js";

export function createServerClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
  );
}
```

- [ ] **Step 2: Extract client interactivity into a separate component**

Move the current `page.tsx` content into a client component that receives initial data as props:

```tsx
// apps/web/app/page-client.tsx
"use client";

import { useState, useCallback, useEffect } from "react";
import { createClient } from "@supabase/supabase-js";
import { getEvents } from "@sg-today/supabase-client";
import type { Event, DateFilter } from "@sg-today/types";
import { Nav } from "@/components/nav";
import { DatePills } from "@/components/date-pills";
import { CategoryTabs } from "@/components/category-tabs";
import { TimeSections } from "@/components/time-section";
import { LoadMore } from "@/components/load-more";
import { Footer } from "@/components/footer";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
);

const PAGE_SIZE = 30;

interface Props {
  initialEvents: Event[];
  initialCount: number;
}

export default function HomeClient({ initialEvents, initialCount }: Props) {
  const [events, setEvents] = useState<Event[]>(initialEvents);
  const [totalCount, setTotalCount] = useState(initialCount);
  const [date, setDate] = useState<DateFilter>("today");
  const [category, setCategory] = useState("all");
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(PAGE_SIZE);
  const [loading, setLoading] = useState(false);
  const [initialLoad, setInitialLoad] = useState(true);

  const fetchEvents = useCallback(
    async (reset: boolean) => {
      setLoading(true);
      const newOffset = reset ? 0 : offset;
      try {
        const { data, count } = await getEvents(supabase, {
          date,
          category: category === "all" ? undefined : category,
          search: search || undefined,
          offset: newOffset,
          limit: PAGE_SIZE,
        });
        if (reset) {
          setEvents(data);
          setOffset(PAGE_SIZE);
        } else {
          setEvents((prev) => [...prev, ...data]);
          setOffset(newOffset + PAGE_SIZE);
        }
        setTotalCount(count);
      } catch (err) {
        console.error("Failed to fetch events:", err);
      } finally {
        setLoading(false);
      }
    },
    [date, category, search, offset],
  );

  useEffect(() => {
    // Skip the first render — we already have SSR data for "today" + "all"
    if (initialLoad) {
      setInitialLoad(false);
      return;
    }
    fetchEvents(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date, category, search]);

  return (
    <>
      <Nav onSearch={setSearch} />

      <div className="max-w-[1280px] mx-auto px-8 pt-7">
        <h1 className="font-[family-name:var(--font-display)] text-[42px] font-black leading-tight tracking-tight">
          What&apos;s on{" "}
          <span className="bg-gradient-to-r from-[var(--color-orange)] to-[var(--color-orange-light)] bg-clip-text text-transparent">
            today
          </span>
        </h1>
        <p className="text-[var(--color-text-secondary)] mt-1">
          {totalCount > 0
            ? `${totalCount} events happening across Singapore`
            : "Discover events across Singapore"}
        </p>
      </div>

      <div className="max-w-[1280px] mx-auto px-8 pt-5 space-y-3">
        <DatePills active={date} onChange={setDate} />
        <CategoryTabs active={category} onChange={setCategory} />
      </div>

      <div className="max-w-[1280px] mx-auto px-8 pt-6">
        {events.length > 0 ? (
          <TimeSections events={events} />
        ) : loading ? (
          <p className="text-center text-[var(--color-text-muted)] py-20">
            Loading events...
          </p>
        ) : (
          <p className="text-center text-[var(--color-text-muted)] py-20">
            No events found
          </p>
        )}
      </div>

      {events.length < totalCount && (
        <div className="max-w-[1280px] mx-auto px-8">
          <LoadMore onClick={() => fetchEvents(false)} loading={loading} />
        </div>
      )}

      <Footer />
    </>
  );
}
```

- [ ] **Step 3: Rewrite page.tsx as a Server Component**

```tsx
// apps/web/app/page.tsx
import { createServerClient } from "@/lib/supabase-server";
import { getEvents } from "@sg-today/supabase-client";
import HomeClient from "./page-client";

export default async function Home() {
  const supabase = createServerClient();
  const { data, count } = await getEvents(supabase, {
    date: "today",
    limit: 30,
  });

  return <HomeClient initialEvents={data} initialCount={count} />;
}
```

- [ ] **Step 4: Verify build and SSR output**

Run: `cd apps/web && pnpm build`
Expected: Build succeeds. Check `.next/server/app/page.js` — it should contain pre-rendered HTML with event data.

- [ ] **Step 5: Test locally**

Run: `cd apps/web && pnpm start`
Expected: View source in browser shows event titles in raw HTML (proving SSR). Filtering/search still works client-side.

- [ ] **Step 6: Commit**

```bash
git add apps/web/app/page.tsx apps/web/app/page-client.tsx apps/web/lib/supabase-server.ts
git commit -m "feat: convert homepage to SSR with server-side initial data fetch"
```

---

### Task 2: Dynamic Metadata & Open Graph Tags

**Why:** When users share SG Today links on WhatsApp/Telegram/Instagram, the preview must show a compelling image + title + description. Singapore users share heavily via WhatsApp — this directly impacts viral growth.

**Files:**
- Modify: `apps/web/app/layout.tsx` (enhance metadata)
- Create: `apps/web/app/opengraph-image.tsx` (dynamic OG image generation)

- [ ] **Step 1: Enhance root layout metadata**

```tsx
// apps/web/app/layout.tsx — replace the metadata export
export const metadata: Metadata = {
  title: {
    default: "SG Today — What's Happening in Singapore",
    template: "%s | SG Today",
  },
  description:
    "Discover hundreds of events happening today across Singapore — concerts, workshops, family activities, free events and more. All sources, one place.",
  metadataBase: new URL("https://sgtoday.sg"),
  openGraph: {
    title: "SG Today — What's Happening in Singapore",
    description:
      "Discover hundreds of events happening today across Singapore — concerts, workshops, family activities, free events and more.",
    siteName: "SG Today",
    locale: "en_SG",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "SG Today — What's Happening in Singapore",
    description: "All Singapore events, one place.",
  },
  robots: {
    index: true,
    follow: true,
  },
};
```

- [ ] **Step 2: Create dynamic OG image**

Next.js App Router supports `opengraph-image.tsx` for auto-generated OG images:

```tsx
// apps/web/app/opengraph-image.tsx
import { ImageResponse } from "next/og";

export const runtime = "edge";
export const alt = "SG Today — What's Happening in Singapore";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function Image() {
  return new ImageResponse(
    (
      <div
        style={{
          background: "linear-gradient(135deg, #FF6B35, #FF8F4A)",
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ fontSize: 72, fontWeight: 900, color: "white" }}>
          SG Today
        </div>
        <div
          style={{
            fontSize: 32,
            color: "rgba(255,255,255,0.85)",
            marginTop: 16,
          }}
        >
          All Singapore events, one place
        </div>
      </div>
    ),
    { ...size },
  );
}
```

- [ ] **Step 3: Verify OG tags**

Run: `cd apps/web && pnpm dev`
Visit `http://localhost:3000/opengraph-image` — should render the OG image.
Check page source for `<meta property="og:*">` tags.

- [ ] **Step 4: Commit**

```bash
git add apps/web/app/layout.tsx apps/web/app/opengraph-image.tsx
git commit -m "feat: add Open Graph metadata and dynamic OG image for social sharing"
```

---

### Task 3: Event Schema Markup (JSON-LD Structured Data)

**Why:** Google displays events with Schema.org markup as Rich Results (with date, venue, price inline in search results). This dramatically increases click-through rate from search.

**Files:**
- Create: `apps/web/components/event-schema.tsx`
- Modify: `apps/web/app/page.tsx` (add schema component)

- [ ] **Step 1: Create JSON-LD schema component**

Note: `dangerouslySetInnerHTML` is safe here because we construct the JSON entirely from our own database data, not user input. This is the standard Next.js pattern for JSON-LD injection.

```tsx
// apps/web/components/event-schema.tsx
import type { Event } from "@sg-today/types";

export function EventSchemaList({ events }: { events: Event[] }) {
  const items = events.slice(0, 50).map((e) => ({
    "@type": "Event",
    name: e.title,
    description: e.description ?? undefined,
    startDate: e.start_time,
    endDate: e.end_time ?? undefined,
    eventStatus: "https://schema.org/EventScheduled",
    eventAttendanceMode: "https://schema.org/OfflineEventAttendanceMode",
    location: e.venue
      ? {
          "@type": "Place",
          name: e.venue.name,
          address: {
            "@type": "PostalAddress",
            addressLocality: "Singapore",
            addressCountry: "SG",
            streetAddress: e.venue.address ?? undefined,
          },
        }
      : {
          "@type": "Place",
          name: "Singapore",
          address: {
            "@type": "PostalAddress",
            addressLocality: "Singapore",
            addressCountry: "SG",
          },
        },
    image: e.image_url ?? undefined,
    url: e.source_url ?? e.ticket_url ?? undefined,
    isAccessibleForFree: e.is_free,
    offers: e.is_free
      ? { "@type": "Offer", price: 0, priceCurrency: "SGD", availability: "https://schema.org/InStock" }
      : e.price_min != null
        ? {
            "@type": "Offer",
            price: e.price_min,
            priceCurrency: e.currency ?? "SGD",
            availability: e.is_sold_out
              ? "https://schema.org/SoldOut"
              : "https://schema.org/InStock",
            url: e.ticket_url ?? undefined,
          }
        : undefined,
  }));

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "ItemList",
    itemListElement: items.map((item, i) => ({
      "@type": "ListItem",
      position: i + 1,
      item,
    })),
  };

  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
    />
  );
}
```

- [ ] **Step 2: Add schema to the SSR page**

In `apps/web/app/page.tsx`, add the schema component using SSR data:

```tsx
// apps/web/app/page.tsx — updated with schema
import { createServerClient } from "@/lib/supabase-server";
import { getEvents } from "@sg-today/supabase-client";
import { EventSchemaList } from "@/components/event-schema";
import HomeClient from "./page-client";

export default async function Home() {
  const supabase = createServerClient();
  const { data, count } = await getEvents(supabase, {
    date: "today",
    limit: 30,
  });

  return (
    <>
      <EventSchemaList events={data} />
      <HomeClient initialEvents={data} initialCount={count} />
    </>
  );
}
```

- [ ] **Step 3: Validate with Google Rich Results Test**

Run: `cd apps/web && pnpm dev`
Copy the page source JSON-LD block and paste into https://search.google.com/test/rich-results
Expected: Valid Event schema detected.

- [ ] **Step 4: Commit**

```bash
git add apps/web/components/event-schema.tsx apps/web/app/page.tsx
git commit -m "feat: add JSON-LD Event schema markup for Google Rich Results"
```

---

### Task 4: Sitemap & robots.txt

**Why:** Google needs a sitemap to discover all pages, and robots.txt to know crawling rules. Without these, only the homepage gets indexed.

**Files:**
- Create: `apps/web/app/sitemap.ts`
- Create: `apps/web/app/robots.ts`

- [ ] **Step 1: Create dynamic sitemap**

```ts
// apps/web/app/sitemap.ts
import type { MetadataRoute } from "next";

const BASE_URL = "https://sgtoday.sg";

const DATE_FILTERS = ["today", "tomorrow", "weekend", "week"];
const CATEGORIES = ["music", "arts", "food", "sports", "family", "free", "workshops"];

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date().toISOString();

  const pages: MetadataRoute.Sitemap = [
    { url: BASE_URL, lastModified: now, changeFrequency: "hourly", priority: 1.0 },
  ];

  // Date filter pages
  for (const date of DATE_FILTERS) {
    pages.push({
      url: `${BASE_URL}/events/${date}`,
      lastModified: now,
      changeFrequency: "hourly",
      priority: 0.9,
    });
  }

  // Category pages
  for (const cat of CATEGORIES) {
    pages.push({
      url: `${BASE_URL}/events/today/${cat}`,
      lastModified: now,
      changeFrequency: "hourly",
      priority: 0.8,
    });
  }

  // Cross combinations: date x category
  for (const date of DATE_FILTERS) {
    for (const cat of CATEGORIES) {
      pages.push({
        url: `${BASE_URL}/events/${date}/${cat}`,
        lastModified: now,
        changeFrequency: "daily",
        priority: 0.7,
      });
    }
  }

  return pages;
}
```

- [ ] **Step 2: Create robots.txt**

```ts
// apps/web/app/robots.ts
import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/api/"],
    },
    sitemap: "https://sgtoday.sg/sitemap.xml",
  };
}
```

- [ ] **Step 3: Verify output**

Run: `cd apps/web && pnpm dev`
Visit `http://localhost:3000/sitemap.xml` — should list all URL entries.
Visit `http://localhost:3000/robots.txt` — should show allow rules and sitemap URL.

- [ ] **Step 4: Commit**

```bash
git add apps/web/app/sitemap.ts apps/web/app/robots.ts
git commit -m "feat: add dynamic sitemap.xml and robots.txt for SEO"
```

---

### Task 5: SEO Landing Pages (Long-Tail Keywords)

**Why:** Pages like `/events/weekend/free` target "free events singapore this weekend" — long-tail keywords with low competition and high intent. These pages run on autopilot with zero content creation effort.

**Files:**
- Create: `apps/web/app/events/[date]/page.tsx`
- Create: `apps/web/app/events/[date]/[category]/page.tsx`

- [ ] **Step 1: Create date filter landing page**

```tsx
// apps/web/app/events/[date]/page.tsx
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { createServerClient } from "@/lib/supabase-server";
import { getEvents } from "@sg-today/supabase-client";
import { EventSchemaList } from "@/components/event-schema";
import HomeClient from "@/app/page-client";
import type { DateFilter } from "@sg-today/types";

const VALID_DATES = ["today", "tomorrow", "weekend", "week"] as const;

const DATE_LABELS: Record<string, string> = {
  today: "Today",
  tomorrow: "Tomorrow",
  weekend: "This Weekend",
  week: "This Week",
};

interface Props {
  params: Promise<{ date: string }>;
}

export async function generateStaticParams() {
  return VALID_DATES.map((date) => ({ date }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { date } = await params;
  const label = DATE_LABELS[date];
  if (!label) return {};
  const title = `Events in Singapore ${label}`;
  const description = `Discover all events happening ${label.toLowerCase()} in Singapore — music, arts, food, sports, family activities and more.`;
  return {
    title,
    description,
    openGraph: { title, description },
  };
}

export default async function DatePage({ params }: Props) {
  const { date } = await params;
  if (!VALID_DATES.includes(date as DateFilter)) notFound();

  const supabase = createServerClient();
  const { data, count } = await getEvents(supabase, {
    date: date as DateFilter,
    limit: 30,
  });

  return (
    <>
      <EventSchemaList events={data} />
      <HomeClient initialEvents={data} initialCount={count} />
    </>
  );
}
```

- [ ] **Step 2: Create date + category landing page**

```tsx
// apps/web/app/events/[date]/[category]/page.tsx
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { createServerClient } from "@/lib/supabase-server";
import { getEvents } from "@sg-today/supabase-client";
import { EventSchemaList } from "@/components/event-schema";
import HomeClient from "@/app/page-client";
import type { DateFilter } from "@sg-today/types";
import { CATEGORIES } from "@sg-today/types";

const VALID_DATES = ["today", "tomorrow", "weekend", "week"] as const;

const DATE_LABELS: Record<string, string> = {
  today: "Today",
  tomorrow: "Tomorrow",
  weekend: "This Weekend",
  week: "This Week",
};

interface Props {
  params: Promise<{ date: string; category: string }>;
}

export async function generateStaticParams() {
  const params: { date: string; category: string }[] = [];
  for (const date of VALID_DATES) {
    for (const cat of CATEGORIES) {
      if (cat.id !== "all") {
        params.push({ date, category: cat.id });
      }
    }
  }
  return params;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { date, category } = await params;
  const dateLabel = DATE_LABELS[date];
  const catDef = CATEGORIES.find((c) => c.id === category);
  if (!dateLabel || !catDef) return {};
  const title = `${catDef.label} Events in Singapore ${dateLabel}`;
  const description = `Find ${catDef.label.toLowerCase()} events happening ${dateLabel.toLowerCase()} in Singapore. Browse concerts, workshops, exhibitions and more.`;
  return {
    title,
    description,
    openGraph: { title, description },
  };
}

export default async function DateCategoryPage({ params }: Props) {
  const { date, category } = await params;
  if (!VALID_DATES.includes(date as DateFilter)) notFound();
  if (!CATEGORIES.find((c) => c.id === category)) notFound();

  const supabase = createServerClient();
  const { data, count } = await getEvents(supabase, {
    date: date as DateFilter,
    category,
    limit: 30,
  });

  return (
    <>
      <EventSchemaList events={data} />
      <HomeClient initialEvents={data} initialCount={count} />
    </>
  );
}
```

- [ ] **Step 3: Verify pages render**

Run: `cd apps/web && pnpm dev`
Visit `http://localhost:3000/events/today` — should show today's events with SSR.
Visit `http://localhost:3000/events/weekend/free` — should show free weekend events.
Check page source — HTML should contain event data.

- [ ] **Step 4: Commit**

```bash
git add apps/web/app/events/
git commit -m "feat: add SEO landing pages for date/category combinations"
```

---

### Task 6: WhatsApp / Social Share Optimization

**Why:** Singaporeans share heavily via WhatsApp. A well-formatted share preview converts at 3-5x the rate of a plain link. This is zero-cost viral distribution.

**Files:**
- Create: `apps/web/components/share-button.tsx`
- Modify: `apps/web/components/event-card.tsx` (add share action)

- [ ] **Step 1: Create share button component**

```tsx
// apps/web/components/share-button.tsx
"use client";

interface ShareButtonProps {
  title: string;
  url: string;
}

export function ShareButton({ title, url }: ShareButtonProps) {
  const handleShare = async () => {
    const text = `${title} — SG Today`;
    if (navigator.share) {
      try {
        await navigator.share({ title: text, url });
      } catch {
        // User cancelled or share failed — ignore
      }
    } else {
      await navigator.clipboard.writeText(`${text}\n${url}`);
    }
  };

  return (
    <button
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        handleShare();
      }}
      className="text-[var(--color-text-muted)] hover:text-[var(--color-orange)] transition-colors"
      aria-label="Share event"
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" />
        <polyline points="16 6 12 2 8 6" />
        <line x1="12" y1="2" x2="12" y2="15" />
      </svg>
    </button>
  );
}
```

- [ ] **Step 2: Add share button to event card**

In `apps/web/components/event-card.tsx`, import `ShareButton` and add it next to the price badge in the time+price row:

```tsx
// Add import at top:
import { ShareButton } from "./share-button";

// Inside the "Time + Price row" div (the flex container with time and price),
// add after the price span closing tag:
<ShareButton
  title={event.title}
  url={event.source_url ?? event.ticket_url ?? "#"}
/>
```

- [ ] **Step 3: Verify share behavior**

Run: `cd apps/web && pnpm dev`
On mobile: tap share button — native share sheet opens.
On desktop: click share button — link copies to clipboard.

- [ ] **Step 4: Commit**

```bash
git add apps/web/components/share-button.tsx apps/web/components/event-card.tsx
git commit -m "feat: add share button to event cards for WhatsApp/social sharing"
```

---

## Track B: Non-Technical (Playbooks & Templates)

### Task 7: Telegram Channel Setup Playbook

**Why:** Telegram is the fastest channel to build an initial audience in Singapore. Active SG Telegram channels (deals, events) have 10K-100K subscribers. A daily push of curated events can build a loyal base quickly.

**Files:**
- Create: `docs/marketing/telegram-channel-playbook.md`

- [ ] **Step 1: Write the Telegram playbook**

Create `docs/marketing/telegram-channel-playbook.md` with the following content:

```markdown
# SG Today Telegram Channel Playbook

## Channel Setup
- Channel name: **SG Today — Events**
- Handle: **@SGTodayEvents**
- Description: "Daily picks of what's happening in Singapore. Concerts, workshops,
  food events, free activities & more. All sources, one place. sgtoday.sg"
- Avatar: SG Today logo (orange gradient, white text)
- Type: Public channel (anyone can join via link)

## Content Schedule
| Day | Time | Content |
|-----|------|---------|
| Mon-Fri | 8:00 AM | "Today's Top 5" — curated picks with images |
| Friday | 6:00 PM | "Weekend Preview" — 10 events for Sat/Sun |
| Saturday | 9:00 AM | "Free This Weekend" — free events only |
| Sunday | 8:00 PM | "This Week Ahead" — preview of next week |

## Post Format Template

[emoji] [Event Title]
[calendar emoji] [Date] [clock emoji] [Time]
[pin emoji] [Venue]
[money emoji] [Price / Free]

[1-line description]

[link emoji] [Link to sgtoday.sg or ticket]

## Growth Tactics
1. Cross-post to existing SG Telegram groups:
   - @sgWhereTo (weekend plans)
   - SG Weekend Plans
   - Singapore Events & Activities groups
2. Add "Join our Telegram" link to website footer
3. Add channel link to all social media bios
4. Ask friends to forward the first 10 posts

## Automation (Phase 2)
- Build a Telegram bot using Bot API
- `/today` command returns today's top events
- `/free` command returns free events
- Auto-post daily picks from Supabase via cron job

## Targets
- Month 1: 500 subscribers
- Month 3: 2,000 subscribers
- Month 6: 10,000 subscribers
```

- [ ] **Step 2: Commit**

```bash
mkdir -p docs/marketing
git add docs/marketing/telegram-channel-playbook.md
git commit -m "docs: add Telegram channel setup and content playbook"
```

---

### Task 8: Social Media Strategy Document

**Why:** Instagram, Reddit, and Xiaohongshu each serve different audience segments. Having a documented strategy prevents ad-hoc posting and ensures consistency.

**Files:**
- Create: `docs/marketing/social-media-strategy.md`

- [ ] **Step 1: Write the social media strategy**

Create `docs/marketing/social-media-strategy.md` with the following content:

```markdown
# SG Today Social Media Strategy

## Platform Strategy Overview

| Platform | Audience | Content Type | Frequency | Priority |
|----------|----------|-------------|-----------|----------|
| Telegram | Locals, expats | Curated daily picks | Daily | P1 |
| Reddit | Tech-savvy locals, expats | Community engagement | 2-3x/week | P1 |
| Instagram | Young locals, tourists | Visual event highlights | 3-5x/week | P2 |
| Xiaohongshu | Chinese tourists, SG Chinese | Visual guides | 2-3x/week | P3 |

## Reddit Strategy

### Target Subreddits
- r/singapore — Weekly "What's happening" thread, answer "things to do" questions
- r/askSingapore — Answer tourism/activity questions with SG Today links
- r/singaporefi — Free events that are budget-friendly

### Launch Post
Write a "Show r/singapore" post:
- Title: "I built a site that aggregates all events in Singapore from 20+ sources"
- Include screenshot of the UI
- Explain the problem (events scattered across Eventbrite, SISTIC, OnePA, etc.)
- Ask for feedback — Reddit loves building in public
- DO NOT hard-sell. Be genuine, ask for source suggestions.

### Ongoing Engagement
- Monitor "things to do this weekend" type posts
- Reply with helpful, specific event suggestions + link
- Never spam — provide value first, link second

## Instagram Strategy

### Account: @sgtoday.sg
- Bio: "All Singapore events, one place | Free events, concerts, workshops,
  food & more | Link in bio"
- Link in bio: sgtoday.sg

### Content Pillars
1. **"Today's Pick"** (Mon-Fri Stories) — 1 standout event with image
2. **"Free This Weekend"** (Friday Reel) — 30s video showing 5 free events
3. **"This Week in SG"** (Monday Carousel) — 10-slide carousel of top events
4. **"Hidden Gem"** (Wednesday Post) — lesser-known event or venue

### Hashtag Strategy
Primary: #SGToday #SingaporeEvents #ThingsToDoSG
Secondary: #SGWeekend #SGFree #SGLife #ExploreSingapore
Niche: #SGFamily #SGMusic #SGArt #SGFood

### UGC Strategy
- Encourage attendees to tag @sgtoday.sg and use #SGToday
- Repost user photos in Stories with credit
- Monthly "best photo" feature

## Xiaohongshu Strategy

### Account Setup
- Name: SG Today
- Content language: Chinese
- Target: Chinese tourists planning SG trips + local Chinese community

### Content Pillars
1. "What to do in SG today" — Daily event recommendations
2. "Free activities in SG" — Free events (high save rate on Xiaohongshu)
3. "SG with kids" — Family-friendly events
4. "SG weekend guide" — Weekend planning guides

### Keywords to Target
- Singapore weekend
- Singapore family activities
- Singapore free attractions
- Singapore travel guide 2026

### KOC Collaboration (Phase 2)
- Partner with 1K-10K follower KOCs in Singapore
- Budget: SGD 50-300 per post
- Focus on authentic "I found this event on SG Today" style content
- Target 5 KOC posts per month initially
```

- [ ] **Step 2: Commit**

```bash
git add docs/marketing/social-media-strategy.md
git commit -m "docs: add multi-platform social media strategy"
```

---

### Task 9: Newsletter Setup Playbook

**Why:** Email is the highest-ROI marketing channel. A weekly "SG This Week" newsletter creates a direct, owned relationship with users that doesn't depend on algorithm changes.

**Files:**
- Create: `docs/marketing/newsletter-playbook.md`

- [ ] **Step 1: Write newsletter playbook**

Create `docs/marketing/newsletter-playbook.md` with the following content:

```markdown
# SG Today Newsletter Playbook

## Platform Choice
**Buttondown** (free up to 100 subscribers, then $9/mo)
- Simple, developer-friendly
- Markdown support
- RSS-to-email for automation later
- Alternative: Substack (free, but takes 10% of paid subs)

## Newsletter Name
**"SG This Week"** — Weekly digest of top events in Singapore

## Schedule
- **Send day:** Every Monday at 8:00 AM SGT
- **Content cutoff:** Sunday 10:00 PM (finalize picks by then)

## Template Structure

Subject: SG This Week — [Month Day]: [Hook/Theme]
Example: SG This Week — Apr 7: Free Jazz at Esplanade + 5 Family Events

Body:
- Greeting with first name
- "Here's what's happening in Singapore this week."
- This Week's Highlight: 1 featured event with image, 2-3 sentences, link
- Free Events section: 3 events with date, venue, link
- Music & Nightlife section: 2 events
- Family & Kids section: 2 events
- Arts & Culture section: 1 event
- CTA: See all [count] events this week at sgtoday.sg/events/week
- "Found this useful? Forward to a friend!"

## Email Collection Points
1. **Website banner** — subtle top bar: "Get the weekly picks -> [email] [Subscribe]"
2. **After 3rd scroll on mobile** — slide-up: "Never miss out — weekly event picks"
3. **Footer CTA** — permanent subscribe form
4. **Telegram channel** — pin message linking to newsletter signup

## Growth Targets
- Month 1: 100 subscribers (friends, Telegram converts)
- Month 3: 500 subscribers
- Month 6: 2,000 subscribers
- Month 12: 10,000 subscribers

## Automation (Phase 2)
- Auto-generate newsletter draft from Supabase "this week" query
- Use AI to write the highlight blurb
- Human review + send via Buttondown API
```

- [ ] **Step 2: Commit**

```bash
git add docs/marketing/newsletter-playbook.md
git commit -m "docs: add weekly newsletter setup and content playbook"
```

---

### Task 10: Partnership Outreach Templates

**Why:** Partnerships with STB, hotels, and community centers are high-leverage but require professional outreach. Pre-written templates reduce friction so you actually send them.

**Files:**
- Create: `docs/marketing/partnership-outreach.md`

- [ ] **Step 1: Write partnership outreach templates**

Create `docs/marketing/partnership-outreach.md` with the following content:

```markdown
# SG Today Partnership Outreach Templates

## 1. Singapore Tourism Board (STB) — Joint Promotion Program

**To:** partnerships@stb.gov.sg (or via https://www.stb.gov.sg/partnerships/joint-promotion)

**Subject:** SG Today — Event Discovery Platform Partnership Proposal

Body:
- Introduce SG Today: free event discovery platform aggregating 20+ sources
- Alignment with STB mission: help tourists and locals discover Singapore events
- Currently indexes [X] events daily, growing weekly
- Explore: listing on Visit Singapore, TIH content API access, cross-promotion
- Solo developer, passion project filling a real gap
- Offer demo or meeting

## 2. Hotels & Hostels — QR Code Partnership

**Target:** Front desk / concierge managers at hostels in Chinatown, Little India, Bugis

**Subject:** Free "What's On Today" Display for Your Guests

Body:
- Introduce SG Today: free website showing all events today
- Offer free QR code display for front desk / common area
- Benefits: fewer "what should I do" questions, better guest experience
- No cost, no obligations
- Offer to drop off A5 stand with QR code

**Action items:**
- Design A5 QR code stand (Canva template)
- Print 20 copies at local print shop (~$2 each = $40 total)
- Walk to 20 hostels in Chinatown/Little India/Bugis over 2 weekends

## 3. Community Centres (OnePA / ActiveSG)

**Target:** Programme coordinators at CCs whose events we already scrape

**Subject:** Promoting [CC Name] Events on SG Today

Body:
- SG Today already features their upcoming events
- Offer extra visibility by displaying on our platform
- Ask if they'd share our QR code with members
- Ask about events not on OnePA they'd like featured
- Free service, no cost involved

## 4. Affiliate Revenue Setup

**Eventbrite Affiliate Program:**
- Apply at: https://www.eventbrite.com/platform/affiliate
- Commission: typically 5-10% of ticket price
- Implementation: append affiliate tag to all Eventbrite ticket_url links

**Klook Affiliate Program:**
- Apply at: https://affiliate.klook.com
- Commission: up to 5% per booking
- Implementation: wrap Klook event links with affiliate tracking

**Action items:**
- Apply to both programs immediately (approval takes 1-2 weeks)
- Update scraper upsert pipeline to append affiliate tags to URLs
```

- [ ] **Step 2: Commit**

```bash
git add docs/marketing/partnership-outreach.md
git commit -m "docs: add partnership outreach templates for STB, hotels, CCs, and affiliates"
```

---

### Task 11: Content Calendar & SEO Keyword Map

**Why:** A documented keyword map ensures every page targets a specific search term. A content calendar keeps posting consistent without daily decision fatigue.

**Files:**
- Create: `docs/marketing/seo-keyword-map.md`
- Create: `docs/marketing/content-calendar.md`

- [ ] **Step 1: Write SEO keyword map**

Create `docs/marketing/seo-keyword-map.md` with the following content:

```markdown
# SG Today SEO Keyword Map

## High-Priority Keywords (Target with dedicated pages)

| Keyword | Monthly Search (est.) | Competition | Target Page | Status |
|---------|----------------------|-------------|-------------|--------|
| things to do in singapore today | 40K+ | Very High | / (homepage) | Needs SSR |
| free events singapore | 8K | Medium | /events/today/free | Not built |
| free things to do in singapore this weekend | 6K | Medium | /events/weekend/free | Not built |
| singapore events this weekend | 12K | High | /events/weekend | Not built |
| family events singapore | 3K | Low | /events/today/family | Not built |
| workshops singapore | 2K | Low | /events/week/workshops | Not built |
| concerts singapore today | 1.5K | Medium | /events/today/music | Not built |
| art exhibitions singapore | 2K | Medium | /events/week/arts | Not built |

## Long-Tail Keywords (Blog / auto-generated content)

| Keyword | Target Content |
|---------|---------------|
| what to do in singapore when it rains | Blog post + indoor events filter |
| cheap date ideas singapore | /events/today/free + blog post |
| things to do in singapore at night | /events/today (evening section) |
| free things to do in singapore with kids | /events/today/family + free filter |
| new events in singapore this month | Newsletter / blog roundup |

## Local Keywords (Phase 2 — when area filter exists)

| Keyword | Target Page |
|---------|-------------|
| events near clementi | /events/area/clementi |
| things to do in jurong east | /events/area/jurong-east |
| orchard road events today | /events/area/orchard |

## Schema Markup Checklist
- [ ] Event schema (JSON-LD) — Task 3
- [ ] Organization schema (homepage)
- [ ] BreadcrumbList schema (landing pages)
- [ ] FAQ schema (if FAQ page added)
```

- [ ] **Step 2: Write content calendar**

Create `docs/marketing/content-calendar.md` with the following content:

```markdown
# SG Today Content Calendar

## Weekly Content Rhythm

| Day | Telegram | Instagram | Xiaohongshu | Reddit | Newsletter |
|-----|----------|-----------|-------------|--------|------------|
| Mon | Today's 5 | This Week carousel | Weekly roundup | — | SG This Week email |
| Tue | Today's 5 | Today's Pick story | — | — | — |
| Wed | Today's 5 | Hidden Gem post | Free events | Monitor & engage | — |
| Thu | Today's 5 | Today's Pick story | — | — | — |
| Fri | Today's 5 + Weekend Preview | Free Weekend reel | Weekend guide | Weekend thread reply | — |
| Sat | Free Today | User repost stories | Family guide | — | — |
| Sun | Week Ahead | — | — | — | Prep Monday email |

## Monthly Milestones

### Month 1: Foundation
- [ ] Set up Telegram channel, first 10 posts
- [ ] Reddit Show & Tell post
- [ ] Instagram account created, 10 posts
- [ ] Newsletter signup on website
- [ ] Apply to Eventbrite + Klook affiliate programs
- [ ] Print 20 QR code stands

### Month 2: Consistency
- [ ] Daily Telegram posting (automated or manual)
- [ ] 3x/week Instagram posting
- [ ] First newsletter sent
- [ ] Visit 10 hostels with QR codes
- [ ] Send STB partnership email
- [ ] Xiaohongshu account created, 5 posts

### Month 3: Growth
- [ ] Evaluate channel performance, double down on top 2
- [ ] First KOC collaboration on Xiaohongshu
- [ ] Send CC partnership emails (5 CCs)
- [ ] Review SEO rankings, adjust keyword targets
- [ ] Consider Telegram bot automation

## Key Metrics to Track
| Metric | Tool | Target (Month 3) |
|--------|------|-------------------|
| Website sessions/day | GA4 | 500 |
| Telegram subscribers | Telegram analytics | 2,000 |
| Instagram followers | Instagram insights | 1,000 |
| Newsletter subscribers | Buttondown | 500 |
| Google Search impressions/day | Search Console | 1,000 |
| Top keyword ranking | Search Console | 3 keywords in top 20 |
```

- [ ] **Step 3: Commit**

```bash
git add docs/marketing/seo-keyword-map.md docs/marketing/content-calendar.md
git commit -m "docs: add SEO keyword map and content calendar"
```

---

## Track C: Quick Wins (Revenue)

### Task 12: Affiliate Link Integration

**Why:** Zero-effort revenue. Every Eventbrite/Klook link already exists in the database — just append affiliate tracking parameters. This can start generating income from day one of affiliate approval.

**Files:**
- Create: `apps/scraper/src/lib/store/affiliate.ts`
- Modify: `apps/scraper/src/lib/store/upsert.ts` (call affiliate tagging)
- Modify: `.env.example` (add affiliate env vars)

- [ ] **Step 1: Create affiliate URL tagging utility**

```ts
// apps/scraper/src/lib/store/affiliate.ts

const AFFILIATE_TAGS: Record<string, (url: string) => string> = {
  eventbrite: (url) => {
    const id = process.env.EVENTBRITE_AFFILIATE_ID;
    if (!id) return url;
    const u = new URL(url);
    u.searchParams.set("aff", id);
    return u.toString();
  },
  klook: (url) => {
    const id = process.env.KLOOK_AFFILIATE_ID;
    if (!id) return url;
    const u = new URL(url);
    u.searchParams.set("aid", id);
    return u.toString();
  },
};

export function applyAffiliateTag(
  source: string,
  url: string | null,
): string | null {
  if (!url) return null;
  const tagger = AFFILIATE_TAGS[source];
  if (!tagger) return url;
  try {
    return tagger(url);
  } catch {
    return url;
  }
}
```

- [ ] **Step 2: Read current upsert.ts to understand integration point**

Read `apps/scraper/src/lib/store/upsert.ts` and add affiliate tagging before the upsert call:

```ts
// At top of upsert.ts, add:
import { applyAffiliateTag } from "./affiliate.js";

// Inside upsertEvents, before the Supabase upsert call, tag the URLs:
const taggedEvents = events.map((e) => ({
  ...e,
  ticket_url: applyAffiliateTag(e.source, e.ticket_url),
}));
// Then use taggedEvents instead of events in the upsert
```

- [ ] **Step 3: Add env vars to .env.example**

Append to `.env.example`:

```
EVENTBRITE_AFFILIATE_ID=
KLOOK_AFFILIATE_ID=
```

- [ ] **Step 4: Run tests**

Run: `cd apps/scraper && pnpm test`
Expected: Existing tests still pass (affiliate tagging is a no-op when env vars are empty).

- [ ] **Step 5: Commit**

```bash
git add apps/scraper/src/lib/store/affiliate.ts apps/scraper/src/lib/store/upsert.ts .env.example
git commit -m "feat: add affiliate link tagging for Eventbrite and Klook"
```

---

## Execution Priority Summary

| Priority | Task | Type | Impact |
|----------|------|------|--------|
| **P0** | Task 1: SSR Migration | Code | SEO foundation — everything else depends on this |
| **P0** | Task 2: Open Graph Tags | Code | Social sharing conversion |
| **P0** | Task 3: Event Schema | Code | Google Rich Results |
| **P0** | Task 4: Sitemap & robots.txt | Code | Google indexing |
| **P1** | Task 5: SEO Landing Pages | Code | Long-tail keyword traffic |
| **P1** | Task 6: Share Button | Code | Viral distribution |
| **P1** | Task 7: Telegram Playbook | Docs | Fastest audience channel |
| **P1** | Task 11: SEO Keyword Map | Docs | Strategic direction |
| **P2** | Task 8: Social Media Strategy | Docs | Multi-channel presence |
| **P2** | Task 9: Newsletter Playbook | Docs | User retention |
| **P2** | Task 10: Partnership Templates | Docs | B2B growth |
| **P2** | Task 12: Affiliate Links | Code | Revenue |
