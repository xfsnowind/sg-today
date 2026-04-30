# Exhibitions Redesign Implementation Plan

> **Status (2026-05-01):** SHIPPED — merged to `main` via `c0a1c8c` (not pushed). See [project memory](../../../../../.claude/projects/-Users-huili-Projects-sg-today/memory/project_exhibitions_redesign_plan.md) for deviations from this plan (rail ranking switched to lifecycle, end-card redesigned, /exhibitions got Nav+Footer + matching home hero, popover dismisses on outside click, "opened today/yesterday" copy, STB Esplanade JSON-LD enrichment).

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the current "Open Today" Featured-Grid + Dense-List + accordion on the home page with a tight horizontal scroll rail (max 8) that links to a new `/exhibitions` page grouped by type (Art / Performances / Gardens / Wildlife / Heritage / Light & Immersive / Family / Other), with chip filters and a "Visiting on..." date-range picker.

**Architecture:** Three layers. (1) Pure-function libs — `exhibition-types.ts` classifies an event into `{ type, indoorOutdoor }` from source + title; `exhibition-time.ts` returns a 5-state time display (`urgent`/`new`/`limited`/`daily`/`future`); `museum-hours.ts` extended with `getOperatingPattern()` for non-`today` date filters. (2) Shared `<ExhibitionCard>` and `<ExhibitionTimeLine>` reused by home rail and `/exhibitions`. (3) Home `<ExhibitionRail>` (replaces `OpenToday`) + new `app/exhibitions/page.tsx` with type sections, chip filters, last-chance rail.

**Tech Stack:** Next.js 15 App Router, Tailwind v4, vitest (unit), Playwright (e2e), oxlint, oxfmt. No new deps.

---

## File Structure

**New files:**
- `apps/web/lib/exhibition-types.ts` — classifier `classify(event) → { type, indoorOutdoor }`
- `apps/web/lib/exhibition-time.ts` — `getTimeDisplay(event, now) → TimeDisplay`
- `apps/web/components/exhibition-card.tsx` — shared card (image + title + venue + time line)
- `apps/web/components/exhibition-time-line.tsx` — renders 5 time states
- `apps/web/components/exhibition-rail.tsx` — home horizontal snap rail (replaces `OpenToday`)
- `apps/web/components/exhibition-end-card.tsx` — "+N more" ghost card at rail end
- `apps/web/app/exhibitions/page.tsx` — `/exhibitions` route with metadata + data fetch
- `apps/web/app/exhibitions/exhibitions-client.tsx` — interactive shell (filters, sections, last-chance rail)
- `apps/web/app/exhibitions/type-section.tsx` — single type section (header + grid)
- `apps/web/app/exhibitions/exhibition-filters.tsx` — chip filter row + visit-date picker
- `apps/web/app/exhibitions/last-chance-rail.tsx` — top urgency rail (≤7 days to end)
- `apps/web/app/exhibitions/recently-ended.tsx` — collapsed past-events section
- `apps/web/tests/exhibition-types.test.ts`
- `apps/web/tests/exhibition-time.test.ts`
- `apps/web/tests/exhibition-rail.test.tsx`
- `apps/web/tests/exhibitions-page.test.tsx`
- `apps/web/e2e/test8-exhibitions.spec.ts`

**Modified files:**
- `apps/web/lib/museum-hours.ts` — add `getOperatingPattern()`
- `apps/web/app/home-client.tsx` — swap `<OpenToday>` for `<ExhibitionRail>`
- `apps/web/components/nav.tsx` — add "Exhibitions" link
- `apps/web/app/sitemap.ts` — add `/exhibitions`
- `apps/web/app/llms.txt` — add `/exhibitions` entry
- `apps/web/components/json-ld.tsx` — add `CollectionPage` JSON-LD for `/exhibitions`
- `apps/web/tests/home-page.test.tsx` — update assertions (OpenToday → ExhibitionRail)
- `CLAUDE.md` — update Frontend features section

**Deleted files:**
- `apps/web/components/open-today.tsx` (replaced by `exhibition-rail.tsx`)

---

## Phase 1 — Foundation libraries (TDD, no UI)

### Task 1: Exhibition type classifier

**Files:**
- Create: `apps/web/lib/exhibition-types.ts`
- Create: `apps/web/tests/exhibition-types.test.ts`

- [ ] **Step 1: Write failing tests covering each source + fallback**

```ts
// apps/web/tests/exhibition-types.test.ts
import { describe, it, expect } from "vitest";
import { classify, EXHIBITION_TYPE_META } from "@/lib/exhibition-types";

const base = {
  id: "x",
  title: "",
  source: "",
  start_time: "2026-05-01T02:00:00Z",
  end_time: null,
  categories: [],
  is_free: false,
};

describe("classify", () => {
  it("natgallery → art_galleries / indoor", () => {
    expect(classify({ ...base, source: "natgallery", title: "Tang Da Wu" }))
      .toEqual({ type: "art_galleries", indoorOutdoor: "indoor" });
  });

  it("esplanade → performances / indoor", () => {
    expect(classify({ ...base, source: "esplanade", title: "Mosaic Music" }))
      .toEqual({ type: "performances", indoorOutdoor: "indoor" });
  });

  it("mandai → wildlife_nature / outdoor", () => {
    expect(classify({ ...base, source: "mandai", title: "Night Safari" }))
      .toEqual({ type: "wildlife_nature", indoorOutdoor: "outdoor" });
  });

  it("gbtb default → gardens_outdoors / outdoor", () => {
    expect(classify({ ...base, source: "gbtb", title: "Supertree Grove" }))
      .toEqual({ type: "gardens_outdoors", indoorOutdoor: "outdoor" });
  });

  it("gbtb domes → gardens_outdoors / indoor", () => {
    expect(classify({ ...base, source: "gbtb", title: "Cloud Forest Dome" }))
      .toEqual({ type: "gardens_outdoors", indoorOutdoor: "indoor" });
  });

  it("gbtb light trail → light_immersive / outdoor", () => {
    expect(classify({ ...base, source: "gbtb", title: "Light Trail at GBTB" }))
      .toEqual({ type: "light_immersive", indoorOutdoor: "outdoor" });
  });

  it("sentosa with family category → family_theme_parks / mixed", () => {
    expect(classify({ ...base, source: "sentosa", title: "Adventure Cove", categories: ["family"] }))
      .toEqual({ type: "family_theme_parks", indoorOutdoor: "mixed" });
  });

  it("visitsg with museum keyword → art_galleries / indoor", () => {
    expect(classify({ ...base, source: "visitsg", title: "Singapore Art Museum" }))
      .toEqual({ type: "art_galleries", indoorOutdoor: "indoor" });
  });

  it("visitsg with heritage keyword → heritage_culture / mixed", () => {
    expect(classify({ ...base, source: "visitsg", title: "Peranakan Heritage Trail" }))
      .toEqual({ type: "heritage_culture", indoorOutdoor: "mixed" });
  });

  it("title fallback exhibition keyword → art_galleries / indoor", () => {
    expect(classify({ ...base, source: "unknown", title: "Photography Exhibition" }))
      .toEqual({ type: "art_galleries", indoorOutdoor: "indoor" });
  });

  it("unmatched → other_experiences / mixed", () => {
    expect(classify({ ...base, source: "unknown", title: "Random Thing" }))
      .toEqual({ type: "other_experiences", indoorOutdoor: "mixed" });
  });

  it("EXHIBITION_TYPE_META covers every type", () => {
    const types = ["art_galleries", "performances", "gardens_outdoors", "wildlife_nature",
      "heritage_culture", "light_immersive", "family_theme_parks", "other_experiences"] as const;
    for (const t of types) {
      expect(EXHIBITION_TYPE_META[t]).toMatchObject({ label: expect.any(String), emoji: expect.any(String), slug: expect.any(String) });
    }
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd apps/web && pnpm vitest run tests/exhibition-types.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement classifier**

```ts
// apps/web/lib/exhibition-types.ts
import type { Event } from "@sg-today/types";

export type ExhibitionType =
  | "art_galleries"
  | "performances"
  | "gardens_outdoors"
  | "wildlife_nature"
  | "heritage_culture"
  | "light_immersive"
  | "family_theme_parks"
  | "other_experiences";

export type IndoorOutdoor = "indoor" | "outdoor" | "mixed";

export interface ExhibitionClassification {
  type: ExhibitionType;
  indoorOutdoor: IndoorOutdoor;
}

export const EXHIBITION_TYPE_META: Record<ExhibitionType, { label: string; emoji: string; slug: string; order: number }> = {
  art_galleries:      { label: "Art & Galleries",            emoji: "🎨", slug: "art-galleries",       order: 1 },
  performances:       { label: "Performances & Long Runs",   emoji: "🎭", slug: "performances",        order: 2 },
  gardens_outdoors:   { label: "Gardens, Trails & Outdoors", emoji: "🌿", slug: "gardens-outdoors",    order: 3 },
  wildlife_nature:    { label: "Wildlife & Nature",          emoji: "🦁", slug: "wildlife-nature",     order: 4 },
  heritage_culture:   { label: "Heritage & Culture",         emoji: "🏛", slug: "heritage-culture",    order: 5 },
  light_immersive:    { label: "Light, Sound & Immersive",   emoji: "✨", slug: "light-immersive",     order: 6 },
  family_theme_parks: { label: "Family & Theme Parks",       emoji: "🎢", slug: "family-theme-parks",  order: 7 },
  other_experiences:  { label: "Other Experiences",          emoji: "···", slug: "other-experiences",  order: 99 },
};

type ClassifyInput = Pick<Event, "title" | "source"> & { categories?: string[] | null };

export function classify(e: ClassifyInput): ExhibitionClassification {
  const title = (e.title ?? "").toLowerCase();
  const cats = e.categories ?? [];

  if (e.source === "natgallery") return { type: "art_galleries", indoorOutdoor: "indoor" };
  if (e.source === "esplanade")  return { type: "performances", indoorOutdoor: "indoor" };
  if (e.source === "mandai")     return { type: "wildlife_nature", indoorOutdoor: "outdoor" };

  if (e.source === "gbtb") {
    if (/\b(light|trail|festival|installation)\b/.test(title))
      return { type: "light_immersive", indoorOutdoor: "outdoor" };
    if (/\b(dome|cloud forest|flower dome)\b/.test(title))
      return { type: "gardens_outdoors", indoorOutdoor: "indoor" };
    return { type: "gardens_outdoors", indoorOutdoor: "outdoor" };
  }

  if (e.source === "sentosa") {
    if (cats.includes("family")) return { type: "family_theme_parks", indoorOutdoor: "mixed" };
    return { type: "other_experiences", indoorOutdoor: "mixed" };
  }

  if (e.source === "visitsg" || e.source === "onepa") {
    if (/\b(museum|gallery|art|exhibition)\b/.test(title))
      return { type: "art_galleries", indoorOutdoor: "indoor" };
    if (/\b(heritage|trail|peranakan|chinese|malay|indian|kampong)\b/.test(title))
      return { type: "heritage_culture", indoorOutdoor: "mixed" };
    if (/\b(garden|park|nature)\b/.test(title))
      return { type: "gardens_outdoors", indoorOutdoor: "outdoor" };
    if (/\b(zoo|wildlife|aquarium|safari)\b/.test(title))
      return { type: "wildlife_nature", indoorOutdoor: "outdoor" };
    if (/\b(show|musical|theatre|theater)\b/.test(title))
      return { type: "performances", indoorOutdoor: "indoor" };
    if (/\b(light|immersive|installation)\b/.test(title))
      return { type: "light_immersive", indoorOutdoor: "indoor" };
  }

  if (/\b(exhibition|gallery|museum)\b/.test(title))
    return { type: "art_galleries", indoorOutdoor: "indoor" };

  return { type: "other_experiences", indoorOutdoor: "mixed" };
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd apps/web && pnpm vitest run tests/exhibition-types.test.ts`
Expected: PASS — 12 tests.

- [ ] **Step 5: Commit**

```bash
git add apps/web/lib/exhibition-types.ts apps/web/tests/exhibition-types.test.ts
git commit -m "feat(web): add exhibition-type classifier with indoor/outdoor signal"
```

---

### Task 2: Time-display rules

**Files:**
- Create: `apps/web/lib/exhibition-time.ts`
- Create: `apps/web/tests/exhibition-time.test.ts`

- [ ] **Step 1: Write failing tests for 5 priority states**

```ts
// apps/web/tests/exhibition-time.test.ts
import { describe, it, expect } from "vitest";
import { getTimeDisplay } from "@/lib/exhibition-time";

const NOW = new Date("2026-05-01T02:00:00Z"); // 10:00 SGT 2026-05-01

const ev = (start: string, end: string | null) => ({
  start_time: start,
  end_time: end,
});

describe("getTimeDisplay", () => {
  it("future → opens DD MMM", () => {
    const r = getTimeDisplay(ev("2026-05-15T02:00:00Z", "2026-06-30T11:00:00Z"), NOW);
    expect(r.kind).toBe("future");
    expect(r.text).toMatch(/Opens 15 May/);
  });

  it("urgent (≤7 days to end) → Last N days · ends DAY", () => {
    const r = getTimeDisplay(ev("2026-04-01T02:00:00Z", "2026-05-04T11:00:00Z"), NOW);
    expect(r.kind).toBe("urgent");
    expect(r.text).toMatch(/Last 3 days · ends Mon/);
    expect(r.badge?.emoji).toBe("🔥");
  });

  it("ends today → Last 0 days handled gracefully", () => {
    const r = getTimeDisplay(ev("2026-04-01T02:00:00Z", "2026-05-01T11:00:00Z"), NOW);
    expect(r.kind).toBe("urgent");
    expect(r.text).toContain("ends");
  });

  it("new (started <14 days ago) → New · opened Nd ago", () => {
    const r = getTimeDisplay(ev("2026-04-27T02:00:00Z", "2026-08-30T11:00:00Z"), NOW);
    expect(r.kind).toBe("new");
    expect(r.text).toMatch(/New · opened 4d ago/);
    expect(r.badge?.emoji).toBe("✨");
  });

  it("limited (>14 days running, ends within 5 years) → Until DD MMM · Nd left", () => {
    const r = getTimeDisplay(ev("2026-01-01T02:00:00Z", "2026-08-30T11:00:00Z"), NOW);
    expect(r.kind).toBe("limited");
    expect(r.text).toMatch(/Until 30 Aug · \d+d left/);
  });

  it("permanent (no end_time) → Daily", () => {
    const r = getTimeDisplay(ev("2020-01-01T02:00:00Z", null), NOW);
    expect(r.kind).toBe("daily");
    expect(r.text).toBe("Daily");
  });

  it("permanent (end >5 years out) → Daily", () => {
    const r = getTimeDisplay(ev("2020-01-01T02:00:00Z", "2099-12-31T11:00:00Z"), NOW);
    expect(r.kind).toBe("daily");
  });

  it("urgent priority beats new (just-opened pop-up closing in 5 days)", () => {
    const r = getTimeDisplay(ev("2026-04-30T02:00:00Z", "2026-05-05T11:00:00Z"), NOW);
    expect(r.kind).toBe("urgent");
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd apps/web && pnpm vitest run tests/exhibition-time.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement time rules**

```ts
// apps/web/lib/exhibition-time.ts
const PERMANENT_THRESHOLD_DAYS = 365 * 5;
const URGENT_THRESHOLD_DAYS = 7;
const NEW_THRESHOLD_DAYS = 14;
const SGT_OFFSET_MS = 8 * 60 * 60 * 1000;

export type TimeKind = "urgent" | "new" | "limited" | "daily" | "future";

export interface TimeDisplay {
  kind: TimeKind;
  text: string;
  badge?: { emoji: string; tone: "red" | "orange" | "green" };
}

interface TimeInput {
  start_time: string;
  end_time: string | null | undefined;
}

function sgtMidnight(d: Date): number {
  const sgt = new Date(d.getTime() + SGT_OFFSET_MS);
  sgt.setUTCHours(0, 0, 0, 0);
  return sgt.getTime() - SGT_OFFSET_MS;
}

function daysBetween(a: Date, b: Date): number {
  return Math.round((sgtMidnight(b) - sgtMidnight(a)) / 86_400_000);
}

function fmtShort(d: Date): string {
  return d.toLocaleString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Singapore" });
}

function fmtWeekday(d: Date): string {
  return d.toLocaleString("en-US", { weekday: "short", timeZone: "Asia/Singapore" });
}

export function getTimeDisplay(e: TimeInput, now: Date = new Date()): TimeDisplay {
  const start = new Date(e.start_time);
  const end = e.end_time ? new Date(e.end_time) : null;

  const daysToStart = daysBetween(now, start);
  const daysToEnd = end ? daysBetween(now, end) : Infinity;
  const daysSinceStart = -daysToStart;

  // P5: future
  if (daysToStart > 0) {
    return { kind: "future", text: `Opens ${fmtShort(start)}`, badge: { emoji: "🔜", tone: "green" } };
  }

  // P1: urgent (closing within 7 days, including ending today)
  if (end && daysToEnd >= 0 && daysToEnd <= URGENT_THRESHOLD_DAYS) {
    const dayWord = daysToEnd === 1 ? "1 day" : `${daysToEnd} days`;
    return {
      kind: "urgent",
      text: `Last ${dayWord} · ends ${fmtWeekday(end)}`,
      badge: { emoji: "🔥", tone: "red" },
    };
  }

  // P2: new (just opened)
  if (daysSinceStart >= 0 && daysSinceStart < NEW_THRESHOLD_DAYS) {
    return {
      kind: "new",
      text: `New · opened ${daysSinceStart}d ago`,
      badge: { emoji: "✨", tone: "orange" },
    };
  }

  // P4: permanent
  const isPermanent = !end || daysToEnd > PERMANENT_THRESHOLD_DAYS;
  if (isPermanent) {
    return { kind: "daily", text: "Daily" };
  }

  // P3: limited
  return { kind: "limited", text: `Until ${fmtShort(end)} · ${daysToEnd}d left` };
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd apps/web && pnpm vitest run tests/exhibition-time.test.ts`
Expected: PASS — 8 tests.

- [ ] **Step 5: Commit**

```bash
git add apps/web/lib/exhibition-time.ts apps/web/tests/exhibition-time.test.ts
git commit -m "feat(web): add exhibition time-display rules with 5-state priority"
```

---

### Task 3: Operating-pattern helper for non-today filters

**Files:**
- Modify: `apps/web/lib/museum-hours.ts` (append `getOperatingPattern`)
- Modify: `apps/web/tests/museum-hours.test.ts` (or create if absent)

- [ ] **Step 1: Check if test file exists, create stub if not**

Run: `ls apps/web/tests/museum-hours.test.ts 2>/dev/null || echo missing`

If missing, create `apps/web/tests/museum-hours.test.ts` with imports.

- [ ] **Step 2: Write failing test**

```ts
// apps/web/tests/museum-hours.test.ts (add to existing or new)
import { describe, it, expect } from "vitest";
import { getOperatingPattern } from "@/lib/museum-hours";

describe("getOperatingPattern", () => {
  it("national gallery → Open daily", () => {
    expect(getOperatingPattern("National Gallery", "natgallery")).toBe("Open daily");
  });
  it("science centre (closed Mondays) → Open Tue-Sun", () => {
    expect(getOperatingPattern("Science Centre", "visitsg")).toBe("Open Tue–Sun");
  });
  it("unknown venue → Open daily (default)", () => {
    expect(getOperatingPattern("Random Venue", "visitsg")).toBe("Open daily");
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `cd apps/web && pnpm vitest run tests/museum-hours.test.ts -t getOperatingPattern`
Expected: FAIL — `getOperatingPattern is not a function`.

- [ ] **Step 4: Implement `getOperatingPattern`**

Append to `apps/web/lib/museum-hours.ts`:

```ts
const DAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function getOperatingPattern(
  venueName: string | null | undefined,
  source: string | null | undefined,
): string {
  const searchText = `${venueName ?? ""} ${source ?? ""}`.toLowerCase();
  let hours = VENUE_HOURS["default"];
  for (const [keyword, h] of Object.entries(VENUE_HOURS)) {
    if (keyword !== "default" && searchText.includes(keyword)) {
      hours = h;
      break;
    }
  }
  if (hours.closedDays.length === 0) return "Open daily";
  // Express closed days as "Open X-Y" — assume contiguous open span
  const openDays = [0, 1, 2, 3, 4, 5, 6].filter((d) => !hours.closedDays.includes(d));
  if (openDays.length === 0) return "Closed";
  return `Open ${DAY_LABELS[openDays[0]]}–${DAY_LABELS[openDays[openDays.length - 1]]}`;
}
```

- [ ] **Step 5: Run tests to verify pass**

Run: `cd apps/web && pnpm vitest run tests/museum-hours.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/web/lib/museum-hours.ts apps/web/tests/museum-hours.test.ts
git commit -m "feat(web): add getOperatingPattern for non-today exhibition filters"
```

---

## Phase 2 — Shared card components

### Task 4: `<ExhibitionTimeLine>` renders 5 states

**Files:**
- Create: `apps/web/components/exhibition-time-line.tsx`
- Test: integrated in card test (Task 5)

- [ ] **Step 1: Implement component (no separate test — covered by card)**

```tsx
// apps/web/components/exhibition-time-line.tsx
import type { TimeDisplay } from "@/lib/exhibition-time";

const TONE_CLASS = {
  red: "text-red-700",
  orange: "text-orange-700",
  green: "text-emerald-700",
} as const;

export function ExhibitionTimeLine({ display, suffix }: { display: TimeDisplay; suffix?: string }) {
  const tone = display.badge ? TONE_CLASS[display.badge.tone] : "text-[var(--color-text-muted)]";
  return (
    <p className={`text-xs leading-snug truncate ${tone}`}>
      {display.badge && <span aria-hidden className="mr-1">{display.badge.emoji}</span>}
      <span className={display.kind === "urgent" ? "font-semibold" : ""}>{display.text}</span>
      {suffix && <span className="text-[var(--color-text-muted)] font-normal"> · {suffix}</span>}
    </p>
  );
}
```

- [ ] **Step 2: Type-check**

Run: `cd apps/web && pnpm tsc --noEmit`
Expected: pass.

- [ ] **Step 3: Commit**

```bash
git add apps/web/components/exhibition-time-line.tsx
git commit -m "feat(web): add ExhibitionTimeLine component for 5-state time render"
```

---

### Task 5: `<ExhibitionCard>` shared between rail and `/exhibitions`

**Files:**
- Create: `apps/web/components/exhibition-card.tsx`
- Create: `apps/web/tests/exhibition-card.test.tsx`

- [ ] **Step 1: Write failing test**

```tsx
// apps/web/tests/exhibition-card.test.tsx
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ExhibitionCard } from "@/components/exhibition-card";
import type { Event } from "@sg-today/types";

const event: Event = {
  id: "1",
  title: "Tang Da Wu Retrospective",
  source: "natgallery",
  source_id: "1",
  source_url: "https://example.com",
  start_time: "2026-04-01T02:00:00Z",
  end_time: "2026-08-30T11:00:00Z",
  is_free: false,
  is_recurring: false,
  description: null,
  image_url: null,
  ticket_url: null,
  price_min: null,
  price_max: null,
  currency: null,
  venue: { name: "National Gallery" } as Event["venue"],
  categories: ["arts"],
  raw_date_text: null,
  review_status: null,
} as Event;

describe("<ExhibitionCard>", () => {
  it("renders title and venue", () => {
    render(<ExhibitionCard event={event} now={new Date("2026-05-01T02:00:00Z")} />);
    expect(screen.getByText("Tang Da Wu Retrospective")).toBeInTheDocument();
    expect(screen.getByText(/National Gallery/)).toBeInTheDocument();
  });

  it("renders Free pill when is_free", () => {
    render(<ExhibitionCard event={{ ...event, is_free: true }} now={new Date("2026-05-01T02:00:00Z")} />);
    expect(screen.getByText("Free")).toBeInTheDocument();
  });

  it("renders limited time line", () => {
    render(<ExhibitionCard event={event} now={new Date("2026-05-01T02:00:00Z")} />);
    expect(screen.getByText(/Until 30 Aug/)).toBeInTheDocument();
  });

  it("renders Open now status when showStatus + venue is open", () => {
    const noon = new Date("2026-05-01T04:00:00Z"); // 12:00 SGT
    render(<ExhibitionCard event={event} now={noon} showStatus />);
    expect(screen.getByText(/Open now/i)).toBeInTheDocument();
  });

  it("hides status when showStatus=false (non-today filter)", () => {
    render(<ExhibitionCard event={event} now={new Date("2026-05-01T02:00:00Z")} />);
    expect(screen.queryByText(/Open now/i)).toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify failure**

Run: `cd apps/web && pnpm vitest run tests/exhibition-card.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement card**

```tsx
// apps/web/components/exhibition-card.tsx
"use client";

import Image from "next/image";
import type { Event } from "@sg-today/types";
import { trackEvent } from "@sg-today/analytics";
import { getOpenStatus, type OpenStatus } from "@/lib/museum-hours";
import { getTimeDisplay } from "@/lib/exhibition-time";
import { ExhibitionTimeLine } from "./exhibition-time-line";

const STATUS_LABEL: Record<OpenStatus, string> = {
  open: "Open now",
  closing_soon: "Closing soon",
  opening_soon: "Opening soon",
  closed: "Closed",
};

const STATUS_TONE: Record<OpenStatus, string> = {
  open: "text-emerald-700",
  closing_soon: "text-amber-700",
  opening_soon: "text-blue-700",
  closed: "text-[var(--color-text-muted)]",
};

export function ExhibitionCard({
  event,
  now,
  showStatus = false,
  variant = "grid",
  priority = false,
}: {
  event: Event;
  now: Date;
  showStatus?: boolean;
  variant?: "grid" | "rail";
  priority?: boolean;
}) {
  const status: OpenStatus = showStatus
    ? getOpenStatus(event.title, event.source_url, event.description, now, event.venue?.name)
    : "open";
  const display = getTimeDisplay(event, now);
  const dimmed = showStatus && status === "closed";

  const widthClass = variant === "rail" ? "w-[260px] sm:w-[280px] shrink-0" : "";

  return (
    <a
      href={event.source_url || event.ticket_url || "#"}
      target="_blank"
      rel="noopener noreferrer"
      onClick={() =>
        trackEvent("exhibition_card_click", {
          event_title: event.title,
          event_source: event.source,
          is_free: event.is_free,
          time_kind: display.kind,
        })
      }
      className={`group relative flex flex-col rounded-2xl overflow-hidden bg-white border border-[var(--color-border)] hover:shadow-lg hover:-translate-y-0.5 transition-all duration-200 motion-reduce:transition-none motion-reduce:hover:translate-y-0 ${widthClass} ${dimmed ? "opacity-60 hover:opacity-90" : ""}`}
    >
      <div className="relative aspect-[4/3] overflow-hidden bg-gradient-to-br from-[var(--color-surface)] to-[var(--color-surface-warm)]">
        {event.image_url ? (
          <Image
            src={event.image_url}
            alt={event.title}
            fill
            sizes={variant === "rail" ? "280px" : "(min-width: 640px) 33vw, 50vw"}
            quality={55}
            priority={priority}
            loading={priority ? "eager" : "lazy"}
            className="object-cover group-hover:scale-[1.03] transition-transform motion-reduce:transition-none duration-500"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-4xl opacity-15">🎨</div>
        )}
        {event.is_free && (
          <span className="absolute top-3 right-3 px-2 py-1 rounded-full bg-[var(--color-orange)] text-white text-[10px] font-bold uppercase tracking-wider shadow-sm">
            Free
          </span>
        )}
      </div>

      <div className="p-3 sm:p-4">
        <h3 className="font-semibold leading-snug line-clamp-2 text-sm text-[var(--color-text-primary)] group-hover:text-[var(--color-orange)] transition-colors">
          {event.title}
        </h3>
        <p className="text-[11px] sm:text-xs text-[var(--color-text-muted)] mt-1 truncate">
          {event.venue?.name || "Singapore"}
        </p>
        <div className="mt-1.5">
          <ExhibitionTimeLine display={display} />
        </div>
        {showStatus && (
          <p className={`text-xs mt-1 font-semibold ${STATUS_TONE[status]}`}>{STATUS_LABEL[status]}</p>
        )}
      </div>
    </a>
  );
}
```

- [ ] **Step 4: Run tests to verify pass**

Run: `cd apps/web && pnpm vitest run tests/exhibition-card.test.tsx`
Expected: PASS — 5 tests.

- [ ] **Step 5: Commit**

```bash
git add apps/web/components/exhibition-card.tsx apps/web/tests/exhibition-card.test.tsx
git commit -m "feat(web): add shared ExhibitionCard with grid/rail variants"
```

---

## Phase 3 — Home rail (replaces OpenToday)

### Task 6: `<ExhibitionEndCard>` "+N more" ghost card

**Files:**
- Create: `apps/web/components/exhibition-end-card.tsx`

- [ ] **Step 1: Implement**

```tsx
// apps/web/components/exhibition-end-card.tsx
"use client";

import Link from "next/link";
import { trackEvent } from "@sg-today/analytics";

export function ExhibitionEndCard({ remaining, href = "/exhibitions" }: { remaining: number; href?: string }) {
  return (
    <Link
      href={href}
      onClick={() => trackEvent("exhibition_see_all_click", { placement: "rail_end", remaining })}
      className="group w-[260px] sm:w-[280px] shrink-0 rounded-2xl border-2 border-dashed border-[var(--color-border)] bg-[var(--color-surface)] hover:bg-[var(--color-surface-warm)] hover:border-[var(--color-orange)] transition-colors flex flex-col items-center justify-center gap-2 aspect-[4/3] sm:aspect-auto sm:min-h-[280px]"
    >
      <span className="text-3xl font-[family-name:var(--font-display)] font-extrabold text-[var(--color-orange)]">
        +{remaining}
      </span>
      <span className="text-sm font-semibold text-[var(--color-text-secondary)] group-hover:text-[var(--color-orange)] transition-colors">
        See all exhibitions →
      </span>
    </Link>
  );
}
```

- [ ] **Step 2: Type-check & commit**

Run: `cd apps/web && pnpm tsc --noEmit`

```bash
git add apps/web/components/exhibition-end-card.tsx
git commit -m "feat(web): add ExhibitionEndCard ghost card linking to /exhibitions"
```

---

### Task 7: `<ExhibitionRail>` snap-scroll rail

**Files:**
- Create: `apps/web/components/exhibition-rail.tsx`
- Create: `apps/web/tests/exhibition-rail.test.tsx`

- [ ] **Step 1: Write failing test**

```tsx
// apps/web/tests/exhibition-rail.test.tsx
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ExhibitionRail, RAIL_MAX } from "@/components/exhibition-rail";
import type { Event } from "@sg-today/types";

function mkEvent(id: string, source = "natgallery"): Event {
  return {
    id,
    title: `Exhibition ${id}`,
    source,
    source_id: id,
    source_url: `https://example.com/${id}`,
    start_time: "2026-01-01T02:00:00Z",
    end_time: "2026-12-31T11:00:00Z",
    is_free: false,
    is_recurring: false,
    description: null,
    image_url: null,
    ticket_url: null,
    price_min: null,
    price_max: null,
    currency: null,
    venue: { name: "National Gallery" } as Event["venue"],
    categories: [],
    raw_date_text: null,
    review_status: null,
  } as Event;
}

describe("<ExhibitionRail>", () => {
  it("returns null when no exhibitions", () => {
    const { container } = render(<ExhibitionRail events={[]} dateFilter="today" />);
    expect(container.firstChild).toBeNull();
  });

  it("renders up to RAIL_MAX cards plus end card when overflow", () => {
    const events = Array.from({ length: RAIL_MAX + 5 }, (_, i) => mkEvent(String(i)));
    render(<ExhibitionRail events={events} dateFilter="today" />);
    // RAIL_MAX cards visible
    expect(screen.getAllByText(/Exhibition \d+/).length).toBeLessThanOrEqual(RAIL_MAX);
    expect(screen.getByText(/See all exhibitions/)).toBeInTheDocument();
  });

  it("renders header See all link with total count", () => {
    const events = Array.from({ length: 12 }, (_, i) => mkEvent(String(i)));
    render(<ExhibitionRail events={events} dateFilter="today" />);
    expect(screen.getByRole("link", { name: /See all 12/ })).toBeInTheDocument();
  });

  it("does not render end card when count <= RAIL_MAX", () => {
    const events = Array.from({ length: 3 }, (_, i) => mkEvent(String(i)));
    render(<ExhibitionRail events={events} dateFilter="today" />);
    expect(screen.queryByText(/See all exhibitions/)).toBeNull(); // header has different text
  });
});
```

- [ ] **Step 2: Run test to verify failure**

Run: `cd apps/web && pnpm vitest run tests/exhibition-rail.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement rail**

```tsx
// apps/web/components/exhibition-rail.tsx
"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { Event, DateFilter } from "@sg-today/types";
import { trackEvent } from "@sg-today/analytics";
import { isAllDayEvent } from "@/lib/event-utils";
import { getOpenStatus, type OpenStatus } from "@/lib/museum-hours";
import { ExhibitionCard } from "./exhibition-card";
import { ExhibitionEndCard } from "./exhibition-end-card";

export const RAIL_MAX = 8;

const STATUS_PRIORITY: Record<OpenStatus, number> = {
  open: 0,
  closing_soon: 1,
  opening_soon: 2,
  closed: 3,
};

function rankForRail(e: Event, now: Date, showStatus: boolean): number {
  if (!showStatus) return 0;
  const status = getOpenStatus(e.title, e.source_url, e.description, now, e.venue?.name);
  // Prefer closing_soon (urgency) → open → free → others
  let score = STATUS_PRIORITY[status] * 10;
  if (status === "closing_soon") score -= 5;
  if (e.is_free) score -= 1;
  return score;
}

export function ExhibitionRail({
  events,
  mockNow,
  dateFilter = "today",
}: {
  events: Event[];
  mockNow?: Date;
  dateFilter?: DateFilter;
}) {
  const [tick, setTick] = useState(0);
  const showStatus = dateFilter === "today";

  useEffect(() => {
    const interval = setInterval(() => setTick((t) => t + 1), 600_000);
    return () => clearInterval(interval);
  }, []);

  const { railEvents, totalCount } = useMemo(() => {
    void tick;
    const now = mockNow ?? new Date();
    const all = events.filter((e) => isAllDayEvent(e));
    const ranked = [...all].sort((a, b) => rankForRail(a, now, showStatus) - rankForRail(b, now, showStatus));
    return { railEvents: ranked.slice(0, RAIL_MAX), totalCount: all.length };
  }, [events, mockNow, showStatus, tick]);

  if (totalCount === 0) return null;

  const remaining = totalCount - railEvents.length;
  const now = mockNow ?? new Date();

  return (
    <section className="mb-12" aria-label="Exhibitions and Attractions">
      <header className="mb-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <div className="inline-flex items-baseline gap-1.5">
            <h2 className="font-[family-name:var(--font-display)] font-extrabold text-xl sm:text-2xl tracking-tight text-[var(--color-text-primary)]">
              Exhibitions &amp; Attractions
            </h2>
            <span aria-hidden className="text-lg sm:text-xl">🏛️</span>
          </div>
          <p className="text-sm text-[var(--color-text-muted)]">{totalCount} ongoing</p>
        </div>
        <Link
          href="/exhibitions"
          onClick={() => trackEvent("exhibition_see_all_click", { placement: "rail_header", remaining: totalCount })}
          className="text-sm font-semibold text-[var(--color-orange)] hover:underline"
        >
          See all {totalCount} →
        </Link>
      </header>

      <div
        role="list"
        aria-label="Featured exhibitions"
        className="flex gap-3 overflow-x-auto snap-x snap-mandatory scroll-smooth pb-2 [scrollbar-width:thin] [-webkit-overflow-scrolling:touch]"
        style={{ scrollPaddingLeft: "16px" }}
      >
        {railEvents.map((event, i) => (
          <div key={event.id} role="listitem" className="snap-start">
            <ExhibitionCard
              event={event}
              now={now}
              showStatus={showStatus}
              variant="rail"
              priority={i < 3}
            />
          </div>
        ))}
        {remaining > 0 && (
          <div className="snap-start">
            <ExhibitionEndCard remaining={remaining} />
          </div>
        )}
      </div>
    </section>
  );
}
```

- [ ] **Step 4: Run tests to verify pass**

Run: `cd apps/web && pnpm vitest run tests/exhibition-rail.test.tsx`
Expected: PASS — 4 tests.

- [ ] **Step 5: Commit**

```bash
git add apps/web/components/exhibition-rail.tsx apps/web/tests/exhibition-rail.test.tsx
git commit -m "feat(web): add ExhibitionRail with hard cap 8 + end-card overflow"
```

---

### Task 8: Wire rail into home and remove OpenToday

**Files:**
- Modify: `apps/web/app/home-client.tsx`
- Delete: `apps/web/components/open-today.tsx`
- Modify: `apps/web/tests/home-page.test.tsx`

- [ ] **Step 1: Update home-client to use ExhibitionRail**

In `apps/web/app/home-client.tsx`:

Replace the import:
```tsx
import { OpenToday } from "@/components/open-today";
```
with:
```tsx
import { ExhibitionRail } from "@/components/exhibition-rail";
```

Replace the JSX usage:
```tsx
<OpenToday events={events} mockNow={validMockNow} dateFilter={date} />
```
with:
```tsx
<ExhibitionRail events={events} mockNow={validMockNow} dateFilter={date} />
```

- [ ] **Step 2: Update home-page test references**

In `apps/web/tests/home-page.test.tsx`, find any `OpenToday` references and rename to `ExhibitionRail`. If tests asserted "Featured Grid" / "Exhibitions & Attractions" header text, those still pass. If they asserted accordion/dense list behavior, mark obsolete and remove.

- [ ] **Step 3: Run home-page tests**

Run: `cd apps/web && pnpm vitest run tests/home-page.test.tsx`
Expected: PASS.

- [ ] **Step 4: Delete `open-today.tsx`**

```bash
rm apps/web/components/open-today.tsx
```

- [ ] **Step 5: Type-check + lint**

Run: `cd apps/web && pnpm tsc --noEmit && pnpm lint`
Expected: pass.

- [ ] **Step 6: Run full unit suite**

Run: `cd apps/web && pnpm test`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add apps/web/app/home-client.tsx apps/web/tests/home-page.test.tsx
git rm apps/web/components/open-today.tsx
git commit -m "refactor(web): replace OpenToday with ExhibitionRail on home page"
```

---

### Task 9: Add "Exhibitions" link to nav

**Files:**
- Modify: `apps/web/components/nav.tsx`

- [ ] **Step 1: Add Exhibitions link before Feedback**

In `apps/web/components/nav.tsx`, inside the right-hand `<div className="flex items-center gap-3 shrink-0">` block, before the existing `<Link href="/feedback">`, add:

```tsx
<Link
  href="/exhibitions"
  onClick={() => trackEvent("nav_exhibitions_click", { placement: "header" })}
  className="text-sm font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-orange)] transition-colors"
>
  Exhibitions
</Link>
```

- [ ] **Step 2: Type-check + commit**

Run: `cd apps/web && pnpm tsc --noEmit`

```bash
git add apps/web/components/nav.tsx
git commit -m "feat(web): add Exhibitions link to top navigation"
```

---

## Phase 4 — `/exhibitions` page core

### Task 10: Page scaffold + data fetch + metadata

**Files:**
- Create: `apps/web/app/exhibitions/page.tsx`

- [ ] **Step 1: Create page with metadata + data fetch**

```tsx
// apps/web/app/exhibitions/page.tsx
import type { Metadata } from "next";
import { getEvents } from "@sg-today/supabase-client";
import { ExhibitionsClient } from "./exhibitions-client";

export const dynamic = "force-static";
export const revalidate = 3600;

export const metadata: Metadata = {
  title: "Exhibitions & Attractions in Singapore | SG Today",
  description:
    "Browse every exhibition, museum, garden, and attraction running in Singapore right now. Filter by free, family-friendly, indoor, or your visit dates. Updated daily.",
  alternates: { canonical: "https://sgtoday.sg/exhibitions" },
  openGraph: {
    title: "Exhibitions & Attractions in Singapore",
    description: "Every exhibition and attraction running right now in Singapore.",
    url: "https://sgtoday.sg/exhibitions",
    type: "website",
  },
};

export default async function ExhibitionsPage() {
  // Fetch a wide window — exhibitions span weeks/months
  const events = await getEvents({ dateFilter: "week" });
  return <ExhibitionsClient events={events} />;
}
```

- [ ] **Step 2: Type-check (will fail until client exists)**

Run: `cd apps/web && pnpm tsc --noEmit`
Expected: error referencing `./exhibitions-client` (next task).

Skip commit until Task 11.

---

### Task 11: `<ExhibitionsClient>` skeleton with type sections

**Files:**
- Create: `apps/web/app/exhibitions/exhibitions-client.tsx`
- Create: `apps/web/app/exhibitions/type-section.tsx`
- Create: `apps/web/tests/exhibitions-page.test.tsx`

- [ ] **Step 1: Write failing test**

```tsx
// apps/web/tests/exhibitions-page.test.tsx
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ExhibitionsClient } from "@/app/exhibitions/exhibitions-client";
import type { Event } from "@sg-today/types";

function mkEvent(id: string, source: string, title = `Ev ${id}`): Event {
  return {
    id,
    title,
    source,
    source_id: id,
    source_url: `https://example.com/${id}`,
    start_time: "2026-01-01T02:00:00Z",
    end_time: "2026-12-31T11:00:00Z",
    is_free: false,
    is_recurring: false,
    description: null,
    image_url: null,
    ticket_url: null,
    price_min: null,
    price_max: null,
    currency: null,
    venue: { name: "Venue" } as Event["venue"],
    categories: [],
    raw_date_text: null,
    review_status: null,
  } as Event;
}

describe("<ExhibitionsClient>", () => {
  it("renders type sections for each non-empty type", () => {
    const events = [
      mkEvent("1", "natgallery"),
      mkEvent("2", "esplanade"),
      mkEvent("3", "mandai"),
    ];
    render(<ExhibitionsClient events={events} />);
    expect(screen.getByText(/Art & Galleries/)).toBeInTheDocument();
    expect(screen.getByText(/Performances/)).toBeInTheDocument();
    expect(screen.getByText(/Wildlife & Nature/)).toBeInTheDocument();
  });

  it("folds sparse types (<3) into Other Experiences", () => {
    const events = [
      mkEvent("1", "natgallery"),
      mkEvent("2", "esplanade"), // single performance — should fold
      ...Array.from({ length: 3 }, (_, i) => mkEvent(`a${i}`, "natgallery")),
    ];
    render(<ExhibitionsClient events={events} />);
    expect(screen.queryByText(/Performances & Long Runs/)).toBeNull();
    expect(screen.getByText(/Other Experiences/)).toBeInTheDocument();
  });

  it("renders empty state when zero exhibitions", () => {
    render(<ExhibitionsClient events={[]} />);
    expect(screen.getByText(/No exhibitions/)).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify failure**

Run: `cd apps/web && pnpm vitest run tests/exhibitions-page.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement `<TypeSection>`**

```tsx
// apps/web/app/exhibitions/type-section.tsx
"use client";

import type { Event } from "@sg-today/types";
import { ExhibitionCard } from "@/components/exhibition-card";
import { EXHIBITION_TYPE_META, type ExhibitionType } from "@/lib/exhibition-types";

export function TypeSection({
  type,
  events,
  now,
  showStatus,
}: {
  type: ExhibitionType;
  events: Event[];
  now: Date;
  showStatus: boolean;
}) {
  if (events.length === 0) return null;
  const meta = EXHIBITION_TYPE_META[type];
  return (
    <section id={meta.slug} className="mb-10" aria-label={meta.label}>
      <header className="mb-4 flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <div className="inline-flex items-baseline gap-1.5">
          <span aria-hidden className="text-lg">{meta.emoji}</span>
          <h2 className="font-[family-name:var(--font-display)] font-extrabold text-xl sm:text-2xl tracking-tight text-[var(--color-text-primary)]">
            {meta.label}
          </h2>
        </div>
        <p className="text-sm text-[var(--color-text-muted)]">{events.length} venues</p>
      </header>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {events.map((e) => (
          <ExhibitionCard key={e.id} event={e} now={now} showStatus={showStatus} variant="grid" />
        ))}
      </div>
    </section>
  );
}
```

- [ ] **Step 4: Implement `<ExhibitionsClient>`**

```tsx
// apps/web/app/exhibitions/exhibitions-client.tsx
"use client";

import { useEffect, useMemo, useState } from "react";
import type { Event } from "@sg-today/types";
import { isAllDayEvent } from "@/lib/event-utils";
import { classify, EXHIBITION_TYPE_META, type ExhibitionType } from "@/lib/exhibition-types";
import { TypeSection } from "./type-section";

const SPARSE_THRESHOLD = 3;

function bucketByType(events: Event[]): Record<ExhibitionType, Event[]> {
  const buckets: Record<ExhibitionType, Event[]> = {
    art_galleries: [], performances: [], gardens_outdoors: [], wildlife_nature: [],
    heritage_culture: [], light_immersive: [], family_theme_parks: [], other_experiences: [],
  };
  for (const e of events) {
    const { type } = classify(e);
    buckets[type].push(e);
  }
  // Fold sparse types into "other_experiences"
  for (const t of Object.keys(buckets) as ExhibitionType[]) {
    if (t === "other_experiences") continue;
    if (buckets[t].length > 0 && buckets[t].length < SPARSE_THRESHOLD) {
      buckets.other_experiences.push(...buckets[t]);
      buckets[t] = [];
    }
  }
  return buckets;
}

const TYPE_ORDER: ExhibitionType[] = (Object.keys(EXHIBITION_TYPE_META) as ExhibitionType[]).sort(
  (a, b) => EXHIBITION_TYPE_META[a].order - EXHIBITION_TYPE_META[b].order,
);

export function ExhibitionsClient({ events }: { events: Event[] }) {
  const [tick, setTick] = useState(0);
  const [now, setNow] = useState<Date>(() => new Date());

  useEffect(() => {
    setNow(new Date());
    const i = setInterval(() => setTick((t) => t + 1), 600_000);
    return () => clearInterval(i);
  }, []);
  useEffect(() => { setNow(new Date()); }, [tick]);

  const { exhibitions, buckets, totalCount, openCount } = useMemo(() => {
    const all = events.filter((e) => isAllDayEvent(e));
    const buckets = bucketByType(all);
    return { exhibitions: all, buckets, totalCount: all.length, openCount: all.length };
  }, [events]);

  if (totalCount === 0) {
    return (
      <main className="max-w-[1200px] mx-auto px-4 sm:px-10 py-10">
        <h1 className="font-[family-name:var(--font-display)] font-extrabold text-3xl sm:text-4xl">
          Exhibitions &amp; Attractions
        </h1>
        <p className="mt-4 text-[var(--color-text-muted)]">No exhibitions running right now.</p>
      </main>
    );
  }

  return (
    <main className="max-w-[1200px] mx-auto px-4 sm:px-10 py-10">
      <header className="mb-8">
        <h1 className="font-[family-name:var(--font-display)] font-extrabold text-3xl sm:text-4xl tracking-tight">
          Exhibitions &amp; Attractions
        </h1>
        <p className="mt-2 text-base text-[var(--color-text-muted)]">
          All exhibitions, museums, gardens, and attractions running in Singapore.
          {" "}
          <span className="font-semibold text-[var(--color-text-secondary)]">{totalCount} venues</span>
          {" · "}
          <span className="font-semibold text-emerald-700">{openCount} open right now</span>
        </p>
      </header>

      {TYPE_ORDER.map((type) => (
        <TypeSection key={type} type={type} events={buckets[type]} now={now} showStatus />
      ))}
    </main>
  );
}
```

- [ ] **Step 5: Run tests to verify pass**

Run: `cd apps/web && pnpm vitest run tests/exhibitions-page.test.tsx`
Expected: PASS — 3 tests.

- [ ] **Step 6: Run dev server and visit `/exhibitions`**

Run: `cd apps/web && pnpm dev` (in another terminal: open http://localhost:3000/exhibitions)
Expected: Page renders type sections with real data.

- [ ] **Step 7: Commit**

```bash
git add apps/web/app/exhibitions
git add apps/web/tests/exhibitions-page.test.tsx
git commit -m "feat(web): add /exhibitions page with type-grouped sections"
```

---

### Task 12: Last-chance rail at top of `/exhibitions`

**Files:**
- Create: `apps/web/app/exhibitions/last-chance-rail.tsx`
- Modify: `apps/web/app/exhibitions/exhibitions-client.tsx`

- [ ] **Step 1: Write the rail**

```tsx
// apps/web/app/exhibitions/last-chance-rail.tsx
"use client";

import type { Event } from "@sg-today/types";
import { ExhibitionCard } from "@/components/exhibition-card";
import { getTimeDisplay } from "@/lib/exhibition-time";

const URGENT_LIMIT = 6;

export function LastChanceRail({ events, now, showStatus }: { events: Event[]; now: Date; showStatus: boolean }) {
  const urgent = events
    .filter((e) => getTimeDisplay(e, now).kind === "urgent")
    .slice(0, URGENT_LIMIT);
  if (urgent.length === 0) return null;
  return (
    <section className="mb-10" aria-label="Last chance — closing soon">
      <header className="mb-4 flex items-baseline gap-3">
        <span aria-hidden className="text-lg">🔥</span>
        <h2 className="font-[family-name:var(--font-display)] font-extrabold text-xl sm:text-2xl tracking-tight text-red-700">
          Last chance
        </h2>
        <p className="text-sm text-[var(--color-text-muted)]">closing within 7 days · {urgent.length}</p>
      </header>
      <div className="flex gap-3 overflow-x-auto snap-x snap-mandatory pb-2 [scrollbar-width:thin]">
        {urgent.map((e, i) => (
          <div key={e.id} className="snap-start">
            <ExhibitionCard event={e} now={now} showStatus={showStatus} variant="rail" priority={i < 2} />
          </div>
        ))}
      </div>
    </section>
  );
}
```

- [ ] **Step 2: Wire it into client (top, before type sections)**

In `apps/web/app/exhibitions/exhibitions-client.tsx`, import and place before `{TYPE_ORDER.map(...)}`:

```tsx
import { LastChanceRail } from "./last-chance-rail";

// inside JSX, before TYPE_ORDER.map:
<LastChanceRail events={exhibitions} now={now} showStatus />
```

- [ ] **Step 3: Run unit tests**

Run: `cd apps/web && pnpm vitest run tests/exhibitions-page.test.tsx`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add apps/web/app/exhibitions/last-chance-rail.tsx apps/web/app/exhibitions/exhibitions-client.tsx
git commit -m "feat(web): add Last chance rail to /exhibitions for urgency surfacing"
```

---

### Task 13: Recently-ended collapsed section

**Files:**
- Create: `apps/web/app/exhibitions/recently-ended.tsx`
- Modify: `apps/web/app/exhibitions/page.tsx` (fetch wider window)
- Modify: `apps/web/app/exhibitions/exhibitions-client.tsx`

- [ ] **Step 1: Update page.tsx to fetch ended events too**

In `apps/web/app/exhibitions/page.tsx`, replace the `getEvents` call:

```tsx
const events = await getEvents({ dateFilter: "week", includeEndedDays: 30 }).catch(() => getEvents({ dateFilter: "week" }));
```

> If `getEvents` doesn't support `includeEndedDays`, skip the fetch widening here and skip Task 13's "ended within 30 days" requirement; instead, render only events whose `end_time < now`. Document the limitation.

- [ ] **Step 2: Implement RecentlyEnded**

```tsx
// apps/web/app/exhibitions/recently-ended.tsx
"use client";

import type { Event } from "@sg-today/types";
import { ExhibitionCard } from "@/components/exhibition-card";

export function RecentlyEnded({ events, now }: { events: Event[]; now: Date }) {
  const past = events.filter((e) => e.end_time && new Date(e.end_time).getTime() < now.getTime());
  if (past.length === 0) return null;
  return (
    <details className="mt-12 border-t border-[var(--color-border)] pt-8">
      <summary className="cursor-pointer list-none inline-flex items-center gap-2 text-sm font-semibold text-[var(--color-text-muted)] hover:text-[var(--color-orange)]">
        Recently ended ({past.length})
      </summary>
      <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 opacity-60">
        {past.slice(0, 12).map((e) => (
          <ExhibitionCard key={e.id} event={e} now={now} variant="grid" />
        ))}
      </div>
    </details>
  );
}
```

- [ ] **Step 3: Wire into client (after type sections)**

In `exhibitions-client.tsx`, import + place after the `TYPE_ORDER.map`:

```tsx
import { RecentlyEnded } from "./recently-ended";

<RecentlyEnded events={events} now={now} />
```

- [ ] **Step 4: Type-check + tests + commit**

Run: `cd apps/web && pnpm tsc --noEmit && pnpm vitest run`
Expected: pass.

```bash
git add apps/web/app/exhibitions/recently-ended.tsx apps/web/app/exhibitions/exhibitions-client.tsx apps/web/app/exhibitions/page.tsx
git commit -m "feat(web): add Recently ended collapsed section to /exhibitions"
```

---

## Phase 5 — Filters + visit-date picker

### Task 14: Chip filter row (Open now / Free / Family / Indoor / Outdoor)

**Files:**
- Create: `apps/web/app/exhibitions/exhibition-filters.tsx`
- Modify: `apps/web/app/exhibitions/exhibitions-client.tsx`

- [ ] **Step 1: Define filter types and component**

```tsx
// apps/web/app/exhibitions/exhibition-filters.tsx
"use client";

export type FilterKey = "open" | "free" | "family" | "indoor" | "outdoor";

export interface FilterCounts {
  open: number;
  free: number;
  family: number;
  indoor: number;
  outdoor: number;
}

const LABEL: Record<FilterKey, string> = {
  open: "Open now",
  free: "Free",
  family: "Family",
  indoor: "Indoor",
  outdoor: "Outdoor",
};

export function ExhibitionFilters({
  active,
  counts,
  onToggle,
  onClear,
}: {
  active: Set<FilterKey>;
  counts: FilterCounts;
  onToggle: (k: FilterKey) => void;
  onClear: () => void;
}) {
  const keys: FilterKey[] = ["open", "free", "family", "indoor", "outdoor"];
  return (
    <div className="mb-8 flex flex-wrap items-center gap-2">
      {keys.map((k) => {
        const isOn = active.has(k);
        return (
          <button
            key={k}
            type="button"
            onClick={() => onToggle(k)}
            aria-pressed={isOn}
            className={`px-3 py-1.5 rounded-full text-sm font-semibold border transition-colors ${
              isOn
                ? "bg-[var(--color-orange)] text-white border-[var(--color-orange)]"
                : "bg-white text-[var(--color-text-secondary)] border-[var(--color-border)] hover:border-[var(--color-orange)]"
            }`}
          >
            {LABEL[k]} · {counts[k]}
          </button>
        );
      })}
      {active.size > 0 && (
        <button
          type="button"
          onClick={onClear}
          className="ml-1 text-xs font-semibold text-[var(--color-text-muted)] hover:text-[var(--color-orange)] underline"
        >
          Clear
        </button>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Wire filtering into client**

In `apps/web/app/exhibitions/exhibitions-client.tsx`:

```tsx
import { ExhibitionFilters, type FilterKey, type FilterCounts } from "./exhibition-filters";
import { classify } from "@/lib/exhibition-types";
import { getOpenStatus } from "@/lib/museum-hours";

// inside ExhibitionsClient:
const [active, setActive] = useState<Set<FilterKey>>(new Set());

const filtered = useMemo(() => {
  if (active.size === 0) return exhibitions;
  return exhibitions.filter((e) => {
    if (active.has("free") && !e.is_free) return false;
    if (active.has("family") && !e.categories?.includes("family")) return false;
    const { indoorOutdoor } = classify(e);
    if (active.has("indoor") && indoorOutdoor === "outdoor") return false;
    if (active.has("outdoor") && indoorOutdoor === "indoor") return false;
    if (active.has("open")) {
      const status = getOpenStatus(e.title, e.source_url, e.description, now, e.venue?.name);
      if (status !== "open") return false;
    }
    return true;
  });
}, [exhibitions, active, now]);

const counts: FilterCounts = useMemo(() => ({
  open: exhibitions.filter((e) => getOpenStatus(e.title, e.source_url, e.description, now, e.venue?.name) === "open").length,
  free: exhibitions.filter((e) => e.is_free).length,
  family: exhibitions.filter((e) => e.categories?.includes("family")).length,
  indoor: exhibitions.filter((e) => classify(e).indoorOutdoor !== "outdoor").length,
  outdoor: exhibitions.filter((e) => classify(e).indoorOutdoor !== "indoor").length,
}), [exhibitions, now]);

const buckets = useMemo(() => bucketByType(filtered), [filtered]);
```

Then render filters after header, and use `buckets` from `filtered` instead of `exhibitions`. When `active.size > 0`, show flat grid instead of type sections:

```tsx
<ExhibitionFilters active={active} counts={counts} onToggle={(k) => {
  setActive((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });
}} onClear={() => setActive(new Set())} />

{active.size === 0 ? (
  TYPE_ORDER.map((type) => <TypeSection key={type} type={type} events={buckets[type]} now={now} showStatus />)
) : (
  <section className="mb-10">
    <p className="text-sm text-[var(--color-text-muted)] mb-4">{filtered.length} matching</p>
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
      {filtered.map((e) => <ExhibitionCard key={e.id} event={e} now={now} showStatus variant="grid" />)}
    </div>
  </section>
)}
```

- [ ] **Step 3: Add filter test**

In `apps/web/tests/exhibitions-page.test.tsx` add:

```tsx
import { fireEvent } from "@testing-library/react";

it("clicking Free chip filters to free events only", () => {
  const events = [
    { ...mkEvent("1", "natgallery"), is_free: true },
    { ...mkEvent("2", "natgallery"), is_free: false, title: "Paid Show" },
  ];
  render(<ExhibitionsClient events={events} />);
  fireEvent.click(screen.getByRole("button", { name: /Free · 1/ }));
  expect(screen.queryByText("Paid Show")).toBeNull();
});
```

- [ ] **Step 4: Run all tests**

Run: `cd apps/web && pnpm vitest run`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/app/exhibitions/exhibition-filters.tsx apps/web/app/exhibitions/exhibitions-client.tsx apps/web/tests/exhibitions-page.test.tsx
git commit -m "feat(web): add chip filters (open/free/family/indoor/outdoor) to /exhibitions"
```

---

### Task 15: URL state sync for filters

**Files:**
- Modify: `apps/web/app/exhibitions/exhibitions-client.tsx`

- [ ] **Step 1: Sync `active` Set ↔ `?filter=` query param**

Add to top of `ExhibitionsClient`:

```tsx
import { useRouter, useSearchParams } from "next/navigation";

const ALL_KEYS: FilterKey[] = ["open", "free", "family", "indoor", "outdoor"];

function parseFilterParam(s: string | null): Set<FilterKey> {
  if (!s) return new Set();
  const ks = s.split(",").filter((k): k is FilterKey => (ALL_KEYS as string[]).includes(k));
  return new Set(ks);
}
```

Replace `useState<Set<FilterKey>>(new Set())` with:

```tsx
const router = useRouter();
const searchParams = useSearchParams();
const [active, setActiveState] = useState<Set<FilterKey>>(() => parseFilterParam(searchParams.get("filter")));

const setActive = (next: Set<FilterKey> | ((prev: Set<FilterKey>) => Set<FilterKey>)) => {
  setActiveState((prev) => {
    const n = typeof next === "function" ? next(prev) : next;
    const value = Array.from(n).join(",");
    const params = new URLSearchParams(searchParams.toString());
    if (value) params.set("filter", value); else params.delete("filter");
    router.replace(`/exhibitions${params.toString() ? `?${params}` : ""}`, { scroll: false });
    return n;
  });
};
```

- [ ] **Step 2: Type-check**

Run: `cd apps/web && pnpm tsc --noEmit`
Expected: pass.

- [ ] **Step 3: Manual verification**

Run dev: `cd apps/web && pnpm dev` → click Free chip → URL becomes `?filter=free` → reload → Free is still active.

- [ ] **Step 4: Commit**

```bash
git add apps/web/app/exhibitions/exhibitions-client.tsx
git commit -m "feat(web): sync exhibition chip filters to URL ?filter= for shareability"
```

---

### Task 16: "Visiting on..." date-range picker

**Files:**
- Create: `apps/web/app/exhibitions/visit-date-picker.tsx`
- Modify: `apps/web/app/exhibitions/exhibitions-client.tsx`

- [ ] **Step 1: Implement picker as a popover chip**

```tsx
// apps/web/app/exhibitions/visit-date-picker.tsx
"use client";

import { useState } from "react";

export interface VisitRange {
  from: string | null; // YYYY-MM-DD
  to: string | null;
}

export function VisitDatePicker({
  value,
  onChange,
}: {
  value: VisitRange;
  onChange: (r: VisitRange) => void;
}) {
  const [open, setOpen] = useState(false);
  const isActive = !!value.from;
  const label = value.from && value.to ? `${value.from} → ${value.to}` : value.from ?? "Visiting on…";
  return (
    <div className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className={`px-3 py-1.5 rounded-full text-sm font-semibold border transition-colors ${
          isActive
            ? "bg-[var(--color-orange)] text-white border-[var(--color-orange)]"
            : "bg-white text-[var(--color-text-secondary)] border-[var(--color-border)] hover:border-[var(--color-orange)]"
        }`}
      >
        📅 {label}
      </button>
      {open && (
        <div className="absolute z-20 mt-2 left-0 p-4 rounded-xl bg-white border border-[var(--color-border)] shadow-lg flex flex-col gap-2 min-w-[260px]">
          <label className="text-xs text-[var(--color-text-muted)]">
            From
            <input
              type="date"
              value={value.from ?? ""}
              onChange={(e) => onChange({ from: e.target.value || null, to: value.to })}
              className="block mt-1 w-full px-2 py-1 border border-[var(--color-border)] rounded"
            />
          </label>
          <label className="text-xs text-[var(--color-text-muted)]">
            To
            <input
              type="date"
              value={value.to ?? ""}
              onChange={(e) => onChange({ from: value.from, to: e.target.value || null })}
              className="block mt-1 w-full px-2 py-1 border border-[var(--color-border)] rounded"
            />
          </label>
          <div className="flex gap-2 mt-2">
            <button type="button" className="text-xs underline" onClick={() => { onChange({ from: null, to: null }); setOpen(false); }}>
              Clear
            </button>
            <button type="button" className="ml-auto text-xs font-semibold" onClick={() => setOpen(false)}>
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Wire into client (filter alongside chips)**

Add to `ExhibitionsClient`:

```tsx
import { VisitDatePicker, type VisitRange } from "./visit-date-picker";

const [visit, setVisit] = useState<VisitRange>(() => ({
  from: searchParams.get("from"),
  to: searchParams.get("to"),
}));

// extend filtered to apply visit range:
const visitFiltered = useMemo(() => {
  if (!visit.from && !visit.to) return filtered;
  const from = visit.from ? new Date(`${visit.from}T00:00:00+08:00`).getTime() : -Infinity;
  const to = visit.to ? new Date(`${visit.to}T23:59:59+08:00`).getTime() : Infinity;
  return filtered.filter((e) => {
    const start = new Date(e.start_time).getTime();
    const end = e.end_time ? new Date(e.end_time).getTime() : Infinity;
    return start <= to && end >= from;
  });
}, [filtered, visit]);
```

Render `<VisitDatePicker>` next to chips, and use `visitFiltered` instead of `filtered` for buckets/grid.

- [ ] **Step 3: Add URL sync for visit range** (analogous to filter sync)

```tsx
const updateVisit = (r: VisitRange) => {
  setVisit(r);
  const params = new URLSearchParams(searchParams.toString());
  if (r.from) params.set("from", r.from); else params.delete("from");
  if (r.to) params.set("to", r.to); else params.delete("to");
  router.replace(`/exhibitions${params.toString() ? `?${params}` : ""}`, { scroll: false });
};
```

Pass `updateVisit` to `<VisitDatePicker onChange={updateVisit} />`.

- [ ] **Step 4: Manual smoke test**

Run dev → set visit dates → list narrows → URL has `?from=2026-06-15&to=2026-06-20`.

- [ ] **Step 5: Commit**

```bash
git add apps/web/app/exhibitions/visit-date-picker.tsx apps/web/app/exhibitions/exhibitions-client.tsx
git commit -m "feat(web): add Visiting on... date-range picker to /exhibitions"
```

---

## Phase 6 — SEO + integration

### Task 17: Add `/exhibitions` to sitemap and llms.txt

**Files:**
- Modify: `apps/web/app/sitemap.ts`
- Modify: `apps/web/app/llms.txt/route.ts` (or wherever llms.txt is defined)

- [ ] **Step 1: Open sitemap.ts and add `/exhibitions` entry**

Add to the sitemap array:

```ts
{
  url: "https://sgtoday.sg/exhibitions",
  lastModified: new Date(),
  changeFrequency: "daily",
  priority: 0.8,
}
```

- [ ] **Step 2: Add to llms.txt**

Find the llms.txt route/file and add an entry:

```
- [Exhibitions & Attractions](https://sgtoday.sg/exhibitions): Every museum, gallery, garden, and attraction running in Singapore right now, grouped by type with chip filters and a "Visiting on..." date range.
```

- [ ] **Step 3: Build & verify**

Run: `cd apps/web && pnpm build`
Expected: succeeds with `/exhibitions` in build output.

- [ ] **Step 4: Commit**

```bash
git add apps/web/app/sitemap.ts apps/web/app/llms.txt
git commit -m "feat(web): add /exhibitions to sitemap and llms.txt"
```

---

### Task 18: CollectionPage JSON-LD

**Files:**
- Modify: `apps/web/components/json-ld.tsx`
- Modify: `apps/web/app/exhibitions/page.tsx`

- [ ] **Step 1: Add a `CollectionPageJsonLd` export**

In `apps/web/components/json-ld.tsx` (append):

```tsx
export function CollectionPageJsonLd({
  url,
  name,
  description,
  itemCount,
}: {
  url: string;
  name: string;
  description: string;
  itemCount: number;
}) {
  const data = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    url,
    name,
    description,
    isPartOf: { "@type": "WebSite", url: "https://sgtoday.sg", name: "SG Today" },
    mainEntity: { "@type": "ItemList", numberOfItems: itemCount },
  };
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }} />;
}
```

- [ ] **Step 2: Use it in `exhibitions/page.tsx`**

```tsx
import { CollectionPageJsonLd } from "@/components/json-ld";

// inside default export, before <ExhibitionsClient>:
<CollectionPageJsonLd
  url="https://sgtoday.sg/exhibitions"
  name="Exhibitions & Attractions in Singapore"
  description="All exhibitions, museums, gardens, and attractions running in Singapore."
  itemCount={events.filter((e) => /* same filter */ true).length}
/>
```

- [ ] **Step 3: Type-check + commit**

Run: `cd apps/web && pnpm tsc --noEmit`

```bash
git add apps/web/components/json-ld.tsx apps/web/app/exhibitions/page.tsx
git commit -m "feat(web): add CollectionPage JSON-LD to /exhibitions"
```

---

### Task 19: Static crawler markup (LLM-friendly)

**Files:**
- Modify: `apps/web/app/exhibitions/page.tsx`

- [ ] **Step 1: Render hidden static event list for crawlers**

In `apps/web/app/exhibitions/page.tsx`, after `<CollectionPageJsonLd>`:

```tsx
import { StaticEventsForCrawlers } from "@/components/static-events";

// before <ExhibitionsClient>:
<StaticEventsForCrawlers events={events.slice(0, 30)} />
```

(`StaticEventsForCrawlers` already exists per CLAUDE.md.)

- [ ] **Step 2: Build + verify HTML contains text**

Run: `cd apps/web && pnpm build && grep -c 'sr-only' .next/server/app/exhibitions.html 2>/dev/null || echo "check next build output"`

- [ ] **Step 3: Commit**

```bash
git add apps/web/app/exhibitions/page.tsx
git commit -m "feat(web): add static event markup to /exhibitions for LLM crawlers"
```

---

## Phase 7 — E2E + cleanup

### Task 20: E2E tests for home rail and `/exhibitions`

**Files:**
- Create: `apps/web/e2e/test8-exhibitions.spec.ts`

- [ ] **Step 1: Write E2E suite**

```ts
// apps/web/e2e/test8-exhibitions.spec.ts
import { test, expect } from "@playwright/test";

test.describe("Home exhibition rail", () => {
  test("rail renders and See all link points to /exhibitions", async ({ page }) => {
    await page.goto("/?mockDate=2026-05-01T10:00:00");
    const rail = page.getByRole("list", { name: "Featured exhibitions" });
    await expect(rail).toBeVisible();
    const seeAll = page.getByRole("link", { name: /See all \d+/ });
    await expect(seeAll).toHaveAttribute("href", "/exhibitions");
  });

  test("end card links to /exhibitions when overflow", async ({ page }) => {
    await page.goto("/?mockDate=2026-05-01T10:00:00");
    const endCard = page.getByText(/See all exhibitions/);
    if (await endCard.count() > 0) {
      await endCard.first().click();
      await expect(page).toHaveURL(/\/exhibitions/);
    }
  });
});

test.describe("/exhibitions page", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/exhibitions");
  });

  test("renders H1 and at least one type section", async ({ page }) => {
    await expect(page.getByRole("heading", { level: 1, name: /Exhibitions/ })).toBeVisible();
    const sections = page.locator("section[aria-label]");
    await expect(sections.first()).toBeVisible();
  });

  test("Free chip filter narrows the list and updates URL", async ({ page }) => {
    const freeChip = page.getByRole("button", { name: /Free ·/ });
    await freeChip.click();
    await expect(page).toHaveURL(/filter=free/);
    await expect(page.getByText(/matching/)).toBeVisible();
  });

  test("Visiting date picker updates URL with from/to", async ({ page }) => {
    await page.getByRole("button", { name: /Visiting on/ }).click();
    await page.locator('input[type="date"]').first().fill("2026-06-15");
    await page.locator('input[type="date"]').nth(1).fill("2026-06-20");
    await page.getByRole("button", { name: "Done" }).click();
    await expect(page).toHaveURL(/from=2026-06-15.*to=2026-06-20/);
  });

  test("nav has Exhibitions link", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("link", { name: "Exhibitions" })).toBeVisible();
  });
});
```

- [ ] **Step 2: Run e2e**

Run: `cd apps/web && pnpm test:e2e -- test8-exhibitions.spec.ts`
Expected: PASS — 5 tests.

- [ ] **Step 3: Commit**

```bash
git add apps/web/e2e/test8-exhibitions.spec.ts
git commit -m "test(web): add e2e coverage for exhibition rail and /exhibitions page"
```

---

### Task 21: Update CLAUDE.md

**Files:**
- Modify: `CLAUDE.md`

- [ ] **Step 1: Update "Frontend features" section**

Replace the old "Exhibitions & Attractions" section bullet (the one starting with `"Exhibitions & Attractions" section — featured grid (top 3 by status...)`) with:

```markdown
- "Exhibitions & Attractions" home rail — horizontal snap-scroll, hard cap of 8 cards (`RAIL_MAX` in `components/exhibition-rail.tsx`), ranked by status (closing_soon → open → free → others). Header has "See all N →" link to `/exhibitions`; rail end has a "+N more" ghost card (`exhibition-end-card.tsx`) when overflow. Time line per card uses 5-state priority: urgent (🔥 ≤7d to end) > new (✨ <14d since open) > limited (Until DD MMM · Nd left) > daily (permanent) > future (Opens DD MMM). Logic in `lib/exhibition-time.ts`. Status only shown when `dateFilter==="today"`.
- `/exhibitions` page — type-grouped index. 8 types: Art & Galleries / Performances / Gardens & Outdoors / Wildlife & Nature / Heritage & Culture / Light & Immersive / Family & Theme Parks / Other. Classification in `lib/exhibition-types.ts` (source-first, title fallback, returns `{ type, indoorOutdoor }`). Sparse types (<3 events) auto-fold into "Other Experiences". Top "Last chance" rail surfaces events ending within 7 days. Bottom `<details>` "Recently ended" archive. Chip filters (Open now / Free / Family / Indoor / Outdoor) sync to `?filter=` URL. "Visiting on..." date-range picker syncs to `?from=&to=`. CollectionPage JSON-LD + StaticEventsForCrawlers for SEO + LLM citations.
```

- [ ] **Step 2: Commit**

```bash
git add CLAUDE.md
git commit -m "docs: update CLAUDE.md for exhibition rail + /exhibitions redesign"
```

---

### Task 22: Final pre-commit verification

- [ ] **Step 1: Run full TypeScript check**

Run: `cd apps/web && pnpm tsc --noEmit`
Expected: no errors.

- [ ] **Step 2: Run lint**

Run: `cd apps/web && pnpm lint`
Expected: no errors.

- [ ] **Step 3: Run unit tests**

Run: `cd apps/web && pnpm test`
Expected: all PASS.

- [ ] **Step 4: Run e2e (full suite)**

Run: `cd apps/web && pnpm test:e2e`
Expected: all PASS.

- [ ] **Step 5: Production build**

Run: `cd apps/web && pnpm build`
Expected: success.

- [ ] **Step 6: Manual smoke check**

Run: `cd apps/web && pnpm dev`. Verify:
- Home rail shows ≤8 cards with end-card when overflow
- "See all N" header link goes to `/exhibitions`
- `/exhibitions` shows type sections with Last chance rail at top
- Chip filters narrow list + update URL
- "Visiting on..." picker filters by date range + URL
- "Recently ended" expands at bottom
- Nav shows "Exhibitions" link

- [ ] **Step 7: Final cleanup commit (if any docs/spec updates)**

```bash
git status
# If any pending docs:
git add -A
git commit -m "chore: tie off exhibitions redesign — docs + lints"
```

---

## Self-review notes

**Spec coverage (this conversation's brainstorm):**
- ✅ Home rail max 8 with end-card → Task 6, 7, 8
- ✅ "See all N" header link → Task 7
- ✅ Nav link → Task 9
- ✅ Type-based grouping (8 types) → Task 1, 11
- ✅ Sparse-type folding (<3 → Other) → Task 11
- ✅ Last chance rail → Task 12
- ✅ Recently ended bottom → Task 13
- ✅ Chip filters with counts → Task 14
- ✅ URL state sync → Task 15
- ✅ Visiting on… date picker → Task 16
- ✅ Time-display 5 states → Task 2, 4
- ✅ Operating-pattern for non-today → Task 3
- ✅ SEO (sitemap + llms.txt + JSON-LD + static markup) → Task 17, 18, 19
- ✅ E2E coverage → Task 20
- ✅ CLAUDE.md updated → Task 21

**Type-consistency check:** `ExhibitionType` (Task 1) is referenced by Tasks 11, 14 — names match. `TimeDisplay` / `TimeKind` (Task 2) referenced by Tasks 4, 5, 12 — match. `FilterKey` / `FilterCounts` (Task 14) referenced by Task 15 — match. `VisitRange` (Task 16) self-contained.

**Not in scope (intentional):**
- District grouping (no data)
- Programmatic SEO sub-pages `/exhibitions/[type]` (deferred — slugs are reserved in `EXHIBITION_TYPE_META`)
- Per-event landing pages
- Persisting venue→indoor/outdoor in DB (kept in code map for now)
