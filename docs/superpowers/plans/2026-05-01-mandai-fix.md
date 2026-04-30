# Mandai Data Source — Fix Plan

**Date:** 2026-05-01
**Status:** Not started
**Methodology:** Test-Driven Development (TDD) — Red → Green → Refactor for every code change.

## Background — what we found

Audit of `source = 'mandai'` on 2026-05-01 (14 rows in DB):

| # | title | raw `dateLabels` | DB `start_time` | verdict |
|---|---|---|---|---|
| 1 | It's a Capy Celebration | `3 April - 3 May 2026` | 2026-05-03 | ❌ end-date used |
| 2 | Meet Our Pango-pup! | `1 Apr – 31 Jul 2026` | 2026-07-31 | ❌ end-date used |
| 3 | Minecraft Experience | `24 Apr – 13 Sep 2026` | 2026-09-13 | ❌ end-date used |
| 4 | Night Photography E-Guide | `undefined` | now() | ❌ not an event (PDF) |
| 5 | Selfie Stations | `undefined` | now() | ❌ not an event (permanent fixture) |
| 6 | Ranger Buddies Quest | `Daily` | now() | ⚠️ recurring, missed |
| 7 | Ranger Buddies | `undefined` | now() | ❌ not an event (program landing page) |
| 8 | Contest: 5 Worlds | `undefined` | now() | ❌ not an event ("Stay tuned for next contest") |
| 9 | Curiosity Cove Birthday | `undefined` | now() | ❌ not an event (venue rental) |
| 10 | AI Robodogs | `18 Apr – 17 May 2026` | 2026-05-17 | ❌ end-date used |
| 11 | Save Our Songbirds | `2 – 31 May 2026` | 2026-05-31 | ❌ end-date used |
| 12 | PLUME Cocktail Masterclass | `20 Jun & 4 Jul 2026` | **2004**-07-20 | ❌💥 JS Date parsed `& 4` as year 2004 |
| 13 | Leopard Keeper Talk | `3 May 2026` | 2026-05-03 | ✅ correct (one-off, not in keeper-talks index) |
| 14 | Songbird Discovery Booth | `2 – 3 & 9 – 10 May 2026` | 2026-05-10 | ❌ end-date used; 4 sessions collapsed to 1 |

**Hit rate: 1 / 14 (7.1%) overall, 1 / 9 (11.1%) excluding the 5 non-event cards.**

## Root cause

| Layer | Description |
|---|---|
| Direct | `apps/scraper/src/lib/handlers/mandai.ts:9` `parseMandaiDate()` does `new Date(label)` first, then a regex `/(\d{1,2}\s+\w+\s+\d{4})/` that only matches the *last* day-month-year triple in a range string. For `"20 Jun & 4 Jul 2026"`, the V8 `Date` parser permissively returns `2004-07-19T16:00:00Z`, short-circuiting before the regex runs. |
| Trigger | Mandai never adopted the unified `extractDateTime()` pipeline (`apps/scraper/src/lib/date-handler.ts`); it has no `raw_date_text` storage, no DB rules, no DeepSeek fallback, no occurrence generation. |
| Hidden amplifiers | (a) Cards with `dateLabels = undefined` silently default to `new Date()` (now), polluting every "Today" slot with non-event cards (PDFs, venue rentals, brand pages). (b) `is_free: false` is hard-coded at `apps/scraper/src/sources/mandai.ts:157`, masking truly free items. (c) PLUME's `$50 per person` price in description is ignored — Mandai never extracts prices. |

## Verification of Leopard Keeper Talk (the one "correct" row)

Cross-checked `https://www.mandai.com/en/see-and-do/keeper-talks.html` (the daily keeper-talks index) — has 47 daily talks (Cheetah, Tiger, Lion, Pangolin, …) but **no Leopard Keeper Talk**. So row 13 is genuinely a one-off special event for International Leopard Day (May 3); the date is correct.

## Strategy

Three orthogonal fixes, ordered by ROI:

1. **Filter** — drop 5 non-event cards before they enter the pipeline (cheap, removes pollution).
2. **Date parser rewrite** — handle range / discrete-multi-session / `Daily` correctly, store `raw_date_text`, generate occurrences for multi-session events.
3. **Price extraction** — opportunistic regex on description for `$NN per person`.

Phases 1–2 are required. Phase 3 is nice-to-have. Pipeline integration (DeepSeek fallback) is optional and only worth it if Mandai's date format keeps drifting.

## Order

| # | Phase | Risk | Depends |
|---|---|---|---|
| 0 | Baseline + delete PLUME 2004 row | none | none |
| 1 | Card filter (kill 5 non-events) | low | P0 |
| 2 | Rewrite `parseMandaiDate` (TDD core) | medium | P1 |
| 3 | Hook into `extractDateTime()` pipeline (optional) | low | P2 |
| 4 | Price extraction from description | low | P2 |
| 5 | E2E + sanity verification | none | P1+P2+P4 |
| 6 | Backfill cleanup + docs | none | P5 green |

## TDD methodology — applies to every phase

For every code change in P1 / P2 / P3 / P4:

1. **Red** — write the failing test first. The test must reference a real Mandai card from the audit table above (or a documented edge case). Run the test to see it fail with the expected error.
2. **Green** — write the *minimum* code to make the test pass. No extra branches, no speculative handling.
3. **Refactor** — only with green tests as safety net. Don't change behaviour during refactor.
4. **Commit per cycle** — small commits keep `git bisect` useful when something breaks later.

Forbidden during this work:
- Implementing logic before the failing test exists.
- Skipping a `Red` step "because the test obviously passes" — this hides assumption errors.
- Mocking the actual Mandai HTML — use real fixtures captured in P0.

## Phase details

### P0 — Baseline + delete PLUME

**Goal:** lock a "before" snapshot and remove the year-2004 garbage row so it doesn't haunt later steps.

Tasks:
- New `apps/scraper/test/fixtures/mandai-events-page-2026-05-01.html` — full HTML capture of `https://www.mandai.com/en/discover-mandai/events.html`.
- New `apps/scraper/test/fixtures/mandai-keeper-talks-2026-05-01.html` — full HTML capture of the keeper-talks index, used in P1 for "is this card from the daily roster?" sanity tests.
- New `docs/audits/mandai/2026-05-01-before.md` — exports the 14 DB rows + a one-paragraph summary.
- SQL: `DELETE FROM events WHERE source = 'mandai' AND start_time < '2020-01-01';` (deletes only PLUME).

Acceptance: fixtures committed; `before.md` produced; PLUME row gone from prod DB.

### P1 — Card filter (TDD)

**Goal:** the 5 non-event cards (E-Guide, Selfie Stations, Ranger Buddies, Contest 5 Worlds, Curiosity Cove Birthday) are dropped before reaching `upsertEvents()`.

**TDD cycles:**

1. *Red:* Create `apps/scraper/test/lib/handlers/mandai-filter.test.ts`. Add 14 cases — one per real card from P0 fixture. Assert `isLikelyMandaiEvent(card)` returns true for 9 and false for 5. File doesn't exist yet → tests fail with `Cannot find module`.
2. *Green:* Create `apps/scraper/src/lib/handlers/mandai-filter.ts` exporting `isLikelyMandaiEvent(card: MandaiCard): boolean`. Minimum logic:
   - `ctaLink` ends in `.pdf` → false
   - `ctaLink` includes `/venues-for-hire/` → false
   - `ctaLink` includes `/see-and-do/selfie-` → false
   - `ctaLink` host is neither `mandai.com` nor `minecraftexperience.com` → false
   - `dateLabels` is `undefined` / empty array / empty string → false
   - else → true
3. *Refactor:* extract URL allowlist into a constant. Run tests, must stay green.
4. *Red:* add a test for `isLikelyMandaiEvent` returning `{ ok: true, review: 'needs_review' }` (or similar) for cards whose description matches `/Stay tuned|Coming soon/i` → fail.
5. *Green:* extend filter to return a discriminated union `{ ok: true, review?: 'needs_review' } | { ok: false }`.
6. *Refactor:* tighten types; ensure scraper consumer compiles.

Integration:
- `apps/scraper/src/sources/mandai.ts` line 129 loop: `const decision = isLikelyMandaiEvent(card); if (!decision.ok) continue; ...`. If `decision.review`, set `review_status: 'needs_review'` on the insert.

Acceptance:
- `pnpm --filter @sg-today/scraper test` green.
- After re-scrape: `SELECT count(*) FROM events WHERE source='mandai'` drops from 14 → 9.

### P2 — Rewrite `parseMandaiDate` (TDD core)

**Goal:** correctly produce `start_time`, `end_time`, `is_recurring`, `raw_date_text`, and (for multi-session) `_pendingOccurrences` for every real Mandai card.

**New API** (`apps/scraper/src/lib/handlers/mandai.ts`):

```ts
export interface MandaiDateResult {
  start_time: string;      // ISO, SGT
  end_time: string | null; // ISO, SGT, null for single-day or open-ended Daily
  is_recurring: boolean;
  raw_date_text: string;
  occurrences?: { date: string; time?: string }[];  // YYYY-MM-DD format
}

export function parseMandaiDateLabels(
  dateLabels: string | string[] | undefined,
  timeLabels?: string[],
): MandaiDateResult | null;  // null = unparseable; scraper must skip
```

**TDD cycles** — one per shape, in this order:

1. **Single date** `"3 May 2026"` (Leopard)
   - *Red:* test asserts `start_time` SGT date = 2026-05-03, `end_time = null`, `is_recurring = false`. New parser doesn't exist → fail.
   - *Green:* implement single-date branch.
2. **Single date with time** `"3 May 2026"` + `timeLabels: ["4:15pm"]`
   - *Red:* test asserts `start_time` SGT = 2026-05-03 16:15.
   - *Green:* merge `timeLabels[0]` into `start_time`.
3. **Range with hyphen** `"3 April - 3 May 2026"` (Capy)
   - *Red:* test asserts `start_time` = 2026-04-03, `end_time` = 2026-05-03, `is_recurring = true` (span ≥ 7d).
   - *Green:* implement range parser; **explicitly forbid `new Date(label)`** to prevent regressions.
4. **Range with em-dash, no year on left** `"2 – 31 May 2026"` (Save Our Songbirds)
   - *Red:* test asserts `start_time` = 2026-05-02, `end_time` = 2026-05-31.
   - *Green:* normalise `[–—]` → `-`; allow left side to inherit year from right.
5. **Discrete sessions with `&`** `"20 Jun & 4 Jul 2026"` (PLUME)
   - *Red:* test asserts `start_time` = 2026-06-20, `end_time` = 2026-07-04, `is_recurring = true`, `occurrences = [{date:'2026-06-20'},{date:'2026-07-04'}]`. **Critical regression test: assert year is 2026, not 2004.**
   - *Green:* split on `&`, parse each segment, flatten to occurrences.
6. **Discrete with mixed range + `&`** `"2 – 3 & 9 – 10 May 2026"` (Songbird Booth)
   - *Red:* test asserts 4 occurrences: 5/2, 5/3, 5/9, 5/10.
   - *Green:* recursively expand each `&` segment through the range parser.
7. **`Daily`** `["Daily"]`
   - *Red:* test asserts `start_time` = today 00:00 SGT, `end_time = null`, `is_recurring = true`.
   - *Green:* keyword branch.
8. **Unparseable / undefined**
   - *Red:* test asserts `parseMandaiDateLabels(undefined)` returns `null`; same for `[""]`, `["???"]`.
   - *Green:* explicit nullable returns.

After all 8 cycles green: refactor to share helpers (`parseSingleDayMonthYear`, `normaliseDashes`, `expandSegment`). Tests must stay green throughout.

**Hard rules in P2:**
- ❌ `new Date(label)` for any user-supplied string — only `new Date(Date.UTC(y, m-1, d))` with structured ints.
- ✅ All times constructed in SGT (UTC+8). Reuse helpers from `apps/scraper/src/lib/date-utils.ts` if they exist; otherwise add `sgtIso(year, month, day, hour=0, minute=0)`.
- ✅ `raw_date_text` = the original `dateLabels[0]` string, *unchanged*. Future re-processing depends on this.

**Scraper integration** (`apps/scraper/src/sources/mandai.ts:148`):
```ts
const result = parseMandaiDateLabels(card.dateLabels, card.timeLabels);
if (!result) continue;
inserts.push({
  ...
  start_time: result.start_time,
  end_time: result.end_time,
  is_recurring: result.is_recurring,
  raw_date_text: result.raw_date_text,
  ...(result.occurrences ? { _pendingOccurrences: result.occurrences } : {}),
});
```

Acceptance:
- Unit-test coverage on `mandai.ts` ≥ 95%.
- Integration test `apps/scraper/test/sources/mandai.integration.test.ts` runs scraper against P0 HTML fixture and asserts exactly 9 inserts (post-filter), each with non-null `raw_date_text`, no `start_time` equal to `Date.now()`.
- PLUME regression test passes (year 2026, not 2004).

### P3 — Hook into `extractDateTime()` pipeline (optional)

**Goal:** Mandai gets DB rules + DeepSeek fallback for free, like SISTIC/GBTB.

Tasks:
- In `apps/scraper/src/lib/date-handler.ts` source dispatch, add a `mandai` branch that calls `parseMandaiDateLabels` from P2 as a step-3 source handler.
- DeepSeek fallback (step 6) automatically applies when handler returns null.

TDD: extend `apps/scraper/test/lib/date-handler.test.ts` with one Mandai case before adding the branch (Red → Green).

Defer if Mandai's HTML structure stays stable for ≥ 1 month after P2 ships.

### P4 — Price extraction (TDD)

**Goal:** PLUME `"$50 per person"` ends up in `price_min`. `is_free` no longer hard-coded.

TDD cycles:
1. *Red:* test `extractMandaiPrice("...$50 per person...") === { price_min: 50, price_max: 50, currency: 'SGD', is_free: false }`.
2. *Green:* regex `/\$(\d+(?:\.\d+)?)\s*(?:per\s+person|per\s+pax|onwards|each)?/i`.
3. *Red:* test that `"non-refundable fee of S$10"` returns `null` (false-positive guard).
4. *Green:* exclude phrases containing `fee|deposit|service charge`.
5. *Red:* test ranges `"$30 - $50"` → `price_min: 30, price_max: 50`.
6. *Green:* range branch.
7. *Red:* test `"Free admission"` / `"complimentary"` → `is_free: true`.
8. *Green:* free-keyword branch.

Integration: `mandai.ts:157` swap `is_free: false` → `is_free: priceResult?.is_free ?? null`.

Acceptance: PLUME row has `price_min = 50` after re-scrape.

### P5 — E2E + sanity verification

Tasks:
- Run `pnpm --filter @sg-today/scraper test` — all green.
- Run `pnpm --filter @sg-today/scraper start:local` once against prod Supabase. Confirm `events` row count for `source='mandai'` is 9.
- New `docs/audits/mandai/2026-05-01-after.md` mirroring before.md.
- Manual web check: `cd apps/web && pnpm dev`, open Today filter:
  - PLUME does **not** appear (deleted in P0, and June date wouldn't show today anyway).
  - Capy / Pango-pup / Robodogs / Save Our Songbirds appear today (because today = 2026-05-01 falls inside their `start_time`–`end_time` range).
  - E-Guide / Selfie Stations / Ranger Buddies / Contest / Curiosity Birthday do **not** appear.
- Run `cd apps/web && pnpm test:e2e` — Playwright suite must stay green (date-mock tests should not regress).

Acceptance: all checks pass; `after.md` produced.

### P6 — Backfill cleanup + docs

Tasks:
- One-shot SQL to remove stale non-event rows still sitting from before P1:
  ```sql
  DELETE FROM events WHERE source='mandai' AND source_id IN (
    'night-photography-e-guide',
    'selfie-stations',
    'ranger-buddies',
    'contest-5-worlds-endless-exploriation-game-on',
    'curiosity-cove-birthday'
  );
  ```
- Update `CLAUDE.md`:
  - "Scrapers with `raw_date_text`" list → add Mandai.
  - "Architecture" `apps/scraper/src/lib/handlers/` line → mention `mandai-filter.ts`, `mandai-price.ts`.
  - If P3 done, "DeepSeek is called during scraping when:" → add Mandai.
- Commit chain (Conventional Commits):
  - `fix(scraper): filter non-event cards from Mandai events page`
  - `fix(scraper): rewrite Mandai date parser to handle ranges and multi-session`
  - `feat(scraper): hook Mandai into unified extractDateTime pipeline` (P3 only)
  - `feat(scraper): extract Mandai prices from event descriptions`
  - `chore(db): remove stale non-event Mandai rows`
  - `docs: update CLAUDE.md for Mandai pipeline changes`

## Acceptance criteria (whole plan)

1. `pnpm --filter @sg-today/scraper test` green; mandai handler coverage ≥ 95%.
2. After full re-scrape, exactly 9 Mandai rows in DB; every row has non-null `raw_date_text`.
3. PLUME row has `price_min = 50` and `start_time` year = 2026.
4. Capy / Pango-pup / Robodogs / Save Our Songbirds visible on `/` (Today filter) on 2026-05-01.
5. `start_time = Date.now()` no longer occurs for any Mandai row.
6. `before.md` and `after.md` audits committed under `docs/audits/mandai/`.
7. `CLAUDE.md` updated.

## Risk register

| Risk | Mitigation |
|---|---|
| Mandai's CMS changes `data-props` shape during fix work | P0 fixture is a fixed snapshot; tests run against it, not live HTML. Live regressions caught by next scheduled scrape, not by unit tests. |
| `parseMandaiDateLabels` regresses on a new format we haven't seen | P3 (DeepSeek fallback) catches it. Without P3, monitor `scraper_runs` for null `start_time` and add a TDD case. |
| Time zone bugs (GitHub Actions runs UTC) | All ISO construction goes through `sgtIso()` helper; no `new Date(year, m, d)` (local-time interpretation). Add a test that runs with `process.env.TZ='UTC'` and `process.env.TZ='Asia/Singapore'` and checks identical output. |
| `is_free = null` breaks frontend price badge | Inspect `apps/web/components/event-card.tsx` for `is_free` checks; ensure `null` falls back to "show price if present, else nothing" (same as paid-but-no-price). Add Playwright assertion if needed. |
| 6-hour cron means prod doesn't reflect fix immediately | Document in PR description; trigger workflow manually after merge for fast verification. |

## Out of scope

- Mandai detail-page deep-fetch for richer prices (only PLUME has `$` in description).
- Splitting Capy / Pango-pup / Minecraft "long-running campaign" rows into per-day occurrences (they're correctly modelled as `start_time`+`end_time` ranges; no UX gain from explosion).
- Replacing `slugify(title)` source_id with a stabler key (titles look stable enough; revisit if PR-merge dedup breaks).
