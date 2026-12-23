# Social Media Post Generator — Implementation Plan

> **⚠️ HISTORICAL DOC (2026-04-24).** This plan describes the **original**
> social-post pipeline — a CLI at `apps/scraper/src/social/generate.ts`
> driving the `LAYOUTS` template module. That path is now **deprecated**.
>
> **Current architecture:** the bespoke P×S SVG render path inside each
> skill (one slide = one self-contained SVG), see:
>
> - `.agents/skills/sg-today/sg-today-rednote/SKILL.md` — single-theme Chinese post
> - `.agents/skills/sg-today/sg-today-instagram/SKILL.md` — single-theme English post
> - `.agents/skills/sg-today/sg-today-weekly-batch/SKILL.md` — full weekly cadence
>   (5 themes × 4 platforms via Phase A serial selection → Phase B parallel
>   sub-agents → Phase C FB+Threads captions)
>
> Cross-post dedup mechanism (`loadRecentSelectedUrls`, `-5` score penalty)
> documented in `apps/scraper/src/social/query.ts` and CLAUDE.md "Social
> Media Post Generator" section.
>
> The original `generate.ts` + `LAYOUTS` module are kept for legacy reference
> only. Do NOT run `pnpm generate:social` for new posts — use the skills.
>
> This doc is preserved as implementation history for the early
> 2026-04-24 → 2026-05 phase. The checkbox tasks below are all completed.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build two Claude Code skills (`/sg-today-rednote`, `/sg-today-instagram`) that auto-generate social media posts with composed images and dynamic text from Supabase event data.

**Architecture:** A CLI script at `apps/scraper/src/social/generate.ts` orchestrates the pipeline: query events from Supabase, select the best ones, generate images via sharp + @napi-rs/canvas, generate text via Claude API, and output everything to `apps/scraper/output/social/`. Two skill files invoke this script with platform-specific parameters.

**Tech Stack:** TypeScript (ESM), sharp, @napi-rs/canvas, @anthropic-ai/sdk, Supabase client, vitest

---

### Task 1: Install dependencies and add gitignore

**Files:**
- Modify: `apps/scraper/package.json`
- Modify: `.gitignore`

- [ ] **Step 1: Install sharp, @napi-rs/canvas, @anthropic-ai/sdk**

```bash
cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper add sharp @napi-rs/canvas @anthropic-ai/sdk
```

- [ ] **Step 2: Add output directory to .gitignore**

Add this line to the end of `/Users/huili/Projects/sg-today/.gitignore`:

```
apps/scraper/output/
```

- [ ] **Step 3: Verify installation**

```bash
cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper exec node -e "import('sharp').then(() => console.log('sharp OK'))"
```

Expected: `sharp OK`

- [ ] **Step 4: Commit**

```bash
git add apps/scraper/package.json pnpm-lock.yaml .gitignore
git commit -m "chore: add sharp, @napi-rs/canvas, @anthropic-ai/sdk to scraper"
```

---

### Task 2: Define types (`types.ts`)

**Files:**
- Create: `apps/scraper/src/social/types.ts`
- Test: `apps/scraper/src/social/__tests__/types.test.ts`

- [ ] **Step 1: Write the type definition file**

```typescript
// apps/scraper/src/social/types.ts
import type { Event } from "@sg-today/types";

export type Platform = "rednote" | "instagram";

export type ThemeKey =
  | "week-preview"
  | "family"
  | "weekend-free"
  | "weekend-guide"
  | "next-week";

export interface ThemeConfig {
  dateFilter: string;
  categoryFilter: string;
  rednoteTitleHint: string;
  instagramTitleHint: string;
}

export const THEMES: Record<ThemeKey, ThemeConfig> = {
  "week-preview": {
    dateFilter: "week",
    categoryFilter: "all",
    rednoteTitleHint: "本周活动预览",
    instagramTitleHint: "This Week in SG",
  },
  family: {
    dateFilter: "week",
    categoryFilter: "family",
    rednoteTitleHint: "亲子活动推荐",
    instagramTitleHint: "Family Events This Week",
  },
  "weekend-free": {
    dateFilter: "weekend",
    categoryFilter: "free",
    rednoteTitleHint: "周末免费活动",
    instagramTitleHint: "Free This Weekend",
  },
  "weekend-guide": {
    dateFilter: "weekend",
    categoryFilter: "all",
    rednoteTitleHint: "周末活动攻略",
    instagramTitleHint: "Weekend Top Picks",
  },
  "next-week": {
    dateFilter: "next-week",
    categoryFilter: "all",
    rednoteTitleHint: "下周值得期待",
    instagramTitleHint: "Next Week Preview",
  },
};

export const BATCH_THEMES: ThemeKey[] = [
  "week-preview",
  "family",
  "weekend-free",
  "weekend-guide",
  "next-week",
];

export interface SelectedEvent {
  title: string;
  venue: string;
  time: string;
  price: string;
  category: string[];
  source_url: string;
  image_url: string | null;
  is_free: boolean;
}

export interface GeneratedText {
  title: string;
  text: string;
  tags: string[];
  hook_style: string;
  highlight_event: string;
}

export interface PostOutput {
  platform: Platform;
  theme: ThemeKey;
  generated_at: string;
  date_range: string;
  title: string;
  text: string;
  tags: string[];
  hook_style: string;
  highlight_event: string;
  images: string[];
  events: Array<{
    title: string;
    venue: string;
    time: string;
    price: string;
    category: string[];
    source_url: string;
    image_file: string;
    has_original_image: boolean;
  }>;
}

export interface ImageDimensions {
  width: number;
  height: number;
}

export const PLATFORM_DIMENSIONS: Record<Platform, ImageDimensions> = {
  rednote: { width: 1080, height: 1440 },
  instagram: { width: 1080, height: 1350 },
};

export const BRAND_ORANGE = "#FF6B35";
export const BRAND_ORANGE_LIGHT = "#FF8F5C";
```

- [ ] **Step 2: Write a basic type validation test**

```typescript
// apps/scraper/src/social/__tests__/types.test.ts
import { describe, it, expect } from "vitest";
import {
  THEMES,
  BATCH_THEMES,
  PLATFORM_DIMENSIONS,
  BRAND_ORANGE,
} from "../types.js";

describe("social types", () => {
  it("has all 5 themes defined", () => {
    expect(Object.keys(THEMES)).toHaveLength(5);
    expect(THEMES["weekend-free"].dateFilter).toBe("weekend");
    expect(THEMES["weekend-free"].categoryFilter).toBe("free");
  });

  it("batch themes match defined themes", () => {
    for (const key of BATCH_THEMES) {
      expect(THEMES[key]).toBeDefined();
    }
  });

  it("platform dimensions are correct", () => {
    expect(PLATFORM_DIMENSIONS.rednote).toEqual({ width: 1080, height: 1440 });
    expect(PLATFORM_DIMENSIONS.instagram).toEqual({ width: 1080, height: 1350 });
  });

  it("brand color is defined", () => {
    expect(BRAND_ORANGE).toBe("#FF6B35");
  });
});
```

- [ ] **Step 3: Run test to verify it passes**

```bash
cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper test -- src/social/__tests__/types.test.ts
```

Expected: PASS

- [ ] **Step 4: Commit**

```bash
git add apps/scraper/src/social/types.ts apps/scraper/src/social/__tests__/types.test.ts
git commit -m "feat(social): add type definitions for post generator"
```

---

### Task 3: Event query and selection (`query.ts`)

**Files:**
- Create: `apps/scraper/src/social/query.ts`
- Test: `apps/scraper/src/social/__tests__/query.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
// apps/scraper/src/social/__tests__/query.test.ts
import { describe, it, expect } from "vitest";
import { scoreEvent, selectEvents, formatEventTime, formatEventPrice } from "../query.js";
import type { Event } from "@sg-today/types";

function makeEvent(overrides: Partial<Event> = {}): Event {
  return {
    id: "1",
    title: "Test Event",
    description: null,
    language: "en",
    start_time: "2026-04-26T19:30:00+08:00",
    end_time: "2026-04-26T21:30:00+08:00",
    venue_id: null,
    category: ["music"],
    price_min: null,
    price_max: null,
    currency: "SGD",
    is_free: true,
    is_sold_out: false,
    ticket_url: null,
    image_url: null,
    source: "test",
    source_id: "t1",
    source_url: "https://example.com",
    status: "active",
    created_at: "2026-04-20T00:00:00Z",
    updated_at: "2026-04-20T00:00:00Z",
    raw_date_text: null,
    review_status: null,
    deepseek_response: null,
    reviewed_at: null,
    is_recurring: false,
    recurrence_pattern: null,
    venue: { id: "v1", name: "Test Venue", address: null, area: null, location: null, website: null },
    _occurrence_date: "",
    _occurrences: [],
  } as Event;
}

describe("scoreEvent", () => {
  it("scores higher for events with images", () => {
    const withImg = makeEvent({ image_url: "https://example.com/img.jpg" });
    const noImg = makeEvent({ image_url: null });
    expect(scoreEvent(withImg)).toBeGreaterThan(scoreEvent(noImg));
  });

  it("scores higher for free events", () => {
    const free = makeEvent({ is_free: true });
    const paid = makeEvent({ is_free: false, price_min: 50 });
    expect(scoreEvent(free)).toBeGreaterThan(scoreEvent(paid));
  });

  it("scores higher for well-known venues", () => {
    const known = makeEvent({ venue: { id: "v1", name: "Esplanade", address: null, area: null, location: null, website: null } });
    const unknown = makeEvent({ venue: { id: "v2", name: "Random CC", address: null, area: null, location: null, website: null } });
    expect(scoreEvent(known)).toBeGreaterThan(scoreEvent(unknown));
  });
});

describe("selectEvents", () => {
  it("returns at most maxEvents events", () => {
    const events = Array.from({ length: 20 }, (_, i) =>
      makeEvent({ id: String(i), source_id: String(i) }),
    );
    const selected = selectEvents(events, 8);
    expect(selected).toHaveLength(8);
  });

  it("excludes sold-out events", () => {
    const events = [
      makeEvent({ id: "1", source_id: "1", is_sold_out: true }),
      makeEvent({ id: "2", source_id: "2", is_sold_out: false }),
    ];
    const selected = selectEvents(events, 8);
    expect(selected.every((e) => !e.is_sold_out)).toBe(true);
  });

  it("prefers events with images", () => {
    const events = [
      makeEvent({ id: "1", source_id: "1", image_url: null, title: "No Image" }),
      makeEvent({ id: "2", source_id: "2", image_url: "https://img.jpg", title: "Has Image" }),
    ];
    const selected = selectEvents(events, 2);
    expect(selected[0].title).toBe("Has Image");
  });
});

describe("formatEventTime", () => {
  it("formats a time with day and hour", () => {
    const result = formatEventTime("2026-04-26T19:30:00+08:00");
    expect(result).toContain("Sat");
    expect(result).toContain("7:30");
  });
});

describe("formatEventPrice", () => {
  it("returns Free for free events", () => {
    expect(formatEventPrice(true, null, null)).toBe("Free");
  });

  it("returns price range", () => {
    expect(formatEventPrice(false, 20, 80)).toBe("$20–$80");
  });

  it("returns single price", () => {
    expect(formatEventPrice(false, 50, 50)).toBe("$50");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper test -- src/social/__tests__/query.test.ts
```

Expected: FAIL — module not found

- [ ] **Step 3: Write the implementation**

```typescript
// apps/scraper/src/social/query.ts
import type { Event } from "@sg-today/types";
import type { SelectedEvent, ThemeConfig } from "./types.js";
import { supabase } from "../lib/store/supabase.js";
import { getEvents } from "@sg-today/supabase-client";

const WELL_KNOWN_VENUES = new Set([
  "esplanade",
  "gardens by the bay",
  "national gallery",
  "artscience museum",
  "singapore zoo",
  "mandai",
  "sentosa",
  "national museum",
  "sports hub",
  "victoria theatre",
  "sands expo",
  "marina bay sands",
]);

export function scoreEvent(event: Event): number {
  let score = 0;
  if (event.image_url) score += 3;
  if (event.is_free) score += 2;
  if (event.venue?.name) {
    const lower = event.venue.name.toLowerCase();
    for (const v of WELL_KNOWN_VENUES) {
      if (lower.includes(v)) {
        score += 1;
        break;
      }
    }
  }
  return score;
}

export function selectEvents(events: Event[], maxEvents: number): Event[] {
  const active = events.filter((e) => !e.is_sold_out && e.status === "active");
  const scored = active.map((e) => ({ event: e, score: scoreEvent(e) }));
  scored.sort((a, b) => b.score - a.score);

  const selected: Event[] = [];
  const categoryCounts = new Map<string, number>();

  for (const { event } of scored) {
    if (selected.length >= maxEvents) break;
    const cat = event.category[0] ?? "others";
    const count = categoryCounts.get(cat) ?? 0;
    if (count >= 2) continue;
    categoryCounts.set(cat, count + 1);
    selected.push(event);
  }

  // If category diversity limited us, fill remaining slots ignoring diversity
  if (selected.length < maxEvents) {
    const selectedIds = new Set(selected.map((e) => e.id));
    for (const { event } of scored) {
      if (selected.length >= maxEvents) break;
      if (!selectedIds.has(event.id)) {
        selected.push(event);
      }
    }
  }

  return selected;
}

export function formatEventTime(isoTime: string): string {
  const d = new Date(isoTime);
  const day = d.toLocaleDateString("en-SG", { weekday: "short", timeZone: "Asia/Singapore" });
  const time = d.toLocaleTimeString("en-SG", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Singapore",
  });
  return `${day}, ${time}`;
}

export function formatEventPrice(
  isFree: boolean,
  priceMin: number | null,
  priceMax: number | null,
): string {
  if (isFree || (priceMin == null && priceMax == null)) return "Free";
  if (priceMin != null && priceMax != null && priceMin !== priceMax) {
    return `$${priceMin}–$${priceMax}`;
  }
  if (priceMin != null) return `$${priceMin}`;
  return "Free";
}

export function toSelectedEvent(event: Event): SelectedEvent {
  return {
    title: event.title,
    venue: event.venue?.name ?? "Singapore",
    time: formatEventTime(event.start_time),
    price: formatEventPrice(event.is_free, event.price_min, event.price_max),
    category: event.category,
    source_url: event.source_url ?? "",
    image_url: event.image_url,
    is_free: event.is_free,
  };
}

export async function queryEvents(
  theme: ThemeConfig,
  maxEvents: number,
): Promise<{ events: Event[]; dateRange: string }> {
  const { data } = await getEvents(supabase, {
    date: theme.dateFilter,
    category: theme.categoryFilter === "all" ? undefined : theme.categoryFilter,
    limit: 200,
  });

  const selected = selectEvents(data, maxEvents);

  // Compute date range string from the events
  let dateRange = "";
  if (selected.length > 0) {
    const dates = selected.map((e) =>
      new Date(e.start_time).toLocaleDateString("en-SG", {
        day: "numeric",
        month: "short",
        timeZone: "Asia/Singapore",
      }),
    );
    const unique = [...new Set(dates)];
    dateRange = unique.length <= 2 ? unique.join(" — ") : `${unique[0]} — ${unique[unique.length - 1]}`;
  }

  return { events: selected, dateRange };
}
```

- [ ] **Step 4: Run test to verify it passes**

```bash
cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper test -- src/social/__tests__/query.test.ts
```

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/scraper/src/social/query.ts apps/scraper/src/social/__tests__/query.test.ts
git commit -m "feat(social): add event query and selection logic"
```

---

### Task 4: Text generation via Claude API (`text.ts`)

**Files:**
- Create: `apps/scraper/src/social/text.ts`
- Test: `apps/scraper/src/social/__tests__/text.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
// apps/scraper/src/social/__tests__/text.test.ts
import { describe, it, expect } from "vitest";
import { buildPrompt, parseTextResponse, generateFallbackText } from "../text.js";
import type { SelectedEvent } from "../types.js";

const sampleEvents: SelectedEvent[] = [
  {
    title: "Jazz at Esplanade",
    venue: "Esplanade Outdoor Theatre",
    time: "Sat, 7:30 PM",
    price: "Free",
    category: ["music", "free"],
    source_url: "https://example.com",
    image_url: "https://img.jpg",
    is_free: true,
  },
  {
    title: "Art Exhibition",
    venue: "National Gallery",
    time: "Sat-Sun, 10 AM - 7 PM",
    price: "Free",
    category: ["arts", "free"],
    source_url: "https://example.com",
    image_url: null,
    is_free: true,
  },
];

describe("buildPrompt", () => {
  it("builds a rednote prompt with Chinese rules", () => {
    const prompt = buildPrompt("rednote", "weekend-free", "26 Apr — 27 Apr", sampleEvents);
    expect(prompt).toContain("rednote");
    expect(prompt).toContain("300-800");
    expect(prompt).toContain("15-20");
    expect(prompt).toContain("Jazz at Esplanade");
  });

  it("builds an instagram prompt with English rules", () => {
    const prompt = buildPrompt("instagram", "weekend-free", "26 Apr — 27 Apr", sampleEvents);
    expect(prompt).toContain("instagram");
    expect(prompt).toContain("English");
    expect(prompt).toContain("20-25");
  });
});

describe("parseTextResponse", () => {
  it("parses valid JSON response", () => {
    const json = JSON.stringify({
      title: "Test Title",
      text: "Test body",
      tags: ["#tag1", "#tag2"],
      hook_style: "question",
      highlight_event: "Jazz at Esplanade",
    });
    const result = parseTextResponse(json);
    expect(result.title).toBe("Test Title");
    expect(result.tags).toHaveLength(2);
  });

  it("returns null for invalid JSON", () => {
    const result = parseTextResponse("not json");
    expect(result).toBeNull();
  });
});

describe("generateFallbackText", () => {
  it("generates rednote fallback in Chinese", () => {
    const result = generateFallbackText("rednote", "weekend-free", "26 Apr — 27 Apr", sampleEvents);
    expect(result.title).toBeTruthy();
    expect(result.text).toContain("Jazz at Esplanade");
    expect(result.tags.length).toBeGreaterThan(0);
  });

  it("generates instagram fallback in English", () => {
    const result = generateFallbackText("instagram", "weekend-free", "26 Apr — 27 Apr", sampleEvents);
    expect(result.title).toBeTruthy();
    expect(result.text).toContain("Jazz at Esplanade");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper test -- src/social/__tests__/text.test.ts
```

Expected: FAIL

- [ ] **Step 3: Write the implementation**

```typescript
// apps/scraper/src/social/text.ts
import Anthropic from "@anthropic-ai/sdk";
import type { Platform, ThemeKey, SelectedEvent, GeneratedText } from "./types.js";
import { THEMES } from "./types.js";

const REDNOTE_TAG_POOL = [
  "#新加坡", "#新加坡生活", "#新加坡旅游", "#新加坡攻略", "#SGToday",
  "#新加坡活动", "#新加坡周末", "#新加坡展览", "#新加坡演唱会",
  "#免费活动", "#新加坡免费", "#薅羊毛新加坡", "#省钱攻略",
  "#新加坡亲子", "#新加坡遛娃", "#亲子活动", "#新加坡带娃",
  "#周末去哪玩", "#新加坡探店", "#新加坡打卡", "#小众景点",
  "#新加坡周末好去处", "#今天做什么", "#下雨天去哪",
];

const INSTAGRAM_TAG_POOL = [
  "#SGToday", "#SingaporeEvents", "#ThingsToDoSG", "#SGWeekend",
  "#SingaporeLife", "#Singapore", "#ExploreSingapore",
  "#SGFree", "#FreeEventsSG", "#FreeThingsToDo", "#BudgetSingapore",
  "#SGMusic", "#SingaporeConcerts", "#LiveMusicSG",
  "#SGArts", "#SingaporeExhibitions", "#ArtSG", "#MuseumsSG",
  "#SGFood", "#SingaporeFood", "#FoodEventsSG",
  "#SGFamily", "#SingaporeKids", "#FamilyFunSG",
  "#ThingsToDoInSingapore", "#SingaporeTravel", "#VisitSingapore",
  "#WhatToDoSG", "#SGWeekendPlans", "#SingaporeLocal",
];

export function buildPrompt(
  platform: Platform,
  theme: ThemeKey,
  dateRange: string,
  events: SelectedEvent[],
): string {
  const themeConfig = THEMES[theme];
  const titleHint =
    platform === "rednote" ? themeConfig.rednoteTitleHint : themeConfig.instagramTitleHint;
  const tagPool = platform === "rednote" ? REDNOTE_TAG_POOL : INSTAGRAM_TAG_POOL;

  const platformRules =
    platform === "rednote"
      ? `- Language: Chinese (Simplified)
- Body text: 300-800 characters
- Tags: select 15-20 from the tag pool provided
- Format: emoji-rich, use numbered list for events (1️⃣ 2️⃣ etc.)
- End with a CTA encouraging saves (收藏)`
      : `- Language: English
- Caption: 200-500 characters (concise)
- Hashtags: select 20-25 from the tag pool provided (will go in first comment)
- Format: numbered list with emoji prefixes per event
- End with CTA + "link in bio"`;

  const eventsJson = JSON.stringify(
    events.map((e) => ({
      title: e.title,
      venue: e.venue,
      time: e.time,
      price: e.price,
      category: e.category,
    })),
    null,
    2,
  );

  return `You are a social media content creator for SG Today (sgtoday.sg), a Singapore event discovery platform.

PLATFORM: ${platform}
THEME: ${titleHint}
DATE RANGE: ${dateRange}

EVENTS:
${eventsJson}

PLATFORM RULES:
${platformRules}

TAG POOL (select a fresh subset each time — do NOT use all of them):
${tagPool.join(", ")}

STYLE GUIDELINES:
- Write as a friendly local who genuinely loves discovering events
- Each post should feel fresh — vary your hook style randomly:
  * Question hooks ("你知道这周有几个免费活动吗？" / "Did you know there are X free events this weekend?")
  * Exclamation hooks ("这个周末也太丰富了吧！" / "This weekend is packed!")
  * Data hooks ("8个活动，5个免费" / "8 events, 5 free, all near MRT")
  * Suspense hooks ("有一个活动99%的人都不知道..." / "Most people don't know about this...")
- Vary CTA style each time — don't always use the same ending
- Identify what makes THIS set of events special and build the narrative around it
- Include a personal tip or recommendation that feels authentic
- Do NOT copy any example text from above — create something original

OUTPUT FORMAT (respond with ONLY valid JSON, no markdown):
{
  "title": "short punchy cover image title (max 20 chars for rednote, max 40 chars for instagram)",
  "text": "full post body text",
  "tags": ["#tag1", "#tag2", ...],
  "hook_style": "which style you chose",
  "highlight_event": "title of the star event"
}`;
}

export function parseTextResponse(raw: string): GeneratedText | null {
  try {
    const cleaned = raw.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();
    const parsed = JSON.parse(cleaned);
    if (!parsed.title || !parsed.text || !Array.isArray(parsed.tags)) return null;
    return parsed as GeneratedText;
  } catch {
    return null;
  }
}

export function generateFallbackText(
  platform: Platform,
  theme: ThemeKey,
  dateRange: string,
  events: SelectedEvent[],
): GeneratedText {
  const themeConfig = THEMES[theme];

  if (platform === "rednote") {
    const title = `${themeConfig.rednoteTitleHint}`;
    const eventList = events
      .map(
        (e, i) =>
          `${["1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣", "6️⃣", "7️⃣", "8️⃣"][i] ?? "📌"} ${e.title}\n📍 ${e.venue}\n🕐 ${e.time}\n💰 ${e.price}`,
      )
      .join("\n\n");
    const text = `新加坡${dateRange}活动推荐！\n\n${eventList}\n\n📌 收藏这篇笔记！\n更多活动 👉 sgtoday.sg`;
    return {
      title,
      text,
      tags: REDNOTE_TAG_POOL.slice(0, 15),
      hook_style: "fallback",
      highlight_event: events[0]?.title ?? "",
    };
  }

  const title = themeConfig.instagramTitleHint;
  const eventList = events
    .map((e, i) => `${i + 1}. ${e.title} — ${e.venue}, ${e.time}`)
    .join("\n");
  const text = `${events.length} events in Singapore (${dateRange})\n\n${eventList}\n\nAll events verified. Find more at sgtoday.sg (link in bio)`;
  return {
    title,
    text,
    tags: INSTAGRAM_TAG_POOL.slice(0, 20),
    hook_style: "fallback",
    highlight_event: events[0]?.title ?? "",
  };
}

export async function generateText(
  platform: Platform,
  theme: ThemeKey,
  dateRange: string,
  events: SelectedEvent[],
): Promise<GeneratedText> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    console.warn("ANTHROPIC_API_KEY not set, using fallback text generation");
    return generateFallbackText(platform, theme, dateRange, events);
  }

  const client = new Anthropic({ apiKey });
  const prompt = buildPrompt(platform, theme, dateRange, events);

  try {
    const response = await client.messages.create({
      model: "claude-sonnet-4-20250514",
      max_tokens: 2000,
      temperature: 1.0,
      messages: [{ role: "user", content: prompt }],
    });

    const text =
      response.content[0].type === "text" ? response.content[0].text : "";
    const parsed = parseTextResponse(text);
    if (parsed) return parsed;

    console.warn("Failed to parse Claude response, using fallback");
    return generateFallbackText(platform, theme, dateRange, events);
  } catch (err) {
    console.warn("Claude API call failed, using fallback:", err);
    return generateFallbackText(platform, theme, dateRange, events);
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

```bash
cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper test -- src/social/__tests__/text.test.ts
```

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/scraper/src/social/text.ts apps/scraper/src/social/__tests__/text.test.ts
git commit -m "feat(social): add Claude API text generation with fallback"
```

---

### Task 5: Image composition — shared utilities (`image.ts`)

**Files:**
- Create: `apps/scraper/src/social/image.ts`
- Test: `apps/scraper/src/social/__tests__/image.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
// apps/scraper/src/social/__tests__/image.test.ts
import { describe, it, expect } from "vitest";
import { downloadImage, createGradientBuffer, hexToRgb } from "../image.js";

describe("hexToRgb", () => {
  it("converts hex to rgb", () => {
    expect(hexToRgb("#FF6B35")).toEqual({ r: 255, g: 107, b: 53 });
  });

  it("converts black", () => {
    expect(hexToRgb("#000000")).toEqual({ r: 0, g: 0, b: 0 });
  });
});

describe("createGradientBuffer", () => {
  it("creates a buffer with correct dimensions", async () => {
    const sharp = (await import("sharp")).default;
    const buf = await createGradientBuffer(200, 300, "#FF6B35", "#FF8F5C");
    const meta = await sharp(buf).metadata();
    expect(meta.width).toBe(200);
    expect(meta.height).toBe(300);
    expect(meta.format).toBe("png");
  });
});

describe("downloadImage", () => {
  it("returns null for invalid URL", async () => {
    const result = await downloadImage("https://invalid.nonexistent.example/img.jpg");
    expect(result).toBeNull();
  });

  it("returns null for empty URL", async () => {
    const result = await downloadImage("");
    expect(result).toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper test -- src/social/__tests__/image.test.ts
```

Expected: FAIL

- [ ] **Step 3: Write the implementation**

```typescript
// apps/scraper/src/social/image.ts
import sharp from "sharp";
import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import { mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { ImageDimensions, Platform } from "./types.js";
import { PLATFORM_DIMENSIONS, BRAND_ORANGE, BRAND_ORANGE_LIGHT } from "./types.js";

// --- Utility functions ---

export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const n = parseInt(hex.replace("#", ""), 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

export async function createGradientBuffer(
  width: number,
  height: number,
  colorTop: string,
  colorBottom: string,
): Promise<Buffer> {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  const gradient = ctx.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, colorTop);
  gradient.addColorStop(1, colorBottom);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);
  return Buffer.from(canvas.toBuffer("image/png"));
}

export async function downloadImage(url: string): Promise<Buffer | null> {
  if (!url) return null;
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(10_000),
      headers: { "User-Agent": "SGToday/1.0" },
    });
    if (!res.ok) return null;
    return Buffer.from(await res.arrayBuffer());
  } catch {
    return null;
  }
}

export function ensureOutputDir(outputDir: string): void {
  if (!existsSync(outputDir)) {
    mkdirSync(outputDir, { recursive: true });
  }
}

// --- Text rendering via @napi-rs/canvas ---

export function renderText(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
): Buffer {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d") as unknown as CanvasRenderingContext2D;
  draw(ctx, width, height);
  return Buffer.from(canvas.toBuffer("image/png"));
}

// --- Composition helpers ---

export async function compositeOnBase(
  base: Buffer,
  overlays: Array<{ input: Buffer; top?: number; left?: number }>,
): Promise<Buffer> {
  let pipeline = sharp(base);
  if (overlays.length > 0) {
    pipeline = pipeline.composite(
      overlays.map((o) => ({
        input: o.input,
        top: o.top ?? 0,
        left: o.left ?? 0,
      })),
    );
  }
  return pipeline.png().toBuffer();
}

export async function createCoverImage(
  platform: Platform,
  title: string,
  dateRange: string,
  eventImageBuffer: Buffer | null,
): Promise<Buffer> {
  const { width, height } = PLATFORM_DIMENSIONS[platform];

  // Base: event image blurred, or orange gradient
  let base: Buffer;
  if (eventImageBuffer) {
    const resized = await sharp(eventImageBuffer)
      .resize(width, height, { fit: "cover" })
      .blur(20)
      .toBuffer();
    // Dark overlay
    const overlay = await sharp({
      create: { width, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0.45 } },
    })
      .png()
      .toBuffer();
    base = await compositeOnBase(resized, [{ input: overlay }]);
  } else {
    base = await createGradientBuffer(width, height, BRAND_ORANGE, BRAND_ORANGE_LIGHT);
  }

  // Text layer
  const fontFamily = platform === "rednote" ? "Noto Sans CJK SC, sans-serif" : "Outfit, sans-serif";
  const textLayer = renderText(width, height, (ctx, w, h) => {
    // Title
    ctx.fillStyle = "white";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `bold 64px ${fontFamily}`;

    const lines = wrapText(ctx, title, w - 120);
    const lineHeight = 80;
    const startY = h / 2 - ((lines.length - 1) * lineHeight) / 2;
    for (let i = 0; i < lines.length; i++) {
      ctx.fillText(lines[i], w / 2, startY + i * lineHeight);
    }

    // Date range
    ctx.font = `32px ${fontFamily}`;
    ctx.globalAlpha = 0.7;
    ctx.fillText(dateRange, w / 2, h - 120);

    // Watermark
    ctx.font = `24px ${fontFamily}`;
    ctx.globalAlpha = 0.5;
    ctx.textAlign = "right";
    ctx.fillText("sgtoday.sg", w - 40, h - 40);
  });

  return compositeOnBase(base, [{ input: textLayer }]);
}

export async function createEventSlide(
  platform: Platform,
  index: number,
  total: number,
  title: string,
  venue: string,
  time: string,
  price: string,
  eventImageBuffer: Buffer | null,
  gradientColors: [string, string],
  categoryEmoji: string,
): Promise<Buffer> {
  const { width, height } = PLATFORM_DIMENSIONS[platform];
  const imageHeight = Math.round(height * 0.6);
  const panelHeight = height - imageHeight;

  // Top: event image or gradient
  let topPart: Buffer;
  if (eventImageBuffer) {
    topPart = await sharp(eventImageBuffer)
      .resize(width, imageHeight, { fit: "cover" })
      .toBuffer();
  } else {
    const gradBuf = await createGradientBuffer(width, imageHeight, gradientColors[0], gradientColors[1]);
    const emojiLayer = renderText(width, imageHeight, (ctx, w, h) => {
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = "120px sans-serif";
      ctx.globalAlpha = 0.2;
      ctx.fillText(categoryEmoji, w / 2, h / 2);
    });
    topPart = await compositeOnBase(gradBuf, [{ input: emojiLayer }]);
  }

  // Bottom: white panel with text
  const panelBase = await sharp({
    create: { width, height: panelHeight, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } },
  }).png().toBuffer();

  const fontFamily = platform === "rednote" ? "Noto Sans CJK SC, sans-serif" : "Outfit, sans-serif";
  const panelText = renderText(width, panelHeight, (ctx, w, h) => {
    ctx.fillStyle = "#1a1a1a";
    ctx.textAlign = "left";

    // Title
    ctx.font = `bold 44px ${fontFamily}`;
    const lines = wrapText(ctx, title, w - 100);
    for (let i = 0; i < Math.min(lines.length, 2); i++) {
      ctx.fillText(lines[i], 50, 70 + i * 56);
    }

    // Info rows
    ctx.font = `32px ${fontFamily}`;
    ctx.fillStyle = "#666";
    const infoY = 70 + Math.min(lines.length, 2) * 56 + 30;
    ctx.fillText(`📍 ${venue}`, 50, infoY);
    ctx.fillText(`🕐 ${time}`, 50, infoY + 48);
    ctx.fillText(`💰 ${price}`, 50, infoY + 96);
  });

  const panelFinal = await compositeOnBase(panelBase, [{ input: panelText }]);

  // Number badge
  const badgeLayer = renderText(width, height, (ctx) => {
    ctx.fillStyle = BRAND_ORANGE;
    ctx.beginPath();
    ctx.arc(60, 60, 32, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "white";
    ctx.font = "bold 22px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(`${index}/${total}`, 60, 60);
  });

  // Compose: top image + bottom panel
  const combined = await sharp({
    create: { width, height, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } },
  })
    .png()
    .toBuffer();

  return compositeOnBase(combined, [
    { input: topPart, top: 0, left: 0 },
    { input: panelFinal, top: imageHeight, left: 0 },
    { input: badgeLayer, top: 0, left: 0 },
  ]);
}

export async function createCtaImage(platform: Platform): Promise<Buffer> {
  const { width, height } = PLATFORM_DIMENSIONS[platform];
  const base = await createGradientBuffer(width, height, BRAND_ORANGE, BRAND_ORANGE_LIGHT);

  const isRednote = platform === "rednote";
  const fontFamily = isRednote ? "Noto Sans CJK SC, sans-serif" : "Outfit, sans-serif";
  const ctaLine1 = isRednote ? "收藏这篇笔记！" : "Save this post!";
  const ctaLine2 = isRednote ? "关注 @SGToday" : "Follow @sgtoday.sg";
  const urlLine = isRednote ? "更多活动 👉 sgtoday.sg" : "More events → sgtoday.sg";

  const textLayer = renderText(width, height, (ctx, w, h) => {
    ctx.fillStyle = "white";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    ctx.font = `bold 64px ${fontFamily}`;
    ctx.fillText(ctaLine1, w / 2, h / 2 - 80);

    ctx.font = `48px ${fontFamily}`;
    ctx.fillText(ctaLine2, w / 2, h / 2 + 20);

    ctx.font = `36px ${fontFamily}`;
    ctx.globalAlpha = 0.85;
    ctx.fillText(urlLine, w / 2, h / 2 + 120);
  });

  return compositeOnBase(base, [{ input: textLayer }]);
}

// --- Helper: word wrap ---

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.split("");
  const lines: string[] = [];
  let currentLine = "";

  for (const char of words) {
    const testLine = currentLine + char;
    const metrics = ctx.measureText(testLine);
    if (metrics.width > maxWidth && currentLine.length > 0) {
      lines.push(currentLine);
      currentLine = char;
    } else {
      currentLine = testLine;
    }
  }
  if (currentLine) lines.push(currentLine);
  return lines;
}
```

- [ ] **Step 4: Run test to verify it passes**

```bash
cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper test -- src/social/__tests__/image.test.ts
```

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/scraper/src/social/image.ts apps/scraper/src/social/__tests__/image.test.ts
git commit -m "feat(social): add image composition with sharp and @napi-rs/canvas"
```

---

### Task 6: Platform templates (`templates/rednote.ts`, `templates/instagram.ts`)

**Files:**
- Create: `apps/scraper/src/social/templates/rednote.ts`
- Create: `apps/scraper/src/social/templates/instagram.ts`

- [ ] **Step 1: Create the rednote template**

```typescript
// apps/scraper/src/social/templates/rednote.ts
import type { SelectedEvent, GeneratedText, PostOutput } from "../types.js";
import { CATEGORY_GRADIENTS } from "@sg-today/types";
import {
  createCoverImage,
  createEventSlide,
  createCtaImage,
  downloadImage,
  ensureOutputDir,
} from "../image.js";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const CATEGORY_EMOJI: Record<string, string> = {
  music: "🎵",
  food: "🍜",
  arts: "🎨",
  sports: "⚽",
  family: "👨‍👩‍👧",
  free: "🆓",
  workshops: "🎓",
  others: "📅",
};

export async function generateRednotePost(
  outputDir: string,
  events: SelectedEvent[],
  text: GeneratedText,
  dateRange: string,
  theme: string,
): Promise<PostOutput> {
  ensureOutputDir(outputDir);

  // Download all event images in parallel
  const imageBuffers = await Promise.all(
    events.map((e) => (e.image_url ? downloadImage(e.image_url) : Promise.resolve(null))),
  );

  // Cover image — use first available event image
  const firstImage = imageBuffers.find((b) => b !== null) ?? null;
  const coverBuf = await createCoverImage("rednote", text.title, dateRange, firstImage);
  writeFileSync(join(outputDir, "cover.png"), coverBuf);

  // Event slides
  const imageFiles: string[] = ["cover.png"];
  const eventOutputs: PostOutput["events"] = [];

  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    const cat = e.category[0] ?? "others";
    const gradient = (CATEGORY_GRADIENTS[cat] ?? ["#f0f0f0", "#e8e8e8"]) as [string, string];
    const emoji = CATEGORY_EMOJI[cat] ?? "📅";
    const fileName = `event-${i + 1}.png`;

    const slideBuf = await createEventSlide(
      "rednote",
      i + 1,
      events.length,
      e.title,
      e.venue,
      e.time,
      e.price,
      imageBuffers[i],
      gradient,
      emoji,
    );
    writeFileSync(join(outputDir, fileName), slideBuf);
    imageFiles.push(fileName);

    eventOutputs.push({
      title: e.title,
      venue: e.venue,
      time: e.time,
      price: e.price,
      category: e.category,
      source_url: e.source_url,
      image_file: fileName,
      has_original_image: imageBuffers[i] !== null,
    });
  }

  // CTA image
  const ctaBuf = await createCtaImage("rednote");
  writeFileSync(join(outputDir, "cta.png"), ctaBuf);
  imageFiles.push("cta.png");

  // Build post output
  const post: PostOutput = {
    platform: "rednote",
    theme: theme as PostOutput["theme"],
    generated_at: new Date().toISOString(),
    date_range: dateRange,
    title: text.title,
    text: text.text,
    tags: text.tags,
    hook_style: text.hook_style,
    highlight_event: text.highlight_event,
    images: imageFiles,
    events: eventOutputs,
  };

  writeFileSync(join(outputDir, "post.json"), JSON.stringify(post, null, 2));
  return post;
}
```

- [ ] **Step 2: Create the instagram template**

```typescript
// apps/scraper/src/social/templates/instagram.ts
import type { SelectedEvent, GeneratedText, PostOutput } from "../types.js";
import { CATEGORY_GRADIENTS } from "@sg-today/types";
import {
  createCoverImage,
  createEventSlide,
  createCtaImage,
  downloadImage,
  ensureOutputDir,
} from "../image.js";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const CATEGORY_EMOJI: Record<string, string> = {
  music: "🎵",
  food: "🍜",
  arts: "🎨",
  sports: "⚽",
  family: "👨‍👩‍👧",
  free: "🆓",
  workshops: "🎓",
  others: "📅",
};

export async function generateInstagramPost(
  outputDir: string,
  events: SelectedEvent[],
  text: GeneratedText,
  dateRange: string,
  theme: string,
): Promise<PostOutput> {
  ensureOutputDir(outputDir);

  const imageBuffers = await Promise.all(
    events.map((e) => (e.image_url ? downloadImage(e.image_url) : Promise.resolve(null))),
  );

  const firstImage = imageBuffers.find((b) => b !== null) ?? null;
  const coverBuf = await createCoverImage("instagram", text.title, dateRange, firstImage);
  writeFileSync(join(outputDir, "cover.png"), coverBuf);

  const imageFiles: string[] = ["cover.png"];
  const eventOutputs: PostOutput["events"] = [];

  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    const cat = e.category[0] ?? "others";
    const gradient = (CATEGORY_GRADIENTS[cat] ?? ["#f0f0f0", "#e8e8e8"]) as [string, string];
    const emoji = CATEGORY_EMOJI[cat] ?? "📅";
    const fileName = `slide-${i + 1}.png`;

    const slideBuf = await createEventSlide(
      "instagram",
      i + 1,
      events.length,
      e.title,
      e.venue,
      e.time,
      e.price,
      imageBuffers[i],
      gradient,
      emoji,
    );
    writeFileSync(join(outputDir, fileName), slideBuf);
    imageFiles.push(fileName);

    eventOutputs.push({
      title: e.title,
      venue: e.venue,
      time: e.time,
      price: e.price,
      category: e.category,
      source_url: e.source_url,
      image_file: fileName,
      has_original_image: imageBuffers[i] !== null,
    });
  }

  const ctaBuf = await createCtaImage("instagram");
  writeFileSync(join(outputDir, "cta.png"), ctaBuf);
  imageFiles.push("cta.png");

  const post: PostOutput = {
    platform: "instagram",
    theme: theme as PostOutput["theme"],
    generated_at: new Date().toISOString(),
    date_range: dateRange,
    title: text.title,
    text: text.text,
    tags: text.tags,
    hook_style: text.hook_style,
    highlight_event: text.highlight_event,
    images: imageFiles,
    events: eventOutputs,
  };

  writeFileSync(join(outputDir, "post.json"), JSON.stringify(post, null, 2));
  return post;
}
```

- [ ] **Step 3: Commit**

```bash
git add apps/scraper/src/social/templates/rednote.ts apps/scraper/src/social/templates/instagram.ts
git commit -m "feat(social): add rednote and instagram post generation templates"
```

---

### Task 7: CLI entry point (`generate.ts`)

**Files:**
- Create: `apps/scraper/src/social/generate.ts`

- [ ] **Step 1: Write the CLI entry point**

```typescript
// apps/scraper/src/social/generate.ts
import { THEMES, BATCH_THEMES } from "./types.js";
import type { Platform, ThemeKey } from "./types.js";
import { queryEvents, toSelectedEvent } from "./query.js";
import { generateText } from "./text.js";
import { generateRednotePost } from "./templates/rednote.js";
import { generateInstagramPost } from "./templates/instagram.js";
import { join } from "node:path";

function parseArgs(argv: string[]): {
  platform: Platform;
  themes: ThemeKey[];
  date: string;
  maxEvents: number;
} {
  const args = argv.slice(2);
  let platform: Platform = "rednote";
  let themes: ThemeKey[] = [];
  let isBatch = false;
  let date = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" });
  let maxEvents = 8;

  for (let i = 0; i < args.length; i++) {
    switch (args[i]) {
      case "--platform":
        platform = args[++i] as Platform;
        break;
      case "--theme":
        themes = [args[++i] as ThemeKey];
        break;
      case "--batch":
        isBatch = true;
        break;
      case "--date":
        date = args[++i];
        break;
      case "--max-events":
        maxEvents = parseInt(args[++i], 10);
        break;
    }
  }

  if (isBatch) themes = [...BATCH_THEMES];
  if (themes.length === 0) themes = ["weekend-guide"];

  if (!["rednote", "instagram"].includes(platform)) {
    console.error(`Invalid platform: ${platform}. Use "rednote" or "instagram".`);
    process.exit(1);
  }

  for (const t of themes) {
    if (!THEMES[t]) {
      console.error(`Invalid theme: ${t}. Valid: ${Object.keys(THEMES).join(", ")}`);
      process.exit(1);
    }
  }

  return { platform, themes, date, maxEvents };
}

async function generateSinglePost(
  platform: Platform,
  theme: ThemeKey,
  date: string,
  maxEvents: number,
): Promise<void> {
  const themeConfig = THEMES[theme];
  console.log(`\n--- Generating ${platform} / ${theme} ---`);

  // 1. Query events
  console.log(`Querying events (${themeConfig.dateFilter} / ${themeConfig.categoryFilter})...`);
  const { events, dateRange } = await queryEvents(themeConfig, maxEvents);

  if (events.length === 0) {
    console.warn(`No events found for theme "${theme}". Skipping.`);
    return;
  }

  const selected = events.map(toSelectedEvent);
  console.log(`Selected ${selected.length} events`);

  // 2. Generate text
  console.log("Generating text via Claude API...");
  const text = await generateText(platform, theme, dateRange, selected);
  console.log(`Title: "${text.title}" (hook: ${text.hook_style})`);

  // 3. Generate images + output
  const outputDir = join(
    import.meta.dirname,
    "..",
    "..",
    "output",
    "social",
    date,
    platform,
    theme,
  );

  console.log("Generating images...");
  if (platform === "rednote") {
    await generateRednotePost(outputDir, selected, text, dateRange, theme);
  } else {
    await generateInstagramPost(outputDir, selected, text, dateRange, theme);
  }

  console.log(`Done! Output: ${outputDir}`);
}

async function main(): Promise<void> {
  const { platform, themes, date, maxEvents } = parseArgs(process.argv);

  console.log(`Platform: ${platform}`);
  console.log(`Themes: ${themes.join(", ")}`);
  console.log(`Date: ${date}`);
  console.log(`Max events per post: ${maxEvents}`);

  for (const theme of themes) {
    await generateSinglePost(platform, theme, date, maxEvents);
  }

  console.log("\nAll posts generated successfully!");
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
```

- [ ] **Step 2: Test the CLI runs without crashing (dry run)**

```bash
cd /Users/huili/Projects/sg-today && pnpm tsx apps/scraper/src/social/generate.ts --platform rednote --theme weekend-free --max-events 3
```

Expected: Script runs, queries events, generates images and text (or falls back if no API key), outputs files.

- [ ] **Step 3: Verify output files exist**

```bash
ls -la apps/scraper/output/social/*/rednote/weekend-free/
```

Expected: `cover.png`, `event-1.png`, `event-2.png`, `event-3.png`, `cta.png`, `post.json`

- [ ] **Step 4: Commit**

```bash
git add apps/scraper/src/social/generate.ts
git commit -m "feat(social): add CLI entry point for post generation"
```

---

### Task 8: Create skill files

**Files:**
- Create: `.agents/skills/sg-today/sg-today-rednote/SKILL.md`
- Create: `.agents/skills/sg-today/sg-today-instagram/SKILL.md`

- [ ] **Step 1: Create the rednote skill**

```markdown
---
name: sg-today-rednote
description: Generate Xiaohongshu (RedNote) posts with auto-composed images and dynamic Chinese text from Supabase event data.
---

# SG Today — Xiaohongshu Post Generator

Generates ready-to-publish Xiaohongshu posts: cover image (1080x1440), event slides, CTA image, and Chinese caption with tags.

## Usage

Parse the user's arguments and map to CLI params:

| User input | CLI command |
|-----------|-------------|
| `weekend free` | `pnpm tsx apps/scraper/src/social/generate.ts --platform rednote --theme weekend-free` |
| `weekend` or `weekend guide` | `pnpm tsx apps/scraper/src/social/generate.ts --platform rednote --theme weekend-guide` |
| `week` or `week preview` | `pnpm tsx apps/scraper/src/social/generate.ts --platform rednote --theme week-preview` |
| `family` | `pnpm tsx apps/scraper/src/social/generate.ts --platform rednote --theme family` |
| `next week` or `next-week` | `pnpm tsx apps/scraper/src/social/generate.ts --platform rednote --theme next-week` |
| `batch` | `pnpm tsx apps/scraper/src/social/generate.ts --platform rednote --batch` |
| (no args) | `pnpm tsx apps/scraper/src/social/generate.ts --platform rednote --theme weekend-guide` |

Optional flags the user may specify:
- `--max-events N` — limit events per post (default: 8)
- `--date YYYY-MM-DD` — override the reference date

## Workflow

1. Run the CLI command from the project root (`/Users/huili/Projects/sg-today`)
2. Wait for completion — the script queries Supabase, generates images via sharp, and generates text via Claude API
3. Report results to the user:
   - Post title and hook style
   - Number of events selected
   - Number of images generated
   - Output directory path
   - If any events had no image (used gradient placeholder)
4. Open the generated `post.json` and display the caption text and tags for easy copy-paste

## Output Location

`apps/scraper/output/social/{YYYY-MM-DD}/rednote/{theme}/`

## Requirements

- `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in `.env`
- `ANTHROPIC_API_KEY` in `.env` (optional — falls back to basic text if missing)
- Chinese font (Noto Sans CJK SC) installed for image text rendering
```

- [ ] **Step 2: Create the instagram skill**

```markdown
---
name: sg-today-instagram
description: Generate Instagram posts with auto-composed images and dynamic English text from Supabase event data.
---

# SG Today — Instagram Post Generator

Generates ready-to-publish Instagram carousel posts: cover image (1080x1350), event slides, CTA image, and English caption with hashtags.

## Usage

Parse the user's arguments and map to CLI params:

| User input | CLI command |
|-----------|-------------|
| `weekend free` or `free weekend` | `pnpm tsx apps/scraper/src/social/generate.ts --platform instagram --theme weekend-free` |
| `weekend` or `weekend guide` | `pnpm tsx apps/scraper/src/social/generate.ts --platform instagram --theme weekend-guide` |
| `week` or `week preview` | `pnpm tsx apps/scraper/src/social/generate.ts --platform instagram --theme week-preview` |
| `family` | `pnpm tsx apps/scraper/src/social/generate.ts --platform instagram --theme family` |
| `next week` or `next-week` | `pnpm tsx apps/scraper/src/social/generate.ts --platform instagram --theme next-week` |
| `batch` | `pnpm tsx apps/scraper/src/social/generate.ts --platform instagram --batch` |
| (no args) | `pnpm tsx apps/scraper/src/social/generate.ts --platform instagram --theme weekend-guide` |

Optional flags the user may specify:
- `--max-events N` — limit events per post (default: 8)
- `--date YYYY-MM-DD` — override the reference date

## Workflow

1. Run the CLI command from the project root (`/Users/huili/Projects/sg-today`)
2. Wait for completion — the script queries Supabase, generates images via sharp, and generates text via Claude API
3. Report results to the user:
   - Post title and hook style
   - Number of events selected
   - Number of images generated (cover + slides + CTA)
   - Output directory path
   - If any events had no image (used gradient placeholder)
4. Open the generated `post.json` and display:
   - Caption text (for pasting into Instagram)
   - Hashtags (for pasting into first comment)

## Output Location

`apps/scraper/output/social/{YYYY-MM-DD}/instagram/{theme}/`

## Requirements

- `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in `.env`
- `ANTHROPIC_API_KEY` in `.env` (optional — falls back to basic text if missing)
```

- [ ] **Step 3: Commit**

```bash
git add .agents/skills/sg-today/sg-today-rednote/SKILL.md .agents/skills/sg-today/sg-today-instagram/SKILL.md
git commit -m "feat: add sg-today-rednote and sg-today-instagram skills"
```

---

### Task 9: Add npm script and update CLAUDE.md

**Files:**
- Modify: `apps/scraper/package.json` (add script)
- Modify: `CLAUDE.md` (document new skills)

- [ ] **Step 1: Add generate:social script to scraper package.json**

Add to the `"scripts"` section of `apps/scraper/package.json`:

```json
"generate:social": "tsx src/social/generate.ts"
```

This allows: `pnpm --filter @sg-today/scraper generate:social -- --platform rednote --theme weekend-free`

- [ ] **Step 2: Update CLAUDE.md**

Add to the **Commands** section after the scraper commands:

```markdown
# Social media post generation
cd apps/scraper && pnpm generate:social -- --platform rednote --theme weekend-free
cd apps/scraper && pnpm generate:social -- --platform instagram --batch
```

Add to the **Architecture** section:

```markdown
- `apps/scraper/src/social/` — Social media post generator: images (sharp + @napi-rs/canvas) + text (Claude API)
- `apps/scraper/output/social/` — Generated social posts (gitignored)
```

Add a new section:

```markdown
## Social Media Post Generator

- **Skills:** `/sg-today-rednote`, `/sg-today-instagram`
- **CLI:** `pnpm tsx apps/scraper/src/social/generate.ts --platform <rednote|instagram> --theme <theme> [--batch] [--max-events N]`
- **Themes:** `week-preview`, `family`, `weekend-free`, `weekend-guide`, `next-week`
- **Output:** `apps/scraper/output/social/{date}/{platform}/{theme}/` — cover.png, event-*.png, cta.png, post.json
- **Dependencies:** sharp (image composition), @napi-rs/canvas (text rendering), @anthropic-ai/sdk (Claude API)
- **Env vars:** `ANTHROPIC_API_KEY` (optional, falls back to basic text)
```

- [ ] **Step 3: Commit**

```bash
git add apps/scraper/package.json CLAUDE.md
git commit -m "docs: add social post generator to commands and architecture"
```
