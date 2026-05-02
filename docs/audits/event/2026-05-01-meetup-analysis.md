# Meetup scraper issue analysis — 2026-05-01 audit

Trace of every meetup-tagged finding in `docs/audits/event/2026-05-01.md` back to
`apps/scraper/src/sources/meetup.ts` (the only meetup-touching source file — there
is no `lib/handlers/meetup-*.ts`). Companion files referenced: `apps/scraper/src/lib/categorize.ts`
(generic, no meetup branch) and `apps/scraper/src/lib/upsert.ts` (price-priority
correction).

## Summary

- Total meetup events audited: **206**
- Real bugs identified: **38** events (29 `is_free_mismatch` + 9 `wrong_time`)
- Audit-agent overreach / reasonable disagreement on category: **~95–100** events
  out of the 110 category rows
- External / out-of-scope: **2** `permanently_unverifiable` (Cloudflare blocking
  the audit agent, not the scraper)

The single most impactful real bug is **price extraction**: the scraper trusts the
`feeSettings` field on the GraphQL `recommendedEvents` feed, but that field is
almost always `null` even when the event is paid. There is no description-prose
fallback. 28 of 29 mismatches would be caught by adding a regex/labeled-price
extractor on `description`, and 1 would be caught by re-fetching the event detail
GraphQL or scraping the JSON-LD on the event page.

## 1. `is_free_mismatch` (29 events) — REAL BUG (high priority)

### 1.1 Root cause

`apps/scraper/src/sources/meetup.ts` lines 111–134, in `normalizeEvent`:

```ts
const isFree =
  node.feeSettings == null || node.feeSettings.amount == null || node.feeSettings.amount === 0;
...
return {
  ...
  category: categorizeEvent(node.title ?? "", description, isFree, "meetup"),
  price_min: node.feeSettings?.amount ?? null,
  price_max: node.feeSettings?.amount ?? null,
  currency: node.feeSettings?.currency ?? "SGD",
  is_free: isFree,
  ...
};
```

`feeSettings` is the **only** price channel. The GraphQL query (lines 13–38)
requests it via `recommendedEvents`. Empirically, that feed returns
`feeSettings = null` for the vast majority of paid events — including all 28
description-priced events in the audit. The audit's row 700 (line 700 of the
report) is the lone case where the audit could see structured data
(`feeSettings 30 AUD`), and even there our DB has `is_free=true`, suggesting that
either (a) the feed dropped the field by the time we scraped, or (b) the AUD
currency caused a downstream issue. Either way, the field is unreliable.

The audit description body of `apps/scraper/src/lib/upsert.ts` (price-priority
correction at lines 47–66) only fires when `insert.price_min > 0`. Because the
scraper never sets `price_min` for description-only-priced events, the fail-safe
never triggers — `is_free=true` is passed through to the DB.

### 1.2 Missing extraction channels (counted from rows 683–713)

| Channel the audit agent used                              | Events |
| --------------------------------------------------------- | -----: |
| `Body $` regex on description (e.g. `$12/pax`, `$45`)     |     19 |
| `Context-priced` (`Cost:`, `Entry:`, `Fee:`, `Price:`)    |      9 |
| `feeSettings` AUD (structured field that scraper reads)   |      1 |
| **Total**                                                 | **29** |

That is, **28 of 29 (97%)** description-only — the scraper has zero coverage for
this. The remaining 1 (volleyball clinic, AUD 30) is theoretically read but
looks like recommendedEvents is silently nulling the field for SG-recommended
events whose group is in another country (the volleyball group description shows
"AUD" pricing — likely a Sydney-listed group surfaced into the SG feed).

Notable mis-flagged events (price → flagged free):
- `Speed Dating $45` (rows 690, 691)
- `Volleyball Clinic $30 / $150` (rows 700, 708)
- `KTV Karaoke $12-16` (row 694)
- `Boardgame Night $12-15` (rows 683, 689, 695, 697, 702, 704)
- `Speed Talking 699 THB` (row 703 — note: THB, not SGD; the scraper would also
  need currency normalisation)
- `Bouldering + Dinner $5` (row 685)
- `Pickleball $22` (row 696)
- `TGB Buildathon $50 credits` (row 688) — false positive on the audit-agent
  side (the "$50,000 in credits" is a sponsor offer, not a ticket price), so the
  fix should be tolerant of sponsor copy.

### 1.3 Recommended fix outline

File: `apps/scraper/src/sources/meetup.ts` — add a description price extractor
and let it override `feeSettings` when feeSettings is absent.

Proposed shape (mirrors the existing per-source `*-price.ts` handlers in
`apps/scraper/src/lib/handlers/`):

1. **New file `apps/scraper/src/lib/handlers/meetup-price.ts`** with two layers,
   in priority order:
   - **Labeled-price layer** (high precision): regex on the body searching for
     `(Cost|Entry|Fee|Price|Entrance fee|Ticket|Pricing|AMOUNT|Fees)\s*[:：]\s*(?:S?\$|SGD\s*)?(\d+(?:\.\d+)?)` — extract the first numeric. Optionally extract a range when the label is followed by `from $X to $Y` or `$X / $Y`.
   - **Bare-`$` layer** (lower precision): regex `\$\s*(\d+(?:\.\d+)?)` with an
     **exclusion list** (`credits`, `worth`, `valued at`, `prize`, `giveaway`,
     `RedeemSG`, `voucher`) to skip sponsor / prize copy. Also skip when the
     `$X` is preceded by `>`, `~` (USD conversion), or appears next to a foreign
     currency code (`THB`, `USD`, `MYR`).
   - Set `currency = "SGD"` when the match is bare `$` in a SG-tagged event;
     skip otherwise.
2. **Wire it into `normalizeEvent`**: after the `feeSettings` block, if
   `isFree === true` AND `description` is non-empty, run the extractor. If it
   returns a numeric price > 0, set `price_min`/`price_max` from it and flip
   `is_free = false`. Keep `feeSettings` as the authoritative source when present.
3. **Currency edge case** (the AUD 30 row): when `feeSettings.currency` is set
   but is **not** SGD/USD, we currently happily store `currency = "AUD"` and
   `price_min = 30`. The upsert price-priority correction (`hasPrices = true`)
   should still flip `is_free = false`. So this case suggests either the field
   was actually `null` at scrape time, or the recommendedEvents feed scrubbed it
   between our scrape and the audit. Either way, a description-prose fallback
   would have caught it (the description mentions "$30 per session" — see row
   708, same event different ID).

No change to `categorize.ts` is needed; the recalculation in `upsert.ts` already
re-runs `categorizeEvent` with the corrected `is_free`, so the inferred
"free" cascade will self-correct.

## 2. `wrong_time` (9 events) — REAL BUG (medium priority)

### 2.1 Root cause

`apps/scraper/src/sources/meetup.ts` line 119:

```ts
start_time: node.dateTime ?? new Date().toISOString(),
end_time: node.endTime ?? null,
```

The scraper passes the GraphQL `dateTime` string straight through. Empirically
(triangulating audit data), the `recommendedEvents` GraphQL feed returns
`dateTime` as a wall-clock-time of the event venue **stamped with the feed
caller's timezone (+08:00 SGT)**, not the venue's actual timezone. For SG events
this is correct. For non-SG online events it produces a wrong UTC.

Math, verified against rows 59–67:

| Event location | Audit JSON-LD                | Stored DB              | Δ (DB − actual) | Explanation |
| -------------- | ---------------------------- | ---------------------- | --------------: | ----------- |
| Bangkok +07:00 | `2026-04-25T18:00:00+07:00` (= 11:00Z) | `2026-04-25T10:00:00+00:00` (= 10:00Z) | −60 min  | Feed returned `2026-04-25T18:00:00+08:00` → 10:00Z. Off by `08-07 = 1`h. |
| India  +05:30  | `2026-04-25T20:00:00+05:30` (= 14:30Z) | `2026-04-25T12:00:00+00:00` (= 12:00Z) | −150 min | Feed returned `2026-04-25T20:00:00+08:00` → 12:00Z. Off by `08-05.5 = 2.5`h. |

So the formula error is exactly: `actual_offset_hours − 8`. The feed is
hard-coded to claim SGT for every event because we set
`filter: { city: "Singapore", country: "sg" }` (line 77).

All 9 affected events are non-SGT online events with foreign-host groups
(`bangkok-public-speaking`, `colombo-networking-und-business-strategie`,
`it-referrals` / India IT, `meetup-group-klvwfucg` Vietnamese tagline `miễn phí`).

### 2.2 Recommended fix outline

File: `apps/scraper/src/sources/meetup.ts`.

The cleanest fix is to **detect "online + non-SG" events and either correct or
skip them**. Three options ordered by effort:

1. **Skip them.** Filter `node.eventType === "online"` AND
   `(node.group?.urlname || node.title)` matches non-SG keywords (Bangkok,
   Colombo, India IT, +07:00 / +05:30 group hints, Vietnamese
   `miễn phí`, etc.). They're usually low-relevance to a SG audience anyway.
   Lowest engineering cost; matches the "SG events for SG audience" intent.
2. **Re-fetch the JSON-LD** on the meetup detail page for events flagged as
   `eventType=online` and override `start_time` / `end_time` from the
   `schema.org` Event JSON-LD (which carries the correct offset). This mirrors
   the pattern STB / SISTIC / SportsHub already use. Cap fetches per run to
   avoid runaway. Keep the GraphQL value as a fallback.
3. **Query venue timezone explicitly** in the GraphQL query. The meetup gql2
   schema exposes `dateTime` only, but `event` queries may expose
   `timezone` / `tzDb` fields; verify and switch. Most accurate but requires
   schema research.

Recommendation: **Option 2** (re-fetch JSON-LD for `online` events), capped at
~50 fetches per run. It generalises beyond just timezone bugs and gives us the
correct `feeSettings` too as a side benefit.

## 3. Category disagreements (110) — mostly audit-agent overreach

### 3.1 Breakdown (informal classification)

Walking the meetup category rows in §category missing (lines 397–442),
§category wrong (lines 461–498) and §category wrong free (lines 530–560):

| Bucket                                                  | ~Count | Notes |
| ------------------------------------------------------- | -----: | ----- |
| **Reasonable disagreement** — both defensible           |   ~75  | Networking / coding / language exchange labelled `workshops` by scraper, `others` by audit. Either is fine. |
| **Audit-agent worse**                                   |   ~15  | E.g. row 495 "Claude Code for Software Developers" stored `workshops`, audit suggests `sports` (clearly wrong). Row 466 "On-Demand Public Speaking" stored `workshops`, audit suggests `others` (workshops is better). |
| **Real miss (scraper wrong)**                           |    5–10 | Examples below. |

### 3.2 Specific real misses worth noting

- Line 483 `MBTI Horoscope Matching Night@The Harbour Place singing at night
  section` — stored `music, free`. The "music" tag fires off "singing" in title.
  Suggested `others` is correct: this is a dating / matching event, not music.
- Line 471 `We Honor Your Journey: An Evening of Recognition` — stored
  `sports, free`. Likely matches "Adventures" (group urlname is
  `adventures-unlimited-singapore`). Suggested `others` is correct.
- Line 498 `Monopoly Explosion @ Just Play!` — stored `sports, free`. Board
  game event, not sports. Suggested `arts, food` is debatable but `sports` is
  wrong.
- Line 543 `🏓 Weekend Sunset Pickleball Social` — stored `sports, free`,
  audit-suggested `others` is the real miss on the audit side; sports is
  correct here. Listed under wrong_free not because of category but because of
  the price bug. (Listed for completeness; do not change category.)
- Line 532 `Build Self-Confidence with Bouldering! 🧗 + Dinner 🥘` — stored
  `sports, food, free`, audit-suggested `music, food, sports` (because of "Self"
  → bouldering doesn't trigger music; this is audit overreach). Real miss
  remains the price (free→$5).

### 3.3 Recommendation

Do **not** rewrite category logic for meetup based on this audit. The
heuristic-based `categorizeEvent()` is roughly as accurate as the audit-agent's
LLM suggestions on this dataset, and the dominant "wrong" pattern
(`workshops → others`) is genuinely ambiguous. The handful of real misses (5–10
events) are not worth a special-case branch.

If anything, the existing `runCategoryFix()` post-scrape DeepSeek pass already
covers the worst cases (suspicious "others"-only events) and is the right place
to refine — not the meetup scraper.

## 4. `fetch_failed` / `permanently_unverifiable` (2) — Cloudflare blocking

Rows 235–236 in the audit. Both events were inserted into the DB by the
GraphQL-based scraper (which never hits the meetup HTML page), then the audit
agent tried to fetch the public meetup.com event page and Cloudflare returned
403/503 / no body. **Out of scope for the meetup scraper — the scrape itself
succeeded.**

Note for the audit skill: meetup.com event detail pages can transiently 403 from
non-browser user agents; the audit should classify these as
`permanently_unverifiable` after one retry rather than a "real bug" — which it
already does.

## Recommended fixes (prioritised)

1. **[High] Add description-prose price extraction** to `meetup.ts`
   (`lib/handlers/meetup-price.ts`). Two-layer extractor: labeled prices
   (`Cost: $X`, `Fee: $X`, etc.) first, then bare-`$` with sponsor/prize
   exclusion list. Wire it after the `feeSettings` block so `feeSettings`
   remains authoritative when present. Catches 28 of 29 known mis-flags.
2. **[Medium] Fix non-SGT online event timing** by re-fetching schema.org
   JSON-LD on the event page for `eventType === "online"` events (cap ~50/run).
   Catches all 9 known wrong_time cases. Alternative cheap fix: drop online
   events whose group urlname matches a foreign-locale denylist.
3. **[Skip] Category logic.** No code change motivated by this audit alone.

## Files referenced

- `/Users/huili/Projects/sg-today/apps/scraper/src/sources/meetup.ts` — the
  entire meetup pipeline (no helper handlers).
- `/Users/huili/Projects/sg-today/apps/scraper/src/lib/categorize.ts` — generic
  categoriser, no meetup branch.
- `/Users/huili/Projects/sg-today/apps/scraper/src/lib/upsert.ts` — price-priority
  correction at lines 47–66 (only fires when `price_min > 0`, which is why the
  fail-safe doesn't catch description-priced events today).
- `/Users/huili/Projects/sg-today/docs/audits/event/2026-05-01.md` — source audit
  (meetup rows: 20, 55–67, 235–236, 380, 397–442, 461–498, 530–560, 606,
  683–713).
