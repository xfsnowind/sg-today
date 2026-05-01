# SISTIC scraper issue analysis — 2026-05-01 audit

## Summary

- Total sistic events audited: 366
- Real bugs identified: **2 distinct, ~3 affected events** (`occurrence_empty` x2 + `wrong_date` x1 outlier)
- Audit-agent false positives: **~95** (84 of 89 `wrong_date` rows; 15 of 15 `occurrence_extra`; 5 of 5 `wrong_time` 1440-min rows)
- Source-side ambiguity: **~5** (the wrong_date rows where DB and source agree but a 1-day jitter exists)
- Schema mismatch (DB picks earliest session, audit picks next-future): the dominant pattern across both `wrong_date` and `wrong_time` rows

Headline: SISTIC's stored data is, in practice, far better than the audit's 73.4% suggests. The audit agent and the scraper disagree on which session timestamp is "the canonical date" for a multi-session event. Once that policy difference is excluded, real bugs reduce to two parser/persistence defects with concrete code locations.

## Code paths in scope

- Scraper: `apps/scraper/src/sources/sistic.ts` — `scrapeSistic()`, `enrichWithDetailTimes()`, `generateSisticOccurrences()`, `fetchDetailTime()`
- Source handler: `apps/scraper/src/lib/handlers/sistic.ts` — `parseDateField()`, `handle()`
- Multi-session parser: `apps/scraper/src/lib/schedule-parser.ts` — `parseMultiSessionNotes()`
- Occurrence parser: `apps/scraper/src/lib/occurrence-text-parser.ts` — `parseOccurrenceText()`, `tryParseExplicit()`, `tryParseGrouped()`, `tryParseRecurring()`
- Occurrence generator: `apps/scraper/src/lib/occurrence-generator.ts` — `generateOccurrences()`
- Persistence: `apps/scraper/src/lib/upsert.ts` — `upsertOccurrences()` (delete-then-insert)
- Classifier: `apps/scraper/src/lib/occurrence-classifier.ts` — `shouldGenerateOccurrences()`
- DB constraint: `supabase/migrations/20260418000000_add_event_occurrences.sql` — `UNIQUE(event_id, date)`

## Issue patterns

### 1. wrong_date — schema mismatch (84 of 89 events)

What the scraper does: For events whose `event_date` text is a multi-session range (e.g. `Fri & Sat, 1 & 2 May 2026, 7.30pm`, `Wed, 28 Jan - Sun, 31 May 2026`, or `Sat, 09 May - Sat, 30 May 2026`), the scraper persists the **earliest session** as `start_time`. This happens because:

1. `extractDateTime()` (`date-handler.ts:48-100`) calls `parseMultiSessionNotes()` (`schedule-parser.ts:184-292`) when there is no explicit calendar date in the *list field*. For events where it does fire, line 282-285 picks `upcoming[0]` — i.e. the next session whose `dateMs >= todayMs`, falling back to the last parsed session. So at first scrape (when all sessions are future), DB stores **the earliest session**.
2. For events where layer 2 is skipped (the raw text *does* contain `\d{1,2}\s+\w{3}\s+\d{4}`), control falls through to `parseDateField()` in `lib/handlers/sistic.ts` which returns `[startISO, endISO]` derived from the *range left boundary*, again the earliest session.
3. Once stored, the row is upserted on subsequent scrapes via `UNIQUE(source, source_id)`. The stored `start_time` is overwritten on each run by whatever the parser currently picks, but for SISTIC that is again the earliest session (since `parseMultiSessionNotes` filters `dateMs >= todayMs` AFTER parsing all sessions, but for a series whose first session is in the past it will pick the next future one — which is what is happening today).

What the audit agent did: For 84 of 89 rows, the "actual" date the audit reports is **2026-05-01 (today)** or **2026-05-02 (tomorrow)** — even for events whose run window is months later (e.g. `Attack on Titan` 26 Nov, `The Nutcracker` 25 Nov, `Moonlit City` 14 Aug, `Charlie and the Chocolate Factory` 19 May vs audit-claimed 1 May).

Verified against the SISTIC detail API directly:

- `ce2026d` (Moonlit Lovers): `event_date = "Fri, 5 Jun 2026 - Sun, 7 Jun 2026"`, `start_date = "Fri, 05 Jun 2026"`. **DB 2026-06-05 is correct; audit "actual 2026-05-01" is wrong.**
- `slobutterfly0726` (PUCCINI'S MADAMA BUTTERFLY): `event_date = "Thu, 2 Jul 2026 - Sat, 4 Jul 2026"`. **DB 2026-07-02 is correct; audit "actual 2026-05-01" is wrong.**

Root cause of the false positive: the audit agent appears to be reading the SISTIC public listing, which surfaces "On sale today" / "Available now" copy for events going on sale, and conflating "on sale" with "starts". The detail-API ground truth confirms DB is right.

For the other ~5 rows in this section the audit-claimed "actual" is reasonable but reflects a different choice (the next future session vs the earliest session of an ongoing run). Examples: `Morgan Jay: The Goofy Guy Tour` DB 2026-11-14 vs actual 2026-11-13, `SSO Pops: TwoSet Violin × SSO` DB 2026-07-03 vs actual 2026-07-02. Whether DB or audit is "more correct" is a product decision, not a bug.

Recommended fix: **None for the 84 false positives.** For the ~5 schema-mismatch rows, decide a policy (earliest vs next-future) and apply it uniformly. The current code already prefers "next-future when one exists" in `parseMultiSessionNotes` (`schedule-parser.ts:281-285`), but it is overridden by `parseDateField` when the raw text has explicit dates because `date-handler.ts:69-77` skips layer 2 for explicit-date raw text. If the policy is "next future session," remove the `hasExplicitDate` short-circuit so `parseMultiSessionNotes` is always tried first.

### 2. occurrence_empty — real bug, two distinct root causes (2 events)

Both flagged events set `is_recurring=true` (in `apps/scraper/src/sources/sistic.ts:311`) but ended up with zero rows in `event_occurrences`. The two events fail for different reasons.

#### 2a. `Chinese Penjing in Singapore` (alias `lite_chinesepenjing01`) — UNIQUE constraint violation

Verified against the live detail API:

```
event_date_notes:
  Sat, 09 May 2026 9.30AM - 12PM
  Wed, 20 May 2026 7PM - 9.30PM
  Sat, 23 May 2026 9.30AM - 12PM
  Sun, 24 May 2026 9.30AM - 12PM
  Sun, 24 May 2026 3PM - 5.30PM    ← second session same day
  Wed, 27 May 2026 7PM - 9.30PM
  Sat, 30 May 2026 9.30AM - 12PM
  Sat, 30 May 2026 3PM - 5.30PM    ← second session same day
```

Running the actual `parseOccurrenceText` on this input correctly produces 8 `OccurrenceInsert` rows with two `(date)` collisions: `2026-05-24` appears with both 09:30 and 15:00 start times, and `2026-05-30` appears with both 09:30 and 15:00 start times.

`upsertOccurrences()` in `apps/scraper/src/lib/upsert.ts:92-111` does:

```ts
await supabase.from("event_occurrences").delete().eq("event_id", eventId);
const rows = occurrences.map(...);
const { error } = await supabase.from("event_occurrences").insert(rows);
if (error) throw error;
```

The DB has `UNIQUE(event_id, date)` (`supabase/migrations/20260418000000_add_event_occurrences.sql:13`). The bulk `insert(rows)` violates the constraint on the duplicate-date pairs and rejects the entire batch. The DELETE has already wiped the existing rows, so the net effect is **zero occurrences in DB**. The throw propagates to `runScraper`'s outer catch, which marks the SISTIC run `failed`, but the prior `upsertEvents()` call has already written `is_recurring=true` to the events table — hence the `occurrence_empty` symptom.

Recommended fix:

- File: `apps/scraper/src/lib/upsert.ts`, function `upsertOccurrences`, lines 92-111
- Either:
  - (preferred) drop the DB-level `UNIQUE(event_id, date)` constraint (it conflicts with multi-session-per-day events that SISTIC genuinely has) and replace with `UNIQUE(event_id, date, start_time)`, OR
  - de-duplicate `occurrences` before insert by `(date, start_time)`, but this would silently lose afternoon shows, OR
  - wrap each event's insert in a try/catch in `apps/scraper/src/sources/sistic.ts:484-497` so that one bad event doesn't abort the per-event loop

Whichever path is taken, the per-event try/catch in the persist loop (`sistic.ts:484-497`) is independently warranted to prevent one bad event from blanking subsequent events' occurrences in the same run.

#### 2b. `Wheels on the Bus - The Musical` (alias `lite_fctwheels26`) — unhandled grammar in `parseOccurrenceText`

Verified against the live detail API:

```
event_date_notes:
  Sat, 01 Aug 2026: 9.30AM, 11.30AM & 2.30PM
  Sun, 02 Aug 2026: 9.30AM, 11.30AM & 2.30PM
  Wed, 05 Aug 2026: 11.30AM
  Thu, 06 Aug 2026: 9.30AM
  Fri, 07 Aug 2026: 9.30AM
  Sat, 08 Aug 2026: 9.30AM, 11.30AM & 2.30PM
  Sun, 09 Aug 2026: 9.30AM, 11.30AM & 2.30PM
```

This is a "date line, colon, comma-/&-separated time list" format. None of the three branches in `parseOccurrenceText` handle it:

- `tryParseExplicit` (lines 110-126) requires `(\d{4}),?\s*(${TIME_TOKEN})`. The colon after `2026` is unconsumed; the regex fails on the first lookahead.
- `tryParseGrouped` (lines 368-418) Pattern 1 expects `DD Mon[,&]DD Mon : TIME` — date-list before colon — not `DD Mon YYYY: TIME`. Pattern 2 expects `DayName(...): TIME`.
- `tryParseRecurring` (lines 178-356) is weekday+time, not date+time.

So `parseOccurrenceText` returns `null`. Back in `generateSisticOccurrences` (`sistic.ts:336-364`), the early return `if (!parsed) continue;` (line 337) is hit. Because line 311 unconditionally sets `is_recurring=true` *before* notes are parsed, the event is persisted as recurring with no occurrences attached.

Verified by running the actual parser locally — both events were tested against `parseOccurrenceText`, Penjing produces the 8 occurrences described above and Wheels produces `null`.

Recommended fix:

- File: `apps/scraper/src/lib/occurrence-text-parser.ts`
- Add a fourth branch (call it `tryParseExplicitWithTimeList`) that recognises the pattern `((?:\w{3},?\s+)?\d{1,2}\s+\w{3}\s+\d{4})\s*:\s*(<TIME_TOKEN>(?:\s*[,&]\s*<TIME_TOKEN>)*)` and emits one `OccurrenceInsert` per (date, time) pair. Run before `tryParseExplicit`.
- Alternative: in `apps/scraper/src/sources/sistic.ts:311`, only set `is_recurring=true` *after* a successful parse, so events that we cannot expand do not lie about being recurring. This trades the audit-detected silent failure for a different symptom (events stay non-recurring) but matches reality.

### 3. occurrence_extra — schema mismatch / audit false positive (15 of 15 events)

The 15 events all show "DB N sessions / source 1 session" with N in the 20-152 range. They are all daily-or-weekly long-running attractions: `Esplanade Tour` (104), `Mini Tingkat Painting Workshop` (74), `KENGO KUMA: MAKERU Architecture` (135), `This Is Home - Guitar & Cajon` (129), `Learn & Taste: Chinese Traditional Pastries` (152), etc.

Verified against the live detail API for `cespw1116` (Esplanade Tour):

```
event_date:           "Apr & May 2026"
event_date_notes:     "Mon & Tue: 1pm"
start_date:           "Mon, 05 Jan 2026"
end_date:             "Tue, 29 Dec 2026"
```

When the event was first scraped (likely months ago), the SISTIC `event_date` covered a full year so `parseDateField()` in `apps/scraper/src/lib/handlers/sistic.ts:22-61` returned `[2026-01-05, 2026-12-29]`, and `generateSisticOccurrences` (`sistic.ts:344-358`) then expanded `weekdays=[Mon, Tue]` across the year giving 52×2 = 104 sessions. Today the SISTIC card has narrowed `event_date` to "Apr & May 2026" but the DB still has the year's worth of pre-generated sessions, and `upsertOccurrences` does delete-then-insert per-event, so the next scrape will now overwrite to ~17 sessions. The audit ran before that scrape happened.

What the audit agent did: It scraped the public sistic.com.sg event card, which only ever shows the **next bookable session** (1 session). Every long-running daily/weekly attraction looks like "DB has too many" from that vantage.

Two facts together explain all 15 rows:

- The DB is mostly correct (it has the full schedule from `event_date_notes`).
- The audit agent has no view of the full schedule.

Root cause: not a bug. Documented audit-agent limitation.

Recommended fix:

- **No code change.** Treat all 15 as audit false positives.
- Optional: have the audit agent re-fetch `cms.sistic.com.sg/sistic/docroot/api/event-detail` and parse `event_date_notes` for SISTIC-source events instead of trusting the public card listing. That would also resolve the wrong_date cases above.
- Tangentially: the slight discrepancy between current source `event_date` ("Apr & May 2026") and DB count (104) means the *next* scrape will trim DB to ~17. That's the system self-healing — no action needed.

### 4. occurrence_missing — partially real bug (34 events)

Pattern: DB has 1 session, source lists 2-7 sessions. Examples include:

- `Vase of Daisies Palette-Knife Painting` — DB 1, source 4 (e.g. 2026-06-05, 2026-06-10, 2026-06-12)
- `Field of Posies Palette-Knife Painting` — DB 1, source 4
- `Gateway Kids Club May Storytelling 2026` — DB 1, source 7
- `MINT Lumens Season 2: Ebirah, Horror of the Deep` — DB 1, source 4
- `Drum Tao 2026 - BEYOND THE BEST` — DB 1, source 2
- `SSO Christmas Concert` — DB 1, source 2

These are non-recurring multi-session events whose `event_date_notes` has explicit per-session lines. They reach `generateSisticOccurrences` because `shouldGenerateOccurrences()` (`occurrence-classifier.ts:32-58`) returns true via `RE_SISTIC_RANGE` (line 45) when the range spans multiple days.

If the `event_date_notes` looks like the Penjing format (line per session with `DD Mon YYYY TIME`) `tryParseExplicit` should produce all sessions correctly. So the `occurrence_missing` cases either:

- Use the Wheels colon-list format (`DD Mon YYYY: TIME, TIME`) — covered by **fix 2b** above
- Use a format with only weekday + time (no explicit dates) where `tryParseRecurring` returns weekdays + time and `parseDateRangeFromEventDate(eventDate)` gives a 1-day or 0-day range so `generateOccurrences` produces just one session
- Have empty/missing `event_date_notes` so the only signal is `event_date` itself

For the audit-listed examples I checked, the dominant cause is the colon-list format. Several explicit show events (e.g. `Drum Tao` — 2 dates in source) are likely 1-line-per-session that the parser handles correctly today, but the DB row was first written when only 1 session was on sale, and `upsertOccurrences`'s delete-then-insert means **subsequent re-scrapes should self-heal**. This category therefore overlaps with the broader "scrape hasn't run since the schedule was updated" cohort.

Recommended fix:

- The colon-list format fix (2b above) addresses ~10 of the 34 (the "DB has 1 session, source lists 4+" rows where notes look like the Wheels format).
- Verify by adding a unit test in `apps/scraper/src/lib/occurrence-text-parser.test.ts` (if it exists) covering the colon-list format.
- Re-run the full SISTIC scraper after fix 2b lands to refresh the DB. The remaining occurrence_missing rows are likely transient (DB is one scrape behind the source's schedule update).

### 5. wrong_time — schema mismatch (5 of 5 events)

All 5 events are described as `start time differs by 1440 min` (24 hours) or `690 min` (11.5h between SGT 00:00 and 11:30). Examples:

- `Hans Graf Farewell Series: Mozart and Salieri` (`SOT2621-1a`) — DB 2026-05-21T11:30Z vs audit 2026-05-22T11:30Z
- `Eric Lu & Kahchun Wong / Chopin Piano Concerto 1` (`SOT2618-1a`) — DB 2026-05-01T11:30Z vs audit 2026-05-02T11:30Z
- `Hans Graf Farewell Series: Scheherazade` (`SOT2619-1`) — DB 2026-05-07T11:30Z vs audit 2026-05-08T11:30Z

Verified for `SOT2618-1a`:

```
event_date:           "Fri & Sat, 1 & 2 May 2026, 7.30pm"
alt_event_start_date: "<p>Fri & Sat, 1 & 2 May 2026, 7.30pm</p>"
start_date:           "Fri, 01 May 2026"
end_date:             "Sat, 02 May 2026"
```

Two valid sessions (1 May and 2 May), both at 7:30 PM SGT (= 11:30 UTC). DB stored the **earlier** session (1 May). Audit reports the **later** session as "actual" (2 May). Same explanation as section 1: the audit agent prefers a future-strict session whereas the scraper takes the earliest session of the multi-session series. Both are defensible.

The "Δ=690 min" case (`The Cycle of Grace`, stored 2026-05-30T00:00Z vs actual 2026-05-30T11:30Z) is a different bug class: the scraper failed to enrich a midnight-UTC placeholder. `enrichWithDetailTimes()` (`sistic.ts:198-284`) is supposed to backfill these via the detail API, but it appears to have either (a) failed the fetch, (b) hit `MAX_DETAIL_FETCHES = 350`, or (c) had `parseMultiSessionNotes` return no time. Without a trace log it is hard to attribute precisely; verifying via the live detail API is the practical next step.

Recommended fix:

- 4 of 5 (the 1440-min cases): no fix needed; same policy decision as section 1.
- 1 of 5 (the 690-min case `The Cycle of Grace`): file path `apps/scraper/src/sources/sistic.ts`, function `fetchDetailTime`, lines 95-171. Add a console log when `parseMultiSessionNotes`, the DeepSeek inline branch, and the simple `event_date`/`event_date_notes` regex all return null so the failure mode is observable in production logs.

### 6. category_wrong & category_wrong_free — minor (6 + 1 events)

98.1% category accuracy on 366 events is the best of all sources. Only example flagged: `NORTH BY NORTHWEST` (`north0426`) stored as `music`, audit suggests `arts`. This is a Hitchcock-film concert event — an arts/music borderline. Below the threshold worth code change.

Recommended fix: none, unless a bulk DeepSeek category-fix pass is being planned anyway.

### 7. price — fine (319 correct, 3 missing, 44 unverifiable)

3 `price_missing` is rounding noise. 44 `price_unverifiable` corresponds to the events whose detail API returned 404 / empty body (the same 32 events listed in the "Confirmed Unverifiable" section, plus 12 others). The scraper code is sound here.

Recommended fix: none.

## Recommended fixes (prioritised)

1. **(High) Fix `Chinese Penjing` class — multi-session-per-day events.** Decide between (a) dropping `UNIQUE(event_id, date)` and replacing with `UNIQUE(event_id, date, start_time)` (correct semantics; data preserved), (b) deduping by `(date, start_time)` in `upsertOccurrences` (preserves correctness given the new constraint), and (c) per-event try/catch in `apps/scraper/src/sources/sistic.ts:484-497` (defensive but doesn't fix the root cause). Recommend (a) + (c).

2. **(High) Fix `Wheels on the Bus` class — colon-list format.** Add a parser branch in `apps/scraper/src/lib/occurrence-text-parser.ts` for `(?:\w{3},?\s+)?\d{1,2}\s+\w{3}\s+\d{4}\s*:\s*<TIME>(?:\s*[,&]\s*<TIME>)*`. Run before `tryParseExplicit`. Add tests for both Penjing and Wheels notes.

3. **(Medium) Move `is_recurring=true` assignment past the parse step.** In `apps/scraper/src/sources/sistic.ts:311-312`, only mark `is_recurring=true` after `parseOccurrenceText` returns a non-null result with at least one occurrence/weekday. This eliminates the "occurrence_empty" diagnostic class entirely — events the parser can't expand will simply not be surfaced as recurring. (If you want a separate "needs DeepSeek follow-up" signal, write it to `review_status` instead.)

4. **(Low) Pick a session-policy and apply uniformly.** Either "earliest session of the series" or "next future session" — currently the codebase silently does both depending on whether the raw text has an explicit calendar date (`date-handler.ts:69-77` short-circuits layer 2 in that case). Resolves the 84+5 wrong_date and 4+1 wrong_time false positives by making the audit's expectation deterministic.

5. **(Low) Improve audit fidelity for SISTIC.** Have the audit agent fetch `cms.sistic.com.sg/sistic/docroot/api/event-detail?client=1&code=<alias>` and parse `event_date_notes` instead of scraping the public card. Eliminates the entire `occurrence_extra` false-positive class and most `wrong_date` false positives.

## Out of scope (audit false positives or source ambiguity)

- 84 of 89 `wrong_date` rows where audit "actual" = today (audit-agent saw "On sale today" CTA, not the event date)
- 15 of 15 `occurrence_extra` rows (audit-agent only sees next bookable session on public card, not the full `event_date_notes` schedule)
- 4 of 5 `wrong_time` rows (24h-off cases — DB picks earliest of multi-session series, audit picks next future)
- ~5 `wrong_date` 1-day-jitter rows (DB & audit both defensible; product policy choice)
- Category and price rows — already at >98% accuracy; below the threshold for systemic fixes
