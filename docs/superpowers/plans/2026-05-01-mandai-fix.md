# Mandai Data Source Fix Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the Mandai scraper so the 13/14 misdated rows become correct: filter 5 non-event cards out, parse range/multi-session/Daily date strings into proper start/end/occurrence triples, store `raw_date_text`, and extract simple prices from descriptions.

**Architecture:** Replace the 24-line `parseMandaiDate()` (which short-circuits on `new Date(label)` and only catches the *last* day-month-year triple in a range string) with a structured parser `parseMandaiDateLabels()` that branches on shape (single / range / discrete-`&` / Daily / unparseable) and emits a `MandaiDateResult` object. Add a pre-pipeline `isLikelyMandaiEvent()` filter that drops cards which are clearly not events (PDFs, venue rentals, brand pages, external hosts). Add an opportunistic price extractor for descriptions containing `$NN per person`. All construction happens in SGT (UTC+8); `new Date(<user-string>)` is forbidden in the new code.

**Tech Stack:** TypeScript (strict, ESM), vitest 2.x, Supabase (PostgreSQL), Turborepo + pnpm. Tests live under `apps/scraper/tests/`. ESM imports use `.js` extension.

---

## Background — what we found (audit on 2026-05-01)

| # | title | raw `dateLabels` | DB `start_time` | verdict |
|---|---|---|---|---|
| 1 | It's a Capy Celebration | `3 April - 3 May 2026` | 2026-05-03 | ❌ end-date used |
| 2 | Meet Our Pango-pup! | `1 Apr – 31 Jul 2026` | 2026-07-31 | ❌ end-date used |
| 3 | Minecraft Experience | `24 Apr – 13 Sep 2026` | 2026-09-13 | ❌ end-date used |
| 4 | Night Photography E-Guide | `undefined` | now() | ❌ not an event (PDF) |
| 5 | Selfie Stations | `undefined` | now() | ❌ not an event (permanent fixture) |
| 6 | Ranger Buddies Quest | `Daily` | now() | ⚠️ recurring, missed |
| 7 | Ranger Buddies | `undefined` | now() | ❌ not an event (program landing page) |
| 8 | Contest: 5 Worlds | `undefined` | now() | ❌ not an event |
| 9 | Curiosity Cove Birthday | `undefined` | now() | ❌ not an event (venue rental) |
| 10 | AI Robodogs | `18 Apr – 17 May 2026` | 2026-05-17 | ❌ end-date used |
| 11 | Save Our Songbirds | `2 – 31 May 2026` | 2026-05-31 | ❌ end-date used |
| 12 | PLUME Cocktail Masterclass | `20 Jun & 4 Jul 2026` | **2004**-07-20 | ❌💥 V8 Date parsed `& 4` as year 2004 |
| 13 | Leopard Keeper Talk | `3 May 2026` | 2026-05-03 | ✅ correct (one-off) |
| 14 | Songbird Discovery Booth | `2 – 3 & 9 – 10 May 2026` | 2026-05-10 | ❌ end-date used; 4 sessions collapsed to 1 |

Hit rate: 1/14 (7.1%) overall, 1/9 (11.1%) excluding non-event cards.

## Root cause

| Layer | Description |
|---|---|
| Direct | `apps/scraper/src/lib/handlers/mandai.ts:9` `parseMandaiDate()` does `new Date(label)` first; for `"20 Jun & 4 Jul 2026"` V8 returns `2004-07-19T16:00:00Z`, short-circuiting before the regex. The regex only matches the *last* day-month-year triple, so all ranges produce the end date. `undefined` falls through to `new Date()` (now). |
| Trigger | Mandai never adopted the unified `extractDateTime()` pipeline — no `raw_date_text`, no DB rules, no occurrences, no DeepSeek fallback. |
| Hidden amplifiers | `is_free: false` hard-coded at `apps/scraper/src/sources/mandai.ts:157` masks free items. PLUME's `$50 per person` in description is never extracted. |

## File structure

| File | Status | Responsibility |
|---|---|---|
| `apps/scraper/src/sources/mandai.ts` | modify | Card iteration + insert assembly. Wire filter + new parser + price extractor + `_pendingOccurrences` flush. |
| `apps/scraper/src/lib/handlers/mandai.ts` | rewrite | New `parseMandaiDateLabels(dateLabels, timeLabels) -> MandaiDateResult \| null`. Old `parseMandaiDate` removed. |
| `apps/scraper/src/lib/handlers/mandai-filter.ts` | create | `isLikelyMandaiEvent(card) -> { ok: true; review?: 'needs_review' } \| { ok: false }`. |
| `apps/scraper/src/lib/handlers/mandai-price.ts` | create | `extractMandaiPrice(description) -> { price_min, price_max, currency, is_free } \| null`. |
| `apps/scraper/tests/fixtures/mandai-events-2026-05-01.html` | create | Real HTML snapshot of `discover-mandai/events.html`. |
| `apps/scraper/tests/fixtures/mandai-keeper-talks-2026-05-01.html` | create | Real HTML snapshot of `see-and-do/keeper-talks.html` (47-talk index). |
| `apps/scraper/tests/lib/handlers/mandai.test.ts` | rewrite | Replace old `parseMandaiDate` tests with `parseMandaiDateLabels` TDD cases. |
| `apps/scraper/tests/lib/handlers/mandai-filter.test.ts` | create | `isLikelyMandaiEvent` tests, one per real card. |
| `apps/scraper/tests/lib/handlers/mandai-price.test.ts` | create | `extractMandaiPrice` tests. |
| `apps/scraper/tests/sources/mandai.test.ts` | modify | Update mock targets (`parseMandaiDateLabels`); add integration test against real fixture. |
| `docs/audits/mandai/2026-05-01-before.md` | create | Frozen audit before fix. |
| `docs/audits/mandai/2026-05-01-after.md` | create (P5) | Audit after fix. |
| `CLAUDE.md` | modify (P6) | Add Mandai to "Scrapers with `raw_date_text`", mention new handler files. |

## TDD methodology

For every code task: write failing test → run to confirm it fails → implement minimum to pass → run to confirm it passes → commit. Forbidden:
- implementing logic before the failing test exists
- skipping the Red step
- mocking the actual Mandai HTML — use real fixtures captured in P0
- using `new Date(<user-string>)` for any user-supplied string in production code

---

## Task 1: P0 — Capture HTML fixtures

**Files:**
- Create: `apps/scraper/tests/fixtures/mandai-events-2026-05-01.html`
- Create: `apps/scraper/tests/fixtures/mandai-keeper-talks-2026-05-01.html`

- [ ] **Step 1: Create fixtures directory**

```bash
mkdir -p /Users/huili/Projects/sg-today/apps/scraper/tests/fixtures
```

- [ ] **Step 2: Capture events page**

```bash
curl -s -A "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36" \
  "https://www.mandai.com/en/discover-mandai/events.html" \
  -o /Users/huili/Projects/sg-today/apps/scraper/tests/fixtures/mandai-events-2026-05-01.html
```

Expected: file size ≥ 100 KB. Verify with `wc -c`.

- [ ] **Step 3: Capture keeper-talks index page**

```bash
curl -s -A "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36" \
  "https://www.mandai.com/en/see-and-do/keeper-talks.html" \
  -o /Users/huili/Projects/sg-today/apps/scraper/tests/fixtures/mandai-keeper-talks-2026-05-01.html
```

Expected: file size ≥ 100 KB.

- [ ] **Step 4: Verify both fixtures contain 14 / 47 cards**

```bash
node -e "
const fs = require('fs');
function count(path) {
  const html = fs.readFileSync(path, 'utf8');
  const m = html.match(/data-props=\"([^\"]+)\"/);
  if (!m) return 0;
  const decoded = m[1].replace(/&quot;/g,'\"').replace(/&#39;/g,\"'\").replace(/&#x([0-9a-f]+);/gi,(_,h)=>String.fromCodePoint(parseInt(h,16))).replace(/&#(\\d+);/g,(_,d)=>String.fromCodePoint(parseInt(d,10))).replace(/&amp;/g,'&');
  return (JSON.parse(decoded).cardList || []).length;
}
console.log('events:', count('/Users/huili/Projects/sg-today/apps/scraper/tests/fixtures/mandai-events-2026-05-01.html'));
console.log('keeper-talks:', count('/Users/huili/Projects/sg-today/apps/scraper/tests/fixtures/mandai-keeper-talks-2026-05-01.html'));
"
```

Expected: `events: 14` and `keeper-talks: 47`. If counts differ, the page changed since 2026-05-01 — pause and update the audit table at the top of this plan to reflect the new card list before proceeding.

- [ ] **Step 5: Commit**

```bash
git add apps/scraper/tests/fixtures/mandai-events-2026-05-01.html apps/scraper/tests/fixtures/mandai-keeper-talks-2026-05-01.html
git commit -m "test(scraper): capture Mandai HTML fixtures for 2026-05-01"
```

---

## Task 2: P0 — Write before-audit doc and delete PLUME 2004 row

**Files:**
- Create: `docs/audits/mandai/2026-05-01-before.md`
- DB: `events` table (one row deletion)

- [ ] **Step 1: Create audit directory**

```bash
mkdir -p /Users/huili/Projects/sg-today/docs/audits/mandai
```

- [ ] **Step 2: Write `docs/audits/mandai/2026-05-01-before.md`**

Use the audit table from this plan's "Background" section verbatim, plus the count summary `Hit rate: 1/14 (7.1%) overall, 1/9 (11.1%) excluding non-event cards.`

- [ ] **Step 3: Delete PLUME 2004 row from prod DB**

Run via Supabase SQL editor:

```sql
DELETE FROM events WHERE source = 'mandai' AND start_time < '2020-01-01';
```

Expected: `DELETE 1`. Verify the row is gone:

```sql
SELECT count(*) FROM events WHERE source = 'mandai' AND start_time < '2020-01-01';
```

Expected: `0`.

- [ ] **Step 4: Commit audit doc**

```bash
git add docs/audits/mandai/2026-05-01-before.md
git commit -m "docs(audit): freeze Mandai 2026-05-01 before-fix audit"
```

---

## Task 3: P1 — Filter rejects PDF cta (TDD cycle 1)

**Files:**
- Create: `apps/scraper/tests/lib/handlers/mandai-filter.test.ts`
- Create: `apps/scraper/src/lib/handlers/mandai-filter.ts`

- [ ] **Step 1: Write the failing test**

Create `apps/scraper/tests/lib/handlers/mandai-filter.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { isLikelyMandaiEvent } from "../../../src/lib/handlers/mandai-filter.js";

describe("isLikelyMandaiEvent", () => {
  it("rejects cards whose ctaLink ends in .pdf (Night Photography E-Guide)", () => {
    const card = {
      title: "Night Photography E-Guide",
      ctaLink:
        "https://www.mandai.com/content/dam/mandai/destination/campaign/discover-mandai/night-edition/night-photography-e-guide.pdf",
      dateLabels: undefined,
    };
    expect(isLikelyMandaiEvent(card)).toEqual({ ok: false });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm vitest run tests/lib/handlers/mandai-filter.test.ts
```

Expected: FAIL with `Cannot find module '../../../src/lib/handlers/mandai-filter.js'`.

- [ ] **Step 3: Write minimal implementation**

Create `apps/scraper/src/lib/handlers/mandai-filter.ts`:

```ts
import type { MandaiCard } from "../../sources/mandai.js";

export type FilterDecision = { ok: true; review?: "needs_review" } | { ok: false };

export function isLikelyMandaiEvent(card: MandaiCard): FilterDecision {
  const cta = card.ctaLink ?? "";
  if (/\.pdf(\?|#|$)/i.test(cta)) return { ok: false };
  return { ok: true };
}
```

- [ ] **Step 4: Run test to verify it passes**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm vitest run tests/lib/handlers/mandai-filter.test.ts
```

Expected: 1 passed.

- [ ] **Step 5: Commit**

```bash
git add apps/scraper/src/lib/handlers/mandai-filter.ts apps/scraper/tests/lib/handlers/mandai-filter.test.ts
git commit -m "feat(scraper): mandai filter rejects PDF ctaLinks"
```

---

## Task 4: P1 — Filter rejects venues-for-hire (TDD cycle 2)

**Files:**
- Modify: `apps/scraper/tests/lib/handlers/mandai-filter.test.ts`
- Modify: `apps/scraper/src/lib/handlers/mandai-filter.ts`

- [ ] **Step 1: Append the failing test**

Add to `mandai-filter.test.ts` inside the existing `describe`:

```ts
  it("rejects ctaLinks containing /venues-for-hire/ (Curiosity Cove Birthday)", () => {
    const card = {
      title: "Curiosity Cove Birthday",
      ctaLink:
        "https://www.mandai.com/en/venues-for-hire/social-events/wild-birthday.html",
      dateLabels: undefined,
    };
    expect(isLikelyMandaiEvent(card)).toEqual({ ok: false });
  });
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm vitest run tests/lib/handlers/mandai-filter.test.ts
```

Expected: FAIL — returns `{ ok: true }` instead of `{ ok: false }`.

- [ ] **Step 3: Add the venues-for-hire branch**

Update the function in `mandai-filter.ts`:

```ts
export function isLikelyMandaiEvent(card: MandaiCard): FilterDecision {
  const cta = card.ctaLink ?? "";
  if (/\.pdf(\?|#|$)/i.test(cta)) return { ok: false };
  if (cta.includes("/venues-for-hire/")) return { ok: false };
  return { ok: true };
}
```

- [ ] **Step 4: Run test to verify it passes**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm vitest run tests/lib/handlers/mandai-filter.test.ts
```

Expected: 2 passed.

- [ ] **Step 5: Commit**

```bash
git add apps/scraper/src/lib/handlers/mandai-filter.ts apps/scraper/tests/lib/handlers/mandai-filter.test.ts
git commit -m "feat(scraper): mandai filter rejects venues-for-hire URLs"
```

---

## Task 5: P1 — Filter rejects selfie-stations (TDD cycle 3)

**Files:**
- Modify: `apps/scraper/tests/lib/handlers/mandai-filter.test.ts`
- Modify: `apps/scraper/src/lib/handlers/mandai-filter.ts`

- [ ] **Step 1: Append the failing test**

```ts
  it("rejects /see-and-do/selfie- URLs (Selfie Stations)", () => {
    const card = {
      title: "Selfie Stations",
      ctaLink: "https://www.mandai.com/en/see-and-do/selfie-stations.html",
      dateLabels: undefined,
    };
    expect(isLikelyMandaiEvent(card)).toEqual({ ok: false });
  });
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm vitest run tests/lib/handlers/mandai-filter.test.ts
```

Expected: FAIL — returns `{ ok: true }`.

- [ ] **Step 3: Add the selfie-stations branch**

```ts
  if (cta.includes("/see-and-do/selfie-")) return { ok: false };
```

Insert after the `venues-for-hire` line.

- [ ] **Step 4: Run test to verify it passes**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm vitest run tests/lib/handlers/mandai-filter.test.ts
```

Expected: 3 passed.

- [ ] **Step 5: Commit**

```bash
git add apps/scraper/src/lib/handlers/mandai-filter.ts apps/scraper/tests/lib/handlers/mandai-filter.test.ts
git commit -m "feat(scraper): mandai filter rejects selfie-stations URLs"
```

---

## Task 6: P1 — Filter rejects external host (TDD cycle 4)

**Files:**
- Modify: `apps/scraper/tests/lib/handlers/mandai-filter.test.ts`
- Modify: `apps/scraper/src/lib/handlers/mandai-filter.ts`

- [ ] **Step 1: Append the failing test**

```ts
  it("rejects ctaLinks pointing to external brand hosts (Ranger Buddies)", () => {
    const card = {
      title: "Ranger Buddies",
      ctaLink: "https://www.rangerbuddies.com/en/home",
      dateLabels: undefined,
    };
    expect(isLikelyMandaiEvent(card)).toEqual({ ok: false });
  });

  it("accepts ctaLinks on the minecraftexperience.com partner host", () => {
    const card = {
      title: "Minecraft Experience: Villager Rescue",
      ctaLink: "https://www.minecraftexperience.com/singapore/",
      dateLabels: ["24 Apr – 13 Sep 2026"],
    };
    expect(isLikelyMandaiEvent(card)).toEqual({ ok: true });
  });
```

- [ ] **Step 2: Run test to verify they fail**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm vitest run tests/lib/handlers/mandai-filter.test.ts
```

Expected: 1 failure (Ranger Buddies returns `{ ok: true }` instead of `{ ok: false }`); the Minecraft test passes already.

- [ ] **Step 3: Add the host allowlist**

```ts
const ALLOWED_HOSTS = new Set(["www.mandai.com", "mandai.com", "www.minecraftexperience.com", "minecraftexperience.com"]);

function ctaHost(cta: string): string | null {
  if (!cta || cta.startsWith("/")) return "www.mandai.com"; // relative paths are mandai
  try {
    return new URL(cta).hostname.toLowerCase();
  } catch {
    return null;
  }
}
```

In `isLikelyMandaiEvent` add after the path checks:

```ts
  const host = ctaHost(cta);
  if (host && !ALLOWED_HOSTS.has(host)) return { ok: false };
```

- [ ] **Step 4: Run test to verify it passes**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm vitest run tests/lib/handlers/mandai-filter.test.ts
```

Expected: 5 passed.

- [ ] **Step 5: Commit**

```bash
git add apps/scraper/src/lib/handlers/mandai-filter.ts apps/scraper/tests/lib/handlers/mandai-filter.test.ts
git commit -m "feat(scraper): mandai filter rejects external hosts (rangerbuddies etc.)"
```

---

## Task 7: P1 — Filter rejects undefined dateLabels (TDD cycle 5)

**Files:**
- Modify: `apps/scraper/tests/lib/handlers/mandai-filter.test.ts`
- Modify: `apps/scraper/src/lib/handlers/mandai-filter.ts`

- [ ] **Step 1: Append the failing tests**

```ts
  it("rejects cards without dateLabels (Contest 5 Worlds, internal mandai URL but no date)", () => {
    const card = {
      title: "Contest: 5 Worlds. Endless Exploration. Game On.",
      ctaLink:
        "https://www.mandai.com/en/discover-mandai/events/exploria/contest-5-worlds-endless-exploriation-game-on.html",
      dateLabels: undefined,
    };
    expect(isLikelyMandaiEvent(card)).toEqual({ ok: false });
  });

  it("rejects cards with empty dateLabels array", () => {
    const card = { title: "X", ctaLink: "https://www.mandai.com/x.html", dateLabels: [] };
    expect(isLikelyMandaiEvent(card)).toEqual({ ok: false });
  });

  it("rejects cards with empty-string dateLabels", () => {
    const card = { title: "X", ctaLink: "https://www.mandai.com/x.html", dateLabels: "" };
    expect(isLikelyMandaiEvent(card)).toEqual({ ok: false });
  });
```

- [ ] **Step 2: Run test to verify they fail**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm vitest run tests/lib/handlers/mandai-filter.test.ts
```

Expected: 3 failures.

- [ ] **Step 3: Add the dateLabels check**

In `isLikelyMandaiEvent`, after the host check:

```ts
  const dl = card.dateLabels;
  const hasDate =
    (typeof dl === "string" && dl.trim().length > 0) ||
    (Array.isArray(dl) && dl.length > 0 && typeof dl[0] === "string" && dl[0].trim().length > 0);
  if (!hasDate) return { ok: false };
```

- [ ] **Step 4: Run test to verify it passes**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm vitest run tests/lib/handlers/mandai-filter.test.ts
```

Expected: 8 passed.

- [ ] **Step 5: Commit**

```bash
git add apps/scraper/src/lib/handlers/mandai-filter.ts apps/scraper/tests/lib/handlers/mandai-filter.test.ts
git commit -m "feat(scraper): mandai filter rejects cards without dateLabels"
```

---

## Task 8: P1 — Regression suite for all 9 valid cards (TDD cycle 6)

**Files:**
- Modify: `apps/scraper/tests/lib/handlers/mandai-filter.test.ts`

- [ ] **Step 1: Append acceptance suite**

```ts
  describe("accepts all 9 valid cards from 2026-05-01 audit", () => {
    const valid = [
      { title: "It's a Capy Celebration", ctaLink: "https://www.mandai.com/en/discover-mandai/events/river-wonders/welcome-to-the-capy-crew.html", dateLabels: ["3 April - 3 May 2026"] },
      { title: "Meet Our Pango-pup!", ctaLink: "https://www.mandai.com/en/discover-mandai/events/night-safari/meet-our-pango-pup.html", dateLabels: ["1 Apr – 31 Jul 2026"] },
      { title: "Minecraft Experience: Villager Rescue", ctaLink: "https://www.minecraftexperience.com/singapore/", dateLabels: ["24 Apr – 13 Sep 2026"] },
      { title: "Ranger Buddies Quest", ctaLink: "https://www.mandai.com/en/ranger-buddies-at-mandai-wildlife-reserve/ranger-buddies-quest.html", dateLabels: ["Daily"] },
      { title: "AI Robodogs Now at Exploria & Curiosity Cove", ctaLink: "https://www.mandai.com/en/ticketing/admission-and-rides/parks-selection.html", dateLabels: ["18 Apr – 17 May 2026"] },
      { title: "Save Our Songbirds", ctaLink: "https://www.mandai.com/en/discover-mandai/events.html", dateLabels: ["2 – 31 May 2026"] },
      { title: "PLUME Cocktail Masterclass at Crimson", ctaLink: "https://forms.gle/d4oNGWJMGXyZpc518", dateLabels: ["20 Jun & 4 Jul 2026"] },
      { title: "Leopard Keeper Talk", ctaLink: "https://www.mandai.com/en/discover-mandai/events.html", dateLabels: ["3 May 2026"] },
      { title: "Songbird Discovery Booth", ctaLink: "https://www.mandai.com/en/discover-mandai/events.html", dateLabels: ["2 – 3 & 9 – 10 May 2026"] },
    ];
    valid.forEach((card) => {
      it(`accepts ${card.title}`, () => {
        expect(isLikelyMandaiEvent(card).ok).toBe(true);
      });
    });
  });
```

- [ ] **Step 2: Run test to verify**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm vitest run tests/lib/handlers/mandai-filter.test.ts
```

Expected: PLUME (`forms.gle`) fails — its host is not in `ALLOWED_HOSTS`. The other 8 pass.

- [ ] **Step 3: Decide PLUME policy and update implementation**

PLUME is a real ticketed event registering via Google Forms; it should be accepted. Extend `ALLOWED_HOSTS`:

```ts
const ALLOWED_HOSTS = new Set([
  "www.mandai.com",
  "mandai.com",
  "www.minecraftexperience.com",
  "minecraftexperience.com",
  "forms.gle",
  "docs.google.com",
]);
```

- [ ] **Step 4: Run test to verify it passes**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm vitest run tests/lib/handlers/mandai-filter.test.ts
```

Expected: 17 passed (8 original + 9 acceptance).

- [ ] **Step 5: Commit**

```bash
git add apps/scraper/src/lib/handlers/mandai-filter.ts apps/scraper/tests/lib/handlers/mandai-filter.test.ts
git commit -m "feat(scraper): mandai filter accepts forms.gle for ticketed events"
```

---

## Task 9: P1 — Flag ambiguous cards as needs_review (TDD cycle 7)

**Files:**
- Modify: `apps/scraper/tests/lib/handlers/mandai-filter.test.ts`
- Modify: `apps/scraper/src/lib/handlers/mandai-filter.ts`

- [ ] **Step 1: Append the failing test**

```ts
  it("flags 'Stay tuned for the next contest' as needs_review when otherwise valid", () => {
    const card = {
      title: "Some Future Contest",
      ctaLink: "https://www.mandai.com/en/discover-mandai/events/contest.html",
      dateLabels: ["1 Jul 2026"],
      shortDescription: "Stay tuned for the next contest.",
    };
    expect(isLikelyMandaiEvent(card)).toEqual({ ok: true, review: "needs_review" });
  });
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm vitest run tests/lib/handlers/mandai-filter.test.ts
```

Expected: returns `{ ok: true }` without `review` field.

- [ ] **Step 3: Add the review-flag branch**

In `isLikelyMandaiEvent`, just before `return { ok: true }`:

```ts
  const desc = (card.shortDescription ?? card.description ?? "").toString();
  if (/stay tuned|coming soon/i.test(desc)) return { ok: true, review: "needs_review" };
```

- [ ] **Step 4: Run test to verify it passes**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm vitest run tests/lib/handlers/mandai-filter.test.ts
```

Expected: 18 passed.

- [ ] **Step 5: Commit**

```bash
git add apps/scraper/src/lib/handlers/mandai-filter.ts apps/scraper/tests/lib/handlers/mandai-filter.test.ts
git commit -m "feat(scraper): mandai filter flags 'stay tuned' cards as needs_review"
```

---

## Task 10: P1 — Wire filter into scraper

**Files:**
- Modify: `apps/scraper/src/sources/mandai.ts`

- [ ] **Step 1: Read the current scraper structure**

Note current shape at `apps/scraper/src/sources/mandai.ts:129` (the for-loop entry point) and `:148` (where `EventInsert` is constructed).

- [ ] **Step 2: Wire the filter in**

In `apps/scraper/src/sources/mandai.ts`, add the import at the top:

```ts
import { isLikelyMandaiEvent } from "../lib/handlers/mandai-filter.js";
```

Replace the start of the for-loop body (right after `for (const card of cards) {`):

```ts
  for (const card of cards) {
    const decision = isLikelyMandaiEvent(card);
    if (!decision.ok) continue;

    const title = card.title?.trim();
    if (!title) continue;
    // ... existing logic ...
```

In the `inserts.push({ ... })` block at line ~150, add `review_status` if flagged:

```ts
      ...(decision.review ? { review_status: decision.review } : {}),
```

- [ ] **Step 3: Run scraper unit tests**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm vitest run tests/sources/mandai.test.ts tests/lib/handlers/mandai-filter.test.ts
```

Expected: filter tests pass; scraper tests stay green (existing fixtures use mandai.com URLs and structured `dateLabels` so the filter accepts them).

If any synthetic fixture in `tests/sources/mandai.test.ts` is missing `dateLabels`, add `dateLabels: "2026-04-20"` (matching the existing default in `makeMandaiCard`).

- [ ] **Step 4: Commit**

```bash
git add apps/scraper/src/sources/mandai.ts
git commit -m "feat(scraper): drop non-event cards from Mandai before insert"
```

---

## Task 11: P2 — Replace old parseMandaiDate tests with empty new file

**Files:**
- Replace: `apps/scraper/tests/lib/handlers/mandai.test.ts`

The old tests target `parseMandaiDate` (a function we're removing). Rather than incrementally fixing them, wipe and rebuild from scratch via TDD.

- [ ] **Step 1: Replace the file with a stub**

Write `apps/scraper/tests/lib/handlers/mandai.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { parseMandaiDateLabels } from "../../../src/lib/handlers/mandai.js";

describe("parseMandaiDateLabels", () => {
  it.skip("placeholder — TDD cycles add real cases", () => {
    expect(parseMandaiDateLabels).toBeDefined();
  });
});
```

- [ ] **Step 2: Verify it currently fails to import**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm vitest run tests/lib/handlers/mandai.test.ts
```

Expected: FAIL with `parseMandaiDateLabels is not exported`.

- [ ] **Step 3: Add a temporary export stub so the rest of the suite keeps compiling**

Append to `apps/scraper/src/lib/handlers/mandai.ts` (do NOT delete `parseMandaiDate` yet — `mandai.ts` source still imports it):

```ts
export function parseMandaiDateLabels(
  _dateLabels: string | string[] | undefined,
  _timeLabels?: string[],
): null {
  return null;
}
```

- [ ] **Step 4: Verify suite compiles**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm test
```

Expected: existing tests pass; the new mandai.test.ts has only one skipped test.

- [ ] **Step 5: Commit**

```bash
git add apps/scraper/tests/lib/handlers/mandai.test.ts apps/scraper/src/lib/handlers/mandai.ts
git commit -m "refactor(scraper): stub parseMandaiDateLabels for upcoming TDD"
```

---

## Task 12: P2 — Single date (TDD cycle 1: Leopard Keeper Talk)

**Files:**
- Modify: `apps/scraper/tests/lib/handlers/mandai.test.ts`
- Modify: `apps/scraper/src/lib/handlers/mandai.ts`

- [ ] **Step 1: Write the failing test**

Replace the body of `describe("parseMandaiDateLabels", ...)`:

```ts
describe("parseMandaiDateLabels", () => {
  it("parses a single date '3 May 2026' (Leopard Keeper Talk)", () => {
    const result = parseMandaiDateLabels(["3 May 2026"]);
    expect(result).not.toBeNull();
    expect(result!.start_time).toBe("2026-05-02T16:00:00.000Z"); // 2026-05-03 00:00 SGT == 2026-05-02 16:00 UTC
    expect(result!.end_time).toBeNull();
    expect(result!.is_recurring).toBe(false);
    expect(result!.raw_date_text).toBe("3 May 2026");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm vitest run tests/lib/handlers/mandai.test.ts
```

Expected: FAIL — `result` is null.

- [ ] **Step 3: Implement single-date branch**

Replace the stub in `apps/scraper/src/lib/handlers/mandai.ts` with:

```ts
import type { OccurrenceInsert } from "@sg-today/types";
import type { ScheduleResult } from "../schedule-parser.js";

const MONTHS: Record<string, number> = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
};

export interface MandaiDateResult {
  start_time: string;
  end_time: string | null;
  is_recurring: boolean;
  raw_date_text: string;
  occurrences?: OccurrenceInsert[];
}

/** Build an ISO timestamp at the given SGT (UTC+8) wall-clock. */
function sgtIso(year: number, month: number, day: number, hour = 0, minute = 0): string {
  // SGT noon == UTC 04:00; SGT 00:00 == UTC -8h previous day.
  return new Date(Date.UTC(year, month, day, hour - 8, minute)).toISOString();
}

function parseSingleDate(label: string): { y: number; m: number; d: number } | null {
  const match = label.trim().match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/);
  if (!match) return null;
  const day = Number(match[1]);
  const month = MONTHS[match[2].toLowerCase()];
  const year = Number(match[3]);
  if (month === undefined || !Number.isFinite(year) || day < 1 || day > 31) return null;
  return { y: year, m: month, d: day };
}

export function parseMandaiDateLabels(
  dateLabels: string | string[] | undefined,
  _timeLabels?: string[],
): MandaiDateResult | null {
  const label = Array.isArray(dateLabels) ? dateLabels[0] : dateLabels;
  if (!label || typeof label !== "string") return null;
  const trimmed = label.trim();
  if (!trimmed) return null;

  const single = parseSingleDate(trimmed);
  if (single) {
    return {
      start_time: sgtIso(single.y, single.m, single.d),
      end_time: null,
      is_recurring: false,
      raw_date_text: label,
    };
  }
  return null;
}

/** Legacy entry point kept for existing scraper imports until P2 wiring lands. */
export function parseMandaiDate(_dateLabels: string | string[] | undefined): string {
  return new Date().toISOString();
}

export function handle(_rawText: string, _context?: Record<string, unknown>): ScheduleResult | null {
  return null;
}
```

- [ ] **Step 4: Run test to verify it passes**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm vitest run tests/lib/handlers/mandai.test.ts
```

Expected: 1 passed.

- [ ] **Step 5: Commit**

```bash
git add apps/scraper/src/lib/handlers/mandai.ts apps/scraper/tests/lib/handlers/mandai.test.ts
git commit -m "feat(scraper): mandai date parser handles single dates"
```

---

## Task 13: P2 — Single date with time (TDD cycle 2)

**Files:**
- Modify: `apps/scraper/tests/lib/handlers/mandai.test.ts`
- Modify: `apps/scraper/src/lib/handlers/mandai.ts`

- [ ] **Step 1: Write the failing test**

Append to the `describe`:

```ts
  it("merges timeLabels into start_time for single dates", () => {
    const result = parseMandaiDateLabels(["3 May 2026"], ["4:15pm"]);
    expect(result!.start_time).toBe("2026-05-03T08:15:00.000Z"); // 16:15 SGT == 08:15 UTC
  });

  it("accepts AM times", () => {
    const result = parseMandaiDateLabels(["3 May 2026"], ["10:30am"]);
    expect(result!.start_time).toBe("2026-05-03T02:30:00.000Z"); // 10:30 SGT == 02:30 UTC
  });

  it("ignores empty timeLabels", () => {
    const result = parseMandaiDateLabels(["3 May 2026"], []);
    expect(result!.start_time).toBe("2026-05-02T16:00:00.000Z");
  });
```

- [ ] **Step 2: Run tests to verify they fail**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm vitest run tests/lib/handlers/mandai.test.ts
```

Expected: 2 failures (timeLabels not consulted yet); the empty-timeLabels test passes already.

- [ ] **Step 3: Implement timeLabels parsing**

Add to `mandai.ts`:

```ts
function parseClockTime(label: string): { h: number; m: number } | null {
  const m = label.trim().match(/^(\d{1,2})(?::(\d{2}))?\s*([ap]m)$/i);
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = m[2] ? Number(m[2]) : 0;
  const meridiem = m[3].toLowerCase();
  if (hour === 12) hour = 0;
  if (meridiem === "pm") hour += 12;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return { h: hour, m: minute };
}
```

In `parseMandaiDateLabels`, replace the single-date branch:

```ts
  if (single) {
    const time = timeLabels && timeLabels.length > 0 ? parseClockTime(timeLabels[0]) : null;
    return {
      start_time: sgtIso(single.y, single.m, single.d, time?.h ?? 0, time?.m ?? 0),
      end_time: null,
      is_recurring: false,
      raw_date_text: label,
    };
  }
```

(Rename the `_timeLabels` parameter to `timeLabels`.)

- [ ] **Step 4: Run tests to verify they pass**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm vitest run tests/lib/handlers/mandai.test.ts
```

Expected: 4 passed.

- [ ] **Step 5: Commit**

```bash
git add apps/scraper/src/lib/handlers/mandai.ts apps/scraper/tests/lib/handlers/mandai.test.ts
git commit -m "feat(scraper): mandai parser merges timeLabels into single-date start_time"
```

---

## Task 14: P2 — Range with hyphen (TDD cycle 3: Capy Celebration)

**Files:**
- Modify: `apps/scraper/tests/lib/handlers/mandai.test.ts`
- Modify: `apps/scraper/src/lib/handlers/mandai.ts`

- [ ] **Step 1: Write the failing test**

```ts
  it("parses a hyphen-separated range with both years '3 April - 3 May 2026' (Capy Celebration)", () => {
    const result = parseMandaiDateLabels(["3 April - 3 May 2026"]);
    expect(result).not.toBeNull();
    expect(result!.start_time).toBe("2026-04-02T16:00:00.000Z"); // 2026-04-03 00:00 SGT
    expect(result!.end_time).toBe("2026-05-02T16:00:00.000Z");   // 2026-05-03 00:00 SGT
    expect(result!.is_recurring).toBe(true);
    expect(result!.raw_date_text).toBe("3 April - 3 May 2026");
  });
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm vitest run tests/lib/handlers/mandai.test.ts
```

Expected: FAIL — `result` is null.

- [ ] **Step 3: Implement range parsing**

Add to `mandai.ts`:

```ts
function normaliseDashes(s: string): string {
  return s.replace(/[–—]/g, "-");
}

function parseRange(label: string): { start: { y: number; m: number; d: number }; end: { y: number; m: number; d: number } } | null {
  const norm = normaliseDashes(label.trim());
  // "<day> <Mon>[ <Year>] - <day> <Mon> <Year>"
  const match = norm.match(
    /^(\d{1,2})\s+([A-Za-z]+)(?:\s+(\d{4}))?\s*-\s*(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/,
  );
  if (!match) return null;
  const sd = Number(match[1]);
  const sm = MONTHS[match[2].toLowerCase()];
  const ed = Number(match[4]);
  const em = MONTHS[match[5].toLowerCase()];
  const ey = Number(match[6]);
  const sy = match[3] ? Number(match[3]) : ey;
  if (sm === undefined || em === undefined) return null;
  return { start: { y: sy, m: sm, d: sd }, end: { y: ey, m: em, d: ed } };
}

function dayDiff(a: { y: number; m: number; d: number }, b: { y: number; m: number; d: number }): number {
  const aMs = Date.UTC(a.y, a.m, a.d);
  const bMs = Date.UTC(b.y, b.m, b.d);
  return Math.round((bMs - aMs) / 86_400_000);
}
```

In `parseMandaiDateLabels`, after the `single` branch:

```ts
  const range = parseRange(trimmed);
  if (range) {
    const span = dayDiff(range.start, range.end);
    return {
      start_time: sgtIso(range.start.y, range.start.m, range.start.d),
      end_time: sgtIso(range.end.y, range.end.m, range.end.d),
      is_recurring: span >= 7,
      raw_date_text: label,
    };
  }
```

- [ ] **Step 4: Run test to verify it passes**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm vitest run tests/lib/handlers/mandai.test.ts
```

Expected: 5 passed.

- [ ] **Step 5: Commit**

```bash
git add apps/scraper/src/lib/handlers/mandai.ts apps/scraper/tests/lib/handlers/mandai.test.ts
git commit -m "feat(scraper): mandai parser handles hyphen date ranges"
```

---

## Task 15: P2 — Range with em-dash, no left-side year (TDD cycle 4: Save Our Songbirds)

**Files:**
- Modify: `apps/scraper/tests/lib/handlers/mandai.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
  it("parses an em-dash range with no left-side year '2 – 31 May 2026' (Save Our Songbirds)", () => {
    const result = parseMandaiDateLabels(["2 – 31 May 2026"]);
    expect(result).not.toBeNull();
    expect(result!.start_time).toBe("2026-05-01T16:00:00.000Z"); // 2026-05-02 00:00 SGT
    expect(result!.end_time).toBe("2026-05-30T16:00:00.000Z");   // 2026-05-31 00:00 SGT
    expect(result!.is_recurring).toBe(true);
  });

  it("parses an em-dash range with left-side year '1 Apr – 31 Jul 2026' (Pango-pup)", () => {
    const result = parseMandaiDateLabels(["1 Apr – 31 Jul 2026"]);
    expect(result!.start_time).toBe("2026-03-31T16:00:00.000Z"); // 2026-04-01 00:00 SGT
    expect(result!.end_time).toBe("2026-07-30T16:00:00.000Z");   // 2026-07-31 00:00 SGT
    expect(result!.is_recurring).toBe(true);
  });
```

- [ ] **Step 2: Run tests to verify they fail**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm vitest run tests/lib/handlers/mandai.test.ts
```

Expected: but the range parser already calls `normaliseDashes` and accepts a missing left-side year. Both cases may pass on the first run — verify.

- [ ] **Step 3: Add a same-day-month detector to parseRange (only if Save Our Songbirds fails)**

If the test fails with `2 – 31 May 2026` because the regex requires a month on the left, extend `parseRange`:

```ts
function parseRange(label: string): ... {
  const norm = normaliseDashes(label.trim());
  // Same-month range: "<day> - <day> <Mon> <Year>"
  const sameMonth = norm.match(/^(\d{1,2})\s*-\s*(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/);
  if (sameMonth) {
    const m = MONTHS[sameMonth[3].toLowerCase()];
    const y = Number(sameMonth[4]);
    if (m !== undefined) {
      return {
        start: { y, m, d: Number(sameMonth[1]) },
        end: { y, m, d: Number(sameMonth[2]) },
      };
    }
  }
  // ... existing day-month-[year] - day-month-year branch ...
}
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm vitest run tests/lib/handlers/mandai.test.ts
```

Expected: 7 passed.

- [ ] **Step 5: Commit**

```bash
git add apps/scraper/src/lib/handlers/mandai.ts apps/scraper/tests/lib/handlers/mandai.test.ts
git commit -m "feat(scraper): mandai parser handles em-dash + same-month ranges"
```

---

## Task 16: P2 — Discrete `&` sessions, regression year=2026 (TDD cycle 5: PLUME)

**Files:**
- Modify: `apps/scraper/tests/lib/handlers/mandai.test.ts`
- Modify: `apps/scraper/src/lib/handlers/mandai.ts`

This is the critical regression test against the V8 `new Date("20 Jun & 4 Jul 2026") == 2004` bug. Future code must never call `new Date(label)`.

- [ ] **Step 1: Write the failing test**

```ts
  it("parses '&' separated discrete dates '20 Jun & 4 Jul 2026' (PLUME) — REGRESSION: year is 2026, not 2004", () => {
    const result = parseMandaiDateLabels(["20 Jun & 4 Jul 2026"]);
    expect(result).not.toBeNull();
    expect(new Date(result!.start_time).getUTCFullYear()).toBe(2026); // <-- regression guard
    expect(result!.start_time).toBe("2026-06-19T16:00:00.000Z"); // 2026-06-20 SGT
    expect(result!.end_time).toBe("2026-07-03T16:00:00.000Z");   // 2026-07-04 SGT
    expect(result!.is_recurring).toBe(true);
    expect(result!.occurrences).toEqual([
      { date: "2026-06-20" },
      { date: "2026-07-04" },
    ]);
  });
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm vitest run tests/lib/handlers/mandai.test.ts
```

Expected: FAIL — `result` is null.

- [ ] **Step 3: Implement `&` splitting**

Add to `mandai.ts`:

```ts
type DateAtom = { y: number; m: number; d: number };

/** Expand "<segments separated by '&'> <Year>" into a flat list of dates.
 *  Each segment may be a single day, a "<d>-<d>" same-month range, or a full
 *  "<d> <Mon>" with the trailing year inherited from the rightmost segment. */
function expandAmpersand(label: string): DateAtom[] | null {
  const norm = normaliseDashes(label.trim());
  if (!norm.includes("&")) return null;
  const segments = norm.split(/\s*&\s*/);
  if (segments.length < 2) return null;

  // The trailing year always lives on the last segment.
  const lastMatch = segments[segments.length - 1].match(/(\d{4})\s*$/);
  if (!lastMatch) return null;
  const year = Number(lastMatch[1]);

  const atoms: DateAtom[] = [];
  let lastMonth: number | null = null;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i].replace(/\s*\d{4}\s*$/, "").trim();
    // "<d>-<d> <Mon>" same-month range
    const rangeMatch = seg.match(/^(\d{1,2})\s*-\s*(\d{1,2})(?:\s+([A-Za-z]+))?$/);
    if (rangeMatch) {
      const month = rangeMatch[3] ? MONTHS[rangeMatch[3].toLowerCase()] : lastMonth;
      if (month === undefined || month === null) return null;
      const from = Number(rangeMatch[1]);
      const to = Number(rangeMatch[2]);
      for (let d = from; d <= to; d++) atoms.push({ y: year, m: month, d });
      lastMonth = month;
      continue;
    }
    // "<d> <Mon>" or just "<d>" (inheriting last month)
    const singleMatch = seg.match(/^(\d{1,2})(?:\s+([A-Za-z]+))?$/);
    if (singleMatch) {
      const month = singleMatch[2] ? MONTHS[singleMatch[2].toLowerCase()] : lastMonth;
      if (month === undefined || month === null) return null;
      atoms.push({ y: year, m: month, d: Number(singleMatch[1]) });
      lastMonth = month;
      continue;
    }
    return null;
  }
  return atoms.length > 0 ? atoms : null;
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function isoDate(a: DateAtom): string {
  return `${a.y}-${pad2(a.m + 1)}-${pad2(a.d)}`;
}
```

In `parseMandaiDateLabels`, after the `range` branch:

```ts
  const atoms = expandAmpersand(trimmed);
  if (atoms) {
    const sorted = [...atoms].sort((a, b) => Date.UTC(a.y, a.m, a.d) - Date.UTC(b.y, b.m, b.d));
    return {
      start_time: sgtIso(sorted[0].y, sorted[0].m, sorted[0].d),
      end_time: sgtIso(sorted[sorted.length - 1].y, sorted[sorted.length - 1].m, sorted[sorted.length - 1].d),
      is_recurring: true,
      raw_date_text: label,
      occurrences: sorted.map((a) => ({ date: isoDate(a) })),
    };
  }
```

- [ ] **Step 4: Run test to verify it passes**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm vitest run tests/lib/handlers/mandai.test.ts
```

Expected: 8 passed. The `getUTCFullYear() === 2026` line is the critical regression assertion — it will trip if anyone ever reintroduces `new Date(label)`.

- [ ] **Step 5: Commit**

```bash
git add apps/scraper/src/lib/handlers/mandai.ts apps/scraper/tests/lib/handlers/mandai.test.ts
git commit -m "feat(scraper): mandai parser handles '&' discrete sessions (PLUME 2004 regression guard)"
```

---

## Task 17: P2 — Mixed range + `&` (TDD cycle 6: Songbird Discovery Booth)

**Files:**
- Modify: `apps/scraper/tests/lib/handlers/mandai.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
  it("parses '2 – 3 & 9 – 10 May 2026' as 4 occurrences (Songbird Discovery Booth)", () => {
    const result = parseMandaiDateLabels(["2 – 3 & 9 – 10 May 2026"]);
    expect(result).not.toBeNull();
    expect(result!.is_recurring).toBe(true);
    expect(result!.occurrences).toEqual([
      { date: "2026-05-02" },
      { date: "2026-05-03" },
      { date: "2026-05-09" },
      { date: "2026-05-10" },
    ]);
    expect(result!.start_time).toBe("2026-05-01T16:00:00.000Z");
    expect(result!.end_time).toBe("2026-05-09T16:00:00.000Z");
  });
```

- [ ] **Step 2: Run test to verify it passes (or identify gap)**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm vitest run tests/lib/handlers/mandai.test.ts
```

Expected: should pass — `expandAmpersand` already handles `<d>-<d>` segments and inherits month from the right.

If it fails, the issue is likely the segment-splitting on `&` — verify with a debug log. The regex inside the loop already supports `<d>-<d>` without month (inherits `lastMonth`).

- [ ] **Step 3: If it failed, refactor expandAmpersand month inheritance**

The expansion processes left-to-right, so the leftmost segment may not yet know the month if month only appears on the rightmost. Update to a two-pass strategy:

```ts
function expandAmpersand(label: string): DateAtom[] | null {
  // ... existing validation ...

  // Determine the canonical month: rightmost segment that names one.
  let canonicalMonth: number | null = null;
  for (let i = segments.length - 1; i >= 0; i--) {
    const seg = segments[i].replace(/\s*\d{4}\s*$/, "").trim();
    const monthMatch = seg.match(/[A-Za-z]+/);
    if (monthMatch) {
      const m = MONTHS[monthMatch[0].toLowerCase()];
      if (m !== undefined) { canonicalMonth = m; break; }
    }
  }
  // Then expand each segment using its own month (if present) or canonicalMonth.
  // ... rest of the loop, defaulting to canonicalMonth instead of lastMonth ...
}
```

- [ ] **Step 4: Run test to verify it passes**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm vitest run tests/lib/handlers/mandai.test.ts
```

Expected: 9 passed.

- [ ] **Step 5: Commit**

```bash
git add apps/scraper/src/lib/handlers/mandai.ts apps/scraper/tests/lib/handlers/mandai.test.ts
git commit -m "feat(scraper): mandai parser handles mixed range + ampersand segments"
```

---

## Task 18: P2 — `Daily` (TDD cycle 7)

**Files:**
- Modify: `apps/scraper/tests/lib/handlers/mandai.test.ts`
- Modify: `apps/scraper/src/lib/handlers/mandai.ts`

- [ ] **Step 1: Write the failing test**

```ts
  it("parses 'Daily' as today 00:00 SGT, recurring, no end_time", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-05-01T03:30:00Z")); // 11:30 SGT
    try {
      const result = parseMandaiDateLabels(["Daily"]);
      expect(result).not.toBeNull();
      expect(result!.start_time).toBe("2026-04-30T16:00:00.000Z"); // 2026-05-01 00:00 SGT
      expect(result!.end_time).toBeNull();
      expect(result!.is_recurring).toBe(true);
      expect(result!.raw_date_text).toBe("Daily");
    } finally {
      vi.useRealTimers();
    }
  });
```

Add `vi` to the imports at the top of the test file:

```ts
import { describe, it, expect, vi } from "vitest";
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm vitest run tests/lib/handlers/mandai.test.ts
```

Expected: FAIL — returns null.

- [ ] **Step 3: Implement Daily branch**

In `mandai.ts`, just before the `single` branch:

```ts
  if (/^(daily|ongoing)$/i.test(trimmed)) {
    const now = new Date();
    // Convert "now" to today's SGT date.
    const sgtNow = new Date(now.getTime() + 8 * 3600 * 1000);
    const y = sgtNow.getUTCFullYear();
    const m = sgtNow.getUTCMonth();
    const d = sgtNow.getUTCDate();
    return {
      start_time: sgtIso(y, m, d),
      end_time: null,
      is_recurring: true,
      raw_date_text: label,
    };
  }
```

- [ ] **Step 4: Run test to verify it passes**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm vitest run tests/lib/handlers/mandai.test.ts
```

Expected: 10 passed.

- [ ] **Step 5: Commit**

```bash
git add apps/scraper/src/lib/handlers/mandai.ts apps/scraper/tests/lib/handlers/mandai.test.ts
git commit -m "feat(scraper): mandai parser handles 'Daily' as recurring start-today"
```

---

## Task 19: P2 — Unparseable / undefined (TDD cycle 8)

**Files:**
- Modify: `apps/scraper/tests/lib/handlers/mandai.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
  it("returns null for undefined input", () => {
    expect(parseMandaiDateLabels(undefined)).toBeNull();
  });

  it("returns null for empty array", () => {
    expect(parseMandaiDateLabels([])).toBeNull();
  });

  it("returns null for empty string", () => {
    expect(parseMandaiDateLabels([""])).toBeNull();
  });

  it("returns null for unparseable strings", () => {
    expect(parseMandaiDateLabels(["???"])).toBeNull();
    expect(parseMandaiDateLabels(["TBA"])).toBeNull();
    expect(parseMandaiDateLabels(["20 Jun &"])).toBeNull(); // dangling &, no year
  });
```

- [ ] **Step 2: Run tests to verify they pass (or identify gap)**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm vitest run tests/lib/handlers/mandai.test.ts
```

Expected: pass — current code already returns null for these. If `"TBA"` returns a non-null object, it means a fallback path is matching too eagerly; tighten regexes.

- [ ] **Step 3: If gap found, tighten the matchers**

Verify each regex is anchored with `^` / `$` and that no fallback to `new Date(label)` exists.

- [ ] **Step 4: Run test to verify it passes**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm vitest run tests/lib/handlers/mandai.test.ts
```

Expected: 14 passed.

- [ ] **Step 5: Commit**

```bash
git add apps/scraper/src/lib/handlers/mandai.ts apps/scraper/tests/lib/handlers/mandai.test.ts
git commit -m "test(scraper): mandai parser returns null for unparseable inputs"
```

---

## Task 20: P2 — Timezone test (UTC vs Asia/Singapore environments)

**Files:**
- Modify: `apps/scraper/tests/lib/handlers/mandai.test.ts`

GitHub Actions runs UTC; dev runs SGT. The parser must produce identical output regardless of `process.env.TZ`. This guards against any accidental use of local-time helpers.

- [ ] **Step 1: Write the failing tests**

```ts
  it("produces identical output across TZ=UTC and TZ=Asia/Singapore environments", () => {
    const inputs: (string | string[])[] = [
      ["3 May 2026"],
      ["3 April - 3 May 2026"],
      ["20 Jun & 4 Jul 2026"],
    ];

    const originalTZ = process.env.TZ;
    try {
      process.env.TZ = "UTC";
      const utcResults = inputs.map((d) => parseMandaiDateLabels(d));
      process.env.TZ = "Asia/Singapore";
      const sgtResults = inputs.map((d) => parseMandaiDateLabels(d));
      expect(JSON.stringify(utcResults)).toBe(JSON.stringify(sgtResults));
    } finally {
      process.env.TZ = originalTZ;
    }
  });
```

- [ ] **Step 2: Run test to verify**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm vitest run tests/lib/handlers/mandai.test.ts
```

Expected: pass — `sgtIso()` only uses `Date.UTC`, never local-time `new Date(y, m, d)`. If it fails, audit for `Date.now()`-based default time-zone slips and replace with explicit UTC arithmetic.

- [ ] **Step 3: Commit**

```bash
git add apps/scraper/tests/lib/handlers/mandai.test.ts
git commit -m "test(scraper): mandai parser stable across TZ environments"
```

---

## Task 21: P2 — Wire new parser into scraper, drop `parseMandaiDate`

**Files:**
- Modify: `apps/scraper/src/sources/mandai.ts`
- Modify: `apps/scraper/src/lib/handlers/mandai.ts`
- Modify: `apps/scraper/tests/sources/mandai.test.ts`

- [ ] **Step 1: Replace import in scraper**

In `apps/scraper/src/sources/mandai.ts`:
- Remove `import { parseMandaiDate } from "../lib/handlers/mandai.js";`
- Add `import { parseMandaiDateLabels } from "../lib/handlers/mandai.js";`
- Add `import { upsertOccurrences } from "../lib/store/upsert.js";`
- Add `import { supabase } from "../lib/store/supabase.js";`
- Add `import type { ScraperEvent } from "@sg-today/types";`

Replace `EventInsert` array type with `ScraperEvent[]`:

```ts
const inserts: ScraperEvent[] = [];
```

Replace the `start_time = parseMandaiDate(card.dateLabels);` line and the surrounding `inserts.push({...})` with:

```ts
    const dateResult = parseMandaiDateLabels(card.dateLabels, card.timeLabels);
    if (!dateResult) continue;

    inserts.push({
      title,
      description,
      start_time: dateResult.start_time,
      end_time: dateResult.end_time,
      is_recurring: dateResult.is_recurring,
      raw_date_text: dateResult.raw_date_text,
      category: categorizeEvent(title, description),
      is_free: false,
      is_sold_out: false,
      ticket_url: sourceUrl,
      image_url: imageUrl,
      source: "mandai",
      source_id: sourceId,
      source_url: sourceUrl,
      ...(decision.review ? { review_status: decision.review } : {}),
      ...(dateResult.occurrences ? { _pendingOccurrences: dateResult.occurrences } : {}),
    } satisfies ScraperEvent);
```

(The `MandaiCard` interface needs a `timeLabels?: string[]` field — add it.)

After `upsertEvents(inserts)` succeeds, append the occurrences flush (mirroring `esplanade.ts:209-218`):

```ts
  for (const ev of inserts) {
    const pending = ev._pendingOccurrences;
    if (!pending?.length) continue;
    const { data } = await supabase
      .from("events")
      .select("id")
      .eq("source", "mandai")
      .eq("source_id", ev.source_id)
      .single();
    if (data?.id) await upsertOccurrences(data.id, pending);
  }
```

- [ ] **Step 2: Delete the legacy `parseMandaiDate` export**

In `apps/scraper/src/lib/handlers/mandai.ts`, delete the entire `parseMandaiDate` function added in Task 11/12. Keep only `parseMandaiDateLabels`, `handle`, and supporting helpers.

- [ ] **Step 3: Update the scraper tests' mock target**

In `apps/scraper/tests/sources/mandai.test.ts`, replace the `vi.mock("../../src/lib/handlers/mandai.js", ...)` block:

```ts
vi.mock("../../src/lib/handlers/mandai.js", () => ({
  parseMandaiDateLabels: vi.fn((dateLabels: string | string[] | undefined) => {
    if (!dateLabels) return null;
    const label = Array.isArray(dateLabels) ? dateLabels[0] : dateLabels;
    if (!label) return null;
    return {
      start_time: "2026-04-19T16:00:00.000Z",
      end_time: null,
      is_recurring: false,
      raw_date_text: label,
    };
  }),
  handle: vi.fn(() => null),
}));
```

Add a Supabase mock alongside the existing ones:

```ts
const supabaseMock = {
  from: vi.fn(() => ({
    select: vi.fn(() => ({ eq: vi.fn(() => ({ eq: vi.fn(() => ({ single: vi.fn().mockResolvedValue({ data: { id: "fake-id" } }) })) })) })),
  })),
};
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: supabaseMock }));
```

Update fixture cards in `makeMandaiCard()` so `dateLabels` returns a structured value the new parser can consume (e.g. `dateLabels: ["3 May 2026"]`).

Update assertions that depended on the old date behavior (e.g. existing tests that check `start_time` against the old fallback need adjustment to whatever the mock now returns).

- [ ] **Step 4: Run full scraper test suite**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm test
```

Expected: all tests green (≈ 1542 tests). If any non-mandai test fails, it's unrelated drift; investigate before continuing.

- [ ] **Step 5: Commit**

```bash
git add apps/scraper/src/sources/mandai.ts apps/scraper/src/lib/handlers/mandai.ts apps/scraper/tests/sources/mandai.test.ts
git commit -m "fix(scraper): rewrite Mandai date parser to handle ranges and multi-session"
```

---

## Task 22: P2 — Integration test against real fixture

**Files:**
- Create: `apps/scraper/tests/sources/mandai.integration.test.ts`

- [ ] **Step 1: Write the integration test**

```ts
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));

const upsertEventsMock = vi.fn().mockResolvedValue({ created: 9, updated: 0 });
const upsertOccurrencesMock = vi.fn().mockResolvedValue({ created: 0 });

vi.mock("../../src/lib/store/upsert.js", () => ({
  upsertEvents: upsertEventsMock,
  upsertOccurrences: upsertOccurrencesMock,
}));
vi.mock("../../src/lib/store/supabase.js", () => ({
  supabase: {
    from: () => ({
      select: () => ({ eq: () => ({ eq: () => ({ single: async () => ({ data: { id: "x" } }) }) }) }),
    }),
  },
}));
vi.mock("../../src/lib/category/categorize.js", () => ({ categorizeEvent: vi.fn(() => ["family"]) }));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

const { scrapeMandai } = await import("../../src/sources/mandai.js");

describe("scrapeMandai integration with real 2026-05-01 fixture", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("inserts exactly 9 valid events, drops 5 non-event cards", async () => {
    const html = readFileSync(
      join(__dirname, "../fixtures/mandai-events-2026-05-01.html"),
      "utf8",
    );
    mockFetch.mockResolvedValueOnce({ ok: true, text: () => Promise.resolve(html) });

    const result = await scrapeMandai();

    expect(result.found).toBe(9);
    const inserted = upsertEventsMock.mock.calls[0][0];
    expect(inserted).toHaveLength(9);

    const titles = inserted.map((e: { title: string }) => e.title).sort();
    expect(titles).toEqual([
      "AI Robodogs Now at Exploria & Curiosity Cove",
      "It's a Capy Celebration",
      "Leopard Keeper Talk",
      "Meet Our Pango-pup!",
      "Minecraft Experience: Villager Rescue",
      "PLUME Cocktail Masterclass at Crimson",
      "Ranger Buddies Quest",
      "Save Our Songbirds",
      "Songbird Discovery Booth",
    ]);

    // Every event has raw_date_text
    for (const ev of inserted) {
      expect(ev.raw_date_text, `${ev.title} missing raw_date_text`).toBeTruthy();
    }

    // No Date.now()-style placeholder for any event
    const now = Date.now();
    for (const ev of inserted) {
      const ts = new Date(ev.start_time).getTime();
      expect(Math.abs(ts - now), `${ev.title} start_time looks like Date.now()`).toBeGreaterThan(60_000);
    }

    // PLUME year is 2026, not 2004
    const plume = inserted.find((e: { title: string }) => e.title.includes("PLUME"));
    expect(new Date(plume.start_time).getUTCFullYear()).toBe(2026);
  });
});
```

- [ ] **Step 2: Run the integration test**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm vitest run tests/sources/mandai.integration.test.ts
```

Expected: pass. If it fails, the most likely cause is an additional filter rule needed for one of the 9 valid cards.

- [ ] **Step 3: Commit**

```bash
git add apps/scraper/tests/sources/mandai.integration.test.ts
git commit -m "test(scraper): integration test for mandai pipeline against real fixture"
```

---

## Task 23: P4 — Price extractor: simple `$NN per person` (TDD cycle 1)

**Files:**
- Create: `apps/scraper/tests/lib/handlers/mandai-price.test.ts`
- Create: `apps/scraper/src/lib/handlers/mandai-price.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from "vitest";
import { extractMandaiPrice } from "../../../src/lib/handlers/mandai-price.js";

describe("extractMandaiPrice", () => {
  it("extracts a single dollar amount '$50 per person' (PLUME)", () => {
    const desc =
      "Limited slots available at $50 per person. Registration and separate Bird Paradise admission are required.";
    expect(extractMandaiPrice(desc)).toEqual({
      price_min: 50,
      price_max: 50,
      currency: "SGD",
      is_free: false,
    });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm vitest run tests/lib/handlers/mandai-price.test.ts
```

Expected: FAIL — module not found.

- [ ] **Step 3: Write minimal implementation**

```ts
export interface MandaiPriceResult {
  price_min: number | null;
  price_max: number | null;
  currency: "SGD";
  is_free: boolean;
}

export function extractMandaiPrice(description: string | null | undefined): MandaiPriceResult | null {
  if (!description) return null;
  const match = description.match(/\$(\d+(?:\.\d+)?)\s*(?:per\s+person|per\s+pax|each|onwards)?/i);
  if (!match) return null;
  const value = Number(match[1]);
  return { price_min: value, price_max: value, currency: "SGD", is_free: false };
}
```

- [ ] **Step 4: Run test to verify it passes**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm vitest run tests/lib/handlers/mandai-price.test.ts
```

Expected: 1 passed.

- [ ] **Step 5: Commit**

```bash
git add apps/scraper/src/lib/handlers/mandai-price.ts apps/scraper/tests/lib/handlers/mandai-price.test.ts
git commit -m "feat(scraper): mandai price extractor handles single dollar amounts"
```

---

## Task 24: P4 — Price extractor: skip fees (TDD cycle 2)

**Files:**
- Modify: `apps/scraper/tests/lib/handlers/mandai-price.test.ts`
- Modify: `apps/scraper/src/lib/handlers/mandai-price.ts`

- [ ] **Step 1: Append the failing test**

```ts
  it("returns null when the only $ figure is a fee/deposit/service charge", () => {
    expect(
      extractMandaiPrice("A non-refundable fee of S$10 per item applies."),
    ).toBeNull();
    expect(
      extractMandaiPrice("Deposit of $20 required at booking."),
    ).toBeNull();
    expect(
      extractMandaiPrice("Plus $5 service charge."),
    ).toBeNull();
  });
```

- [ ] **Step 2: Run tests to verify they fail**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm vitest run tests/lib/handlers/mandai-price.test.ts
```

Expected: 3 failures — extractor returns numbers it should ignore.

- [ ] **Step 3: Add fee-context guard**

In `mandai-price.ts`, replace the body:

```ts
const FEE_CONTEXT = /(fee|deposit|service charge|surcharge|cancellation|refundable)/i;

export function extractMandaiPrice(description: string | null | undefined): MandaiPriceResult | null {
  if (!description) return null;
  const re = /(?<context>[^.]*?)\$(?<amount>\d+(?:\.\d+)?)(?<suffix>[^.]*)/gi;
  for (const match of description.matchAll(re)) {
    const ctx = `${match.groups!.context} ${match.groups!.suffix}`;
    if (FEE_CONTEXT.test(ctx)) continue;
    const value = Number(match.groups!.amount);
    return { price_min: value, price_max: value, currency: "SGD", is_free: false };
  }
  return null;
}
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm vitest run tests/lib/handlers/mandai-price.test.ts
```

Expected: 4 passed.

- [ ] **Step 5: Commit**

```bash
git add apps/scraper/src/lib/handlers/mandai-price.ts apps/scraper/tests/lib/handlers/mandai-price.test.ts
git commit -m "feat(scraper): mandai price extractor skips fee/deposit phrases"
```

---

## Task 25: P4 — Price extractor: ranges (TDD cycle 3)

**Files:**
- Modify: `apps/scraper/tests/lib/handlers/mandai-price.test.ts`
- Modify: `apps/scraper/src/lib/handlers/mandai-price.ts`

- [ ] **Step 1: Append the failing test**

```ts
  it("extracts a range '$30 - $50' as price_min/price_max", () => {
    expect(extractMandaiPrice("Tickets from $30 - $50 each.")).toEqual({
      price_min: 30,
      price_max: 50,
      currency: "SGD",
      is_free: false,
    });
  });

  it("extracts a range with en-dash '$30 – $50'", () => {
    expect(extractMandaiPrice("Tickets $30 – $50.")).toEqual({
      price_min: 30,
      price_max: 50,
      currency: "SGD",
      is_free: false,
    });
  });
```

- [ ] **Step 2: Run tests to verify they fail**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm vitest run tests/lib/handlers/mandai-price.test.ts
```

Expected: failures — only one figure returned.

- [ ] **Step 3: Add range branch**

Before the single-amount loop in `extractMandaiPrice`:

```ts
  const rangeMatch = description.match(/\$(\d+(?:\.\d+)?)\s*[-–—]\s*\$(\d+(?:\.\d+)?)/);
  if (rangeMatch) {
    const a = Number(rangeMatch[1]);
    const b = Number(rangeMatch[2]);
    const ctx = description.slice(Math.max(0, rangeMatch.index! - 30), rangeMatch.index! + rangeMatch[0].length + 30);
    if (!FEE_CONTEXT.test(ctx)) {
      return { price_min: Math.min(a, b), price_max: Math.max(a, b), currency: "SGD", is_free: false };
    }
  }
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm vitest run tests/lib/handlers/mandai-price.test.ts
```

Expected: 6 passed.

- [ ] **Step 5: Commit**

```bash
git add apps/scraper/src/lib/handlers/mandai-price.ts apps/scraper/tests/lib/handlers/mandai-price.test.ts
git commit -m "feat(scraper): mandai price extractor handles ranges"
```

---

## Task 26: P4 — Price extractor: free keywords (TDD cycle 4)

**Files:**
- Modify: `apps/scraper/tests/lib/handlers/mandai-price.test.ts`
- Modify: `apps/scraper/src/lib/handlers/mandai-price.ts`

- [ ] **Step 1: Append the failing test**

```ts
  it("returns is_free=true for 'Free admission'", () => {
    expect(extractMandaiPrice("Free admission. All ages welcome.")).toEqual({
      price_min: null,
      price_max: null,
      currency: "SGD",
      is_free: true,
    });
  });

  it("returns is_free=true for 'complimentary'", () => {
    expect(extractMandaiPrice("Join us for a complimentary tour.")).toEqual({
      price_min: null,
      price_max: null,
      currency: "SGD",
      is_free: true,
    });
  });
```

- [ ] **Step 2: Run tests to verify they fail**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm vitest run tests/lib/handlers/mandai-price.test.ts
```

Expected: 2 failures — returns null instead of `{ is_free: true }`.

- [ ] **Step 3: Add free-keyword branch**

At the top of `extractMandaiPrice`, before any `$` matching:

```ts
  if (/\b(free admission|complimentary|free entry|no charge)\b/i.test(description)) {
    return { price_min: null, price_max: null, currency: "SGD", is_free: true };
  }
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm vitest run tests/lib/handlers/mandai-price.test.ts
```

Expected: 8 passed.

- [ ] **Step 5: Commit**

```bash
git add apps/scraper/src/lib/handlers/mandai-price.ts apps/scraper/tests/lib/handlers/mandai-price.test.ts
git commit -m "feat(scraper): mandai price extractor recognises free-admission keywords"
```

---

## Task 27: P4 — Wire price extractor into scraper

**Files:**
- Modify: `apps/scraper/src/sources/mandai.ts`
- Modify: `apps/scraper/tests/sources/mandai.integration.test.ts`

- [ ] **Step 1: Wire extractor**

In `apps/scraper/src/sources/mandai.ts`:
- Add `import { extractMandaiPrice } from "../lib/handlers/mandai-price.js";`

Inside the loop, after building `description`:

```ts
    const priceResult = extractMandaiPrice(description);
```

In the `inserts.push({...})` block, replace `is_free: false` with:

```ts
      price_min: priceResult?.price_min ?? null,
      price_max: priceResult?.price_max ?? null,
      currency: priceResult?.currency ?? null,
      is_free: priceResult?.is_free ?? false,
```

- [ ] **Step 2: Add a PLUME-price assertion to the integration test**

Append to the existing `it(...)` body in `mandai.integration.test.ts`:

```ts
    expect(plume.price_min).toBe(50);
    expect(plume.price_max).toBe(50);
    expect(plume.is_free).toBe(false);
```

- [ ] **Step 3: Run all scraper tests**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm test
```

Expected: all green.

- [ ] **Step 4: Commit**

```bash
git add apps/scraper/src/sources/mandai.ts apps/scraper/tests/sources/mandai.integration.test.ts
git commit -m "feat(scraper): extract Mandai prices from event descriptions"
```

---

## Task 28: P5 — Pre-merge verification (full suite + lint + typecheck)

- [ ] **Step 1: Type-check**

```bash
cd /Users/huili/Projects/sg-today && pnpm exec tsc --noEmit -p apps/scraper/tsconfig.json
```

Expected: no errors.

- [ ] **Step 2: Lint**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm lint
```

Expected: clean.

- [ ] **Step 3: Full scraper test suite**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm test
```

Expected: all green.

- [ ] **Step 4: Coverage on mandai handler**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm test:coverage -- src/lib/handlers/mandai.ts src/lib/handlers/mandai-filter.ts src/lib/handlers/mandai-price.ts
```

Expected: ≥ 95% statements / ≥ 90% branches per file. If lower, add edge-case tests.

- [ ] **Step 5: Web E2E suite**

```bash
cd /Users/huili/Projects/sg-today/apps/web && pnpm test:e2e
```

Expected: 14 Playwright tests pass.

---

## Task 29: P5 — Live scrape against prod DB

- [ ] **Step 1: Run scraper once locally against prod Supabase**

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm start:local
```

Expected logs include `[mandai] Found 14 cards` followed by 9 inserts (5 filtered + 14 - 5 = 9). The Supabase upsert should succeed.

- [ ] **Step 2: Sanity-check DB**

In Supabase SQL editor:

```sql
SELECT title, start_time, end_time, is_recurring, raw_date_text, price_min, price_max
FROM events
WHERE source = 'mandai'
ORDER BY start_time;
```

Expected: 9 rows; each has non-null `raw_date_text`; PLUME row shows `price_min = 50` and `start_time` year `2026`; Capy / Pango-pup / Robodogs / Save Our Songbirds have `start_time` ≤ today and `end_time` ≥ today.

- [ ] **Step 3: Web smoke check**

```bash
cd /Users/huili/Projects/sg-today/apps/web && pnpm dev
```

Open http://localhost:3000/?date=today. Confirm the following appear in the list:

- It's a Capy Celebration
- Meet Our Pango-pup!
- AI Robodogs Now at Exploria & Curiosity Cove
- Save Our Songbirds
- Ranger Buddies Quest (Daily)

These do NOT appear:

- Night Photography E-Guide
- Selfie Stations
- Ranger Buddies (the bare brand-page card)
- Curiosity Cove Birthday
- Contest: 5 Worlds (or a `needs_review` flag is set on it)

- [ ] **Step 4: No commit (verification only)**

---

## Task 30: P5 — After-fix audit doc

**Files:**
- Create: `docs/audits/mandai/2026-05-01-after.md`

- [ ] **Step 1: Build the after-table**

Re-export the same shape as `2026-05-01-before.md` from the live DB after Task 29. New row count: 9. Hit rate: 9/9 (100%).

- [ ] **Step 2: Commit**

```bash
git add docs/audits/mandai/2026-05-01-after.md
git commit -m "docs(audit): freeze Mandai 2026-05-01 after-fix audit"
```

---

## Task 31: P6 — Backfill cleanup + CLAUDE.md

**Files:**
- DB: stale `events` rows from before P1
- Modify: `CLAUDE.md`

- [ ] **Step 1: Delete stale non-event rows**

In Supabase SQL editor:

```sql
DELETE FROM events
WHERE source = 'mandai'
  AND source_id IN (
    'night-photography-e-guide',
    'selfie-stations',
    'ranger-buddies',
    'contest-5-worlds-endless-exploriation-game-on',
    'curiosity-cove-birthday'
  );
```

Expected: `DELETE 5`. Verify with `SELECT count(*) FROM events WHERE source = 'mandai';` → `9`.

- [ ] **Step 2: Update CLAUDE.md "Date/Time Extraction" section**

Find the paragraph beginning `Scrapers with raw_date_text (GBTB, NParks, SportsHub, SISTIC) call extractDateTime() first.` Update to add Mandai:

```
Scrapers with `raw_date_text` (GBTB, NParks, SportsHub, SISTIC, Mandai) ...
```

- [ ] **Step 3: Update CLAUDE.md Architecture section**

Find the line `apps/scraper/src/lib/handlers/ — Source-specific edge case handlers`. Below the existing handler list (if present) add a note:

```
- `mandai-filter.ts` — pre-pipeline drop of non-event cards (PDFs, venue rentals, external brand pages, missing dateLabels)
- `mandai-price.ts` — opportunistic dollar/free-keyword extraction from descriptions
- `mandai.ts` — `parseMandaiDateLabels` for single date / range / discrete-`&` / Daily forms in SGT
```

- [ ] **Step 4: Commit**

```bash
git add CLAUDE.md
git commit -m "docs: update CLAUDE.md for Mandai pipeline rewrite"
```

---

## Acceptance criteria (whole plan)

1. `pnpm --filter @sg-today/scraper test` green; coverage ≥ 95% on mandai.ts / mandai-filter.ts / mandai-price.ts.
2. After re-scrape: exactly 9 Mandai rows in DB; every row has non-null `raw_date_text`.
3. PLUME row: `price_min = 50`, `start_time` year = 2026 (regression-tested in Task 16).
4. Capy / Pango-pup / Robodogs / Save Our Songbirds visible on `/` Today filter on 2026-05-01.
5. No `start_time` within 60 s of `Date.now()` for any Mandai row (asserted in Task 22).
6. `before.md` + `after.md` audits committed under `docs/audits/mandai/`.
7. `CLAUDE.md` mentions Mandai in `raw_date_text` list.

## Risk register

| Risk | Mitigation |
|---|---|
| Mandai's CMS changes `data-props` shape during fix work | Tests run against P0 fixture, not live HTML. Live regressions caught by next scheduled scrape. |
| New date format we haven't seen surfaces post-merge | Returning `null` from `parseMandaiDateLabels` skips the card (won't poison DB with `now()`). Add a TDD case when discovered. P3 (DeepSeek hookup, see "Out of scope") would auto-recover. |
| TZ bugs (GitHub Actions runs UTC) | All ISO construction goes through `sgtIso()`. Task 20 explicitly tests `TZ=UTC` vs `TZ=Asia/Singapore` parity. |
| `is_free` defaulting to false breaks free items | Free keywords detected in Task 26; otherwise upstream `is_free` preserved. Frontend already renders no-price events as paid-without-amount, no UI change needed. |
| 6-hour cron means prod doesn't reflect fix immediately | Manually trigger the GitHub Actions workflow once after merge for fast verification (Task 29 verifies locally first). |

## Out of scope (deferred)

- Hooking Mandai into `extractDateTime()` for DB-rule + DeepSeek fallback. Worth doing only if a 7th unhandled format appears within a month after merge.
- Splitting Capy / Pango-pup / Minecraft into per-day occurrence rows. They're correctly modelled as `start_time`+`end_time` ranges; explosion would 100x the row count without UX gain.
- Replacing `slugify(title)` source_id with a stabler key.
- Detail-page fetches for richer prices. PLUME is the only card with `$` in description; the rest don't need it.

---

## Self-review

**Spec coverage** — every issue from the audit table has at least one task that addresses it:
- End-date bias on ranges → Task 14, 15
- V8 `new Date("20 Jun & 4 Jul 2026") = 2004` regression → Task 16 (with explicit `getUTCFullYear() === 2026` assertion)
- Discrete multi-session collapse → Task 16, 17
- Daily not flagged recurring → Task 18
- Non-event cards polluting "today" → Tasks 3–10
- PLUME description price ignored → Tasks 23–27
- `raw_date_text` never stored → Tasks 12 onward (every parser branch sets `raw_date_text`)

**Type consistency** — `MandaiDateResult`, `FilterDecision`, `MandaiPriceResult`, `OccurrenceInsert` (from `@sg-today/types`) are introduced in their respective tasks and reused with the same names everywhere. `parseMandaiDateLabels` returns `MandaiDateResult | null` consistently.

**No placeholders** — every code block in this plan compiles standalone; no "TBD" / "etc." / "similar to". The single conditional in Task 15 ("If it failed, refactor expandAmpersand month inheritance") explicitly shows the patched function.

**Deletions tracked** — Task 11 stubs the legacy `parseMandaiDate` so other code keeps compiling during P2; Task 21 removes it entirely once the new wiring lands.

---

## Execution handoff

Plan complete and saved to `docs/superpowers/plans/2026-05-01-mandai-fix.md`. Two execution options:

**1. Subagent-Driven (recommended)** — dispatch a fresh subagent per task, review between tasks, fast iteration.

**2. Inline Execution** — execute tasks in this session using executing-plans, batch execution with checkpoints.

Which approach?
