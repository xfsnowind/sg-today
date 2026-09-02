# Concert Section & On-Sale Information Design

Issue: [#60](https://github.com/xfsnowind/sg-today/issues/60)
Date: 2026-09-02
Status: approved for implementation

A concert section that is not bound to "today", showing future concerts with
their ticket-release information. Sibling spec:
`2026-09-02-onsale-extraction-design.md` (#61) covers thekallang extraction.

---

## 1. Problem

A concert's decisive moment is not the performance date but the **ticket
release**. By the time the show is near, tickets are long gone, so displaying
the event then has no value to the user.

Two structural gaps today:

1. **Concerts cannot surface.** The homepage queries `date: "today"`, so a
   concert playing in four months can never appear. There is no route that
   lists future concerts.
2. **No on-sale data exists.** No column, no extraction, nowhere. Verified:
   `on_sale`, `onsale`, `booking_open`, `presale`, `ballot`, `sale_start`
   appear nowhere in `supabase/migrations/`, `packages/types/`,
   `apps/scraper/src/`, or `apps/web/app/`.

## 2. Data basis (measured 2026-09-02)

SISTIC's detail API already returns a structured on-sale timestamp, and
`sistic.ts:80` **already calls that endpoint** — only the
`SisticDetailResponse` interface (`sistic.ts:107-111`) declares just three
fields, keeping it out of TypeScript's view. **Zero extra requests.**

```
on_sale_date   = '2026-07-20T15:00:00'   structured release timestamp
soldout_status = 0                        real field; can revive is_sold_out
```

| Metric | Measured |
| --- | --- |
| `on_sale_date` non-null | 79 / 79 = 100% |
| release → performance lead | min 30d / median 147d / max 374d |
| newest `on_sale_date` seen | 2026-08-28 (the field is live) |
| release timestamp in the **future** | **0%** |
| SISTIC concert inventory | 124 |

**Semantics.** For SISTIC, `on_sale_date` is **historical metadata, not a
forecast** — SISTIC only lists an event *after* tickets open (re-verified
against the 40 furthest-out shows, through 2027-04-23: still zero future
releases; the public listing has no "on sale soon" state). So this spec
delivers "**when tickets went on sale**" (enabling a "just on sale" signal),
never "when they *will*". The latter requires #61.

### Coverage limit worth stating up front

SISTIC does **not** carry stadium-scale concerts. Measured against a full
SISTIC crawl (343/343 rows), these 18 acts appear **only** on thekallang:
BTS, Bruno Mars, Jay Chou, The Weeknd, BIGBANG, Stray Kids, ENHYPEN, NCT 127,
ITZY, Maroon 5, Post Malone, YOASOBI, Westlife, BABYMONSTER, Guns N' Roses,
LANY, Wave To Earth, Avenged Sevenfold — their ticketing runs through
Ticketmaster SG. The two sources barely overlap (thekallang-unique: 27/34).

Consequence: **this spec alone does not satisfy the original intent for the
concerts that need it most.** #61 is required, not optional.

## 3. Decisions

| # | Decision | Rationale |
| --- | --- | --- |
| 1 | Section + dedicated route, **no new category** | A new category needs a `category_keywords` CHECK-constraint migration, and a violation **fails the whole request, losing the event batch**. More fundamentally, "on sale" is a **state**, not a genre — forcing it into `category` pollutes `music`. |
| 2 | Copy the `/exhibitions` pattern | `ExhibitionRail` + `/exhibitions` (filters, URL sync, GA4) is a proven pattern; reuse wholesale. |
| 3 | Rail sorts by `on_sale_at` **descending** | Newest release first — a "just on sale" feed. |
| 4 | Rail also carries **this week's** shows | Imminent shows need a nudge even if tickets opened long ago; the user can seek resale. Whether they *can* buy is out of scope. |
| 5 | Add **2 columns only** | `presale_at` / `on_sale_note` have no data source until #61 — adding them now yields permanently-empty columns, the exact `is_sold_out` failure mode. |

## 4. Schema

```sql
alter table events
  add column on_sale_at        timestamptz,
  add column is_sold_out_known boolean not null default false;

create index idx_events_on_sale_at on events (on_sale_at desc nulls last);
```

`is_sold_out_known` separates "confirmed not sold out" from "never checked".
Today `is_sold_out` is hardcoded `false` in every scraper (`esplanade.ts:138`,
`nlb.ts:161`, `meetup.ts:167`, `sistic.ts:686`, …) and cannot distinguish the
two, so filtering on it treats never-checked events as available. SISTIC's
`soldout_status` gives a real value; write the flag alongside it.

`packages/types` — add both fields to `Event` and `EventInsert`.

## 5. Scraper: SISTIC field mapping

`sources/sistic.ts`:

- `SisticDetailResponse` gains `on_sale_date?: string | null` and
  `soldout_status?: number | null`
- Map to `on_sale_at`; `soldout_status === 1` → `is_sold_out: true` plus
  `is_sold_out_known: true`

### Timezone (hard requirement)

`on_sale_date` carries **no timezone suffix** (`'2026-07-20T15:00:00'`) and is
SGT. Parse through the Luxon wrapper `lib/sgt-time.ts`. **Never**
`new Date(str)` — that reads as UTC and shifts everything 8 hours. A release
time wrong by 8 hours is worse than no release time at all.

Keep minute precision: `12PM` must not be truncated to a date. The precise
moment is the point.

### Incremental fetching (cost control)

`on_sale_date` exists **only on the detail endpoint**, and `sistic.ts:399`
currently fetches detail only for events where `needsTimeEnrichment()` is
true. Reading on-sale for all ~124 concerts would mean fetching detail for
events whose time is already correct — pushing against the existing
`MAX_DETAIL_FETCHES = 350` budget, every single day.

```
events.on_sale_at is not null  → skip the detail fetch
events.on_sale_at is null      → fetch once, write, never again
```

No hashing needed: a release timestamp is a **historical fact and immutable**,
so "already fetched" means "valid forever" — no TTL, no content hash. In the
steady state only newly-listed shows are fetched.

> Contrast with #61: there the source is prose and a promoter may **append** a
> presale tier, so #61 must hash content rather than mark events done. Here the
> field is structured and immutable, so a mark is sufficient.

## 6. Query layer

`EventFilters` gains:

- `concertsOnly?: boolean` — `category @> {music}` **and**
  `start_time > now()`, **bypassing the `date` window** (the core of this
  feature: not bound to "today")
- `orderBy?: "start_time" | "on_sale_at"` — default `start_time`; the rail
  passes `on_sale_at`

### ⚠️ getEvents is dual-path — both paths must change

`getEvents()` runs Query 1 (non-recurring `events`) and Query 2 (recurring via
`event_occurrences`); see `docs/web-architecture.md`. Two specific hazards:

1. **Q1 hardcodes its ordering** (`events.ts:264`:
   `.order("start_time", { ascending: !isPast })`). `orderBy` must thread
   through rather than being bolted on.
2. **Every `date` branch forces a `start_time` window** (`events.ts:268`, `272`,
   `279`). `concertsOnly` therefore needs its **own branch**, not an extra
   clause on an existing one, or the window will re-narrow the result.

Concerts are essentially all non-recurring, so Q2 rarely contributes — but the
ordering parameter must still be consistent across both paths or pagination
will interleave wrongly.

Any new list read must paginate: PostgREST clamps at 1000 rows. Reuse the
`/exhibitions` walk (`PAGE_SIZE = 200`, `MAX_PAGES = 50`).

## 7. Presentation

### 7.1 Homepage rail — `components/concert-rail.tsx`

Model on `components/exhibition-rail.tsx`, whose bucket + secondary ranking
(`rankForRail`, `KIND_BUCKET`, `BUCKET_BASE`) maps directly onto what is needed
here.

| Class | Test | Why included | Badge |
| --- | --- | --- | --- |
| **This week** | `start_time` within 7 days | Imminent; nudge the user to seek resale | `⏰ This week` |
| **Just on sale** | newest `on_sale_at` | Tickets just opened, buyable now | `🎟️ Just on sale` |

- Bucket 0 = this week (urgency outranks novelty), bucket 1 = the rest by
  `on_sale_at` descending
- Deduplicate: an event matching both appears once, taking `⏰ This week`
- Measured reference: thekallang alone had **5** shows within 7 days on
  2026-09-02; SISTIC adds more
- Mount in `app/[locale]/home-client.tsx`

### 7.2 Route — `app/[locale]/concerts/`

Mirror the `exhibitions/` trio:

- `page.tsx` — server fetch, JSON-LD, i18n metadata, `runtime = "edge"`,
  paginated walk
- `concerts-client.tsx` — list, filter state, URL sync (`?filter=`), GA4
  `trackEvent`
- `concert-filters.tsx` — desktop + mobile variants, following
  `exhibition-filters.tsx`'s `FilterKey` shape

Filters: `this-week` / `on-sale-recent` (opened within 14 days) / `free` /
`this-month` / `has-tickets` (not sold out, needs `is_sold_out_known`).

### 7.3 Badges (first match wins)

1. Performance within 7 days → `⏰ This week`
2. `on_sale_at` within 14 days → `🎟️ Just on sale`
3. Older → `On sale`
4. `on_sale_at` null → **no on-sale badge** (never guess), but `⏰ This week`
   still applies if imminent
5. `is_sold_out_known && is_sold_out` → `Sold out`, and demote in the rail

### 7.4 i18n and links

Both locales (`/` and `/zh`). Internal `<Link>` **must** import from
`@/i18n/navigation`, never `next/link` — enforced by
`apps/web/scripts/check-link-imports.sh`.

## 8. Social posts

`social/query.ts:173` currently filters on `is_sold_out` / `status` /
`image_url`. Add the on-sale dimension so music/concert themes prefer
just-opened shows and demote long-running sales.

Caption should carry the release time and a CTA to `/concerts` — see
[#62](https://github.com/xfsnowind/sg-today/issues/62) for the per-platform
URL rules (RedNote must **not** carry a URL).

⚠️ Events with `on_sale_at` null must **not** be excluded from the candidate
pool, or every non-SISTIC concert disappears from social selection.

## 9. Test strategy

TDD throughout: write the failing test, watch it fail for the right reason,
then implement.

**Scraper (unit)**
- `'2026-07-20T15:00:00'` → `2026-07-20T07:00:00Z` (SGT→UTC, pinned)
- `soldout_status: 1` → `is_sold_out` and `is_sold_out_known` both true
- field absent → `on_sale_at` null, no throw
- empty string / malformed → null, no data corruption
- `on_sale_at` already set → **no detail request** (assert fetch call count)
- `on_sale_at` null → fetched and written
- two consecutive runs → detail request count drops materially

**Query layer (unit)**
- `concertsOnly` returns only `start_time > now` rows whose category has music
- `orderBy: "on_sale_at"` sorts descending with nulls last
- both dual-paths order consistently; paging neither duplicates nor drops

**Presentation**
- unit: badge text correct across all five states, including null → no badge
- unit: an event within 7 days appears even when `on_sale_at` is old
- unit: an event matching both classes appears once, badged `⏰ This week`
- unit: `on_sale_at` null + performing this week still appears
- e2e: `/concerts` renders; filters mutate the URL; back restores state
- e2e: `/zh/concerts` works

**Social**
- just-opened shows rank ahead of long-running sales
- `on_sale_at` null events are not dropped from the pool

## 10. Acceptance criteria

- [ ] Migration applied; `packages/types` updated
- [ ] **Live rows with non-null `on_sale_at` > 0** (verified against real data,
      not just green unit tests)
- [ ] **Timezone correct**: spot-check 3 shows against SISTIC's own pages
- [ ] Rail present, sorted by `on_sale_at` descending
- [ ] Rail carries **both** classes, with this week's shows ranked first
- [ ] **Incremental fetching works**: second consecutive run issues materially
      fewer SISTIC detail requests
- [ ] `/concerts` live with filters, JSON-LD, i18n (en + zh)
- [ ] `is_sold_out` genuinely written (no longer uniformly false)
- [ ] music/concert social posts carry release info
- [ ] Every phase has a preceding failing test;
      `/sg-today-precommit-checks` green

## 11. Risks

- 🚨 **Do not build a second `is_sold_out`.** That column has existed since the
  initial schema — with an index, a type, and UI branches — yet every scraper
  hardcodes `false`. It has never once been detected. `on_sale_at` has the same
  failure mode, which is why acceptance demands **live non-null rows**, not
  passing tests. This spec also revives `is_sold_out` via `soldout_status`.
- 🚨 **Timezone**: §5. Eight hours off is worse than absent.
- 🚨 **Detail-request inflation**: §5. Without incremental fetching, ~124
  detail fetches recur daily, exhausting `MAX_DETAIL_FETCHES = 350` and
  lengthening every scrape.
- **No empty columns**: `presale_at` / `on_sale_note` wait for #61.
- **ADD-only**: new fields, components, and routes are safe additions. Do
  **not** loosen existing date regexes for this — that has broken
  NParks/SISTIC corner cases twice before.
- **Dual-path**: §6. A change to one path only produces bugs that appear under
  some filters and not others.
- **Admin pagination**: PostgREST clamps at 1000 rows.

## 12. Dependencies

- Blocks: none
- Requires: [#63](https://github.com/xfsnowind/sg-today/issues/63) — fixed in
  `6f5b37c2`. Without it `Maroon 5 Asia 2027` classifies as `others` and never
  enters the `category @> {music}` section at all.
- Follow-on: [#61](https://github.com/xfsnowind/sg-today/issues/61) — extends
  the badge from "On sale" to "Tickets open <date>" and unlocks digest alerts.
- Related: [#62](https://github.com/xfsnowind/sg-today/issues/62) — caption CTA.

---

<sub>Research: 2026-09-02. SISTIC events/event-detail API crawled in full
(343/343 rows, 79 concert details); thekallang's 34 future shows rendered
individually with Playwright for the overlap comparison.</sub>
