# NatGallery Data Regression — Fix Plan

**Date:** 2026-04-28
**Status:** In progress

## Root cause

| Layer | Description |
|---|---|
| Direct | Old path `listing.ngs.json` returned prose (`"Thu–Sun 3.30pm"`); new path JSON-LD returns ISO timestamps. NatGallery CMS fills placeholder values (`T00:00:00`, year 3000, `11:33–11:34`) for events whose real schedule lives only in the visible "When:" prose block. New scraper does not read that prose. |
| Trigger | `docs/legal-compliance-audit.md` forced the cut-over from the disallowed `/content/nationalgallerysg*` path. Commit 5ca44b6 landed the rewrite assuming "schema.org better data, no manual parsing needed" — without comparing old/new fields side by side. |
| Hidden amplifiers | (a) `isMidnightUtc()` uses `getUTCHours()`; SGT 00:00 = UTC 16:00, so the "NO_TIME_SOURCES hide 12am" guard silently fails. (b) `occurrence-classifier.ts` `span > 14d → recurring` fallback expands multi-year exhibitions into per-day occurrences. (c) Commit ed724a1 dropped the ongoing-event clause from week/weekend views, forcing exhibitions to depend on occurrences to appear. |

## Strategy

The real fix is **P2 (parse the "When:" prose)** — it recovers the data the path switch dropped. Other phases support it:

- **P5** — independent hidden bug; cheapest immediate win.
- **P0 (before)** — quantify damage as baseline.
- **P2** — actual fix.
- **P1** — fallback only for events P2 cannot parse; **only nulls end_time, never touches start_time** (otherwise upsert dedup rolls dates forward every run).
- **P0 (after)** — verify acceptance.
- **P6** — write the migration-validation lesson into the audit doc.
- **P3 + P4** — defer 2 weeks; only triggered if occurrence table balloons.

## Order

| # | Phase | Risk | Depends |
|---|---|---|---|
| 1 | P5 isSGTMidnight | very low | none |
| 2 | P0 (before) audit | none | none |
| 3 | P2 parse "When:" prose | medium | P5 |
| 4 | P1 placeholder fallback (end_time only) | low | P2 |
| 5 | P0 (after) audit | none | P2 + P1 |
| 6 | P6 audit doc | none | none |
| 7 | P3 + P4 (post-observation) | medium | wait 2 weeks |

## Phase details

### P5 — Fix `isMidnightUtc` to judge SGT, not UTC

- New `packages/types/src/time.ts` exporting `isSGTMidnight(iso): boolean`, computed in `Asia/Singapore`.
- Replace at: `apps/web/lib/event-utils.ts:9`, `packages/supabase-client/src/events.ts:117`, `apps/scraper/src/lib/occurrences/occurrence-classifier.ts:3`.
- Test: `2025-04-02T00:00:00.000+08:00` → true; `2025-04-02T00:00:00Z` → false.
- Acceptance: web cards no longer render "12:00 am" for NatGallery placeholder events.

### P0 (before) — Data audit

- New `apps/scraper/scripts/audit-natgallery.ts`. Counts: SGT-midnight `start_time`, `end_time` year ≥ 2099, span > 365 days, derived occurrence rows. Samples 5 ticket_urls and probes the "When:" prose.
- Output: `docs/audits/natgallery-2026-04-28-before.md`.
- Acceptance: report produced; placeholder share ≥ 60% confirms root cause.

### P2 — Parse the visible "When:" block (core fix)

- New `apps/scraper/src/lib/handlers/natgallery-when.ts` exporting `extractWhenBlock(html)`.
- In `national-gallery.ts:fetchAndExtract`: when `isSGTMidnight(start)` (post-P5) or P1 placeholder check trips, call `extractWhenBlock` → feed `extractDateTime()`/`parseOccurrenceText()`.
  - Success: `raw_date_text` = original prose; `start_time` = first occurrence ISO; `is_recurring = true`.
  - Failure: keep JSON-LD `start_time`; let P1 handle `end_time`.
- Multilingual sessions (English + Mandarin) merge into one event for now; splitting is follow-up.
- Test: mock NatGallery HTML with `English: Thu–Sun 3.30pm` / `Mandarin: Sat–Sun 2.30pm`. Assert `start_time` SGT hour = 15, `is_recurring = true`.
- Acceptance: DBS Singapore Gallery Highlights and similar cards display "Thu–Sun 3:30 PM".

### P1 — Placeholder fallback (downgraded)

- `looksLikePlaceholderEnd(start, end)` returns true if any: end year ≥ 2099; start is SGT midnight and span > 365 days; end ≤ start + 1 minute.
- When P2 fails AND placeholder detected: set `end_time = null`. **Do not change `start_time`** — that would let upsert dedup roll dates forward each run.
- Test: `T00:00 → 2030-04-02` → `end_time = null`, `start_time` unchanged; `T11:33 → T11:34` → `end_time = null`; `T11:00 → T13:00` → untouched.
- Acceptance: `SELECT count(*) FROM events WHERE source='natgallery' AND end_time > '2099-01-01'` returns 0.

### P0 (after) — Verification audit

- Re-run the same script. Output `docs/audits/natgallery-2026-04-28-after.md`.
- Pass criteria: placeholder-end share ≤ 5%; SGT-midnight `start_time` share at least halved; no "12:00 am" cards on the web.
- If criteria miss, do NOT proceed to P3/P4 — return to P2 coverage.

### P6 — Audit doc migration checklist

- Add a "Migration validation checklist (data-source switches)" section to `docs/legal-compliance-audit.md`:
  1. Sample ≥ 10 events through both paths in parallel.
  2. Diff the (start_time, end_time, raw_date_text) triple; require zero regressions before cut-over.
  3. For structured-data sources, audit for placeholder patterns (midnight timestamps, end-year ≥ 2099, start ≈ end).
  4. Ship a one-shot audit script under `apps/scraper/scripts/`; archive report at `docs/audits/<source>-<date>.md`.
  5. Old path may only be retired after these checks pass.

### P3 + P4 — Deferred

Wait 2 weeks after P2 ships, then inspect `event_occurrences` distribution.

- **P3 (if needed):** in `occurrence-classifier.ts:51-58`, restrict `span > 14d → true` to events whose `raw_date_text` carries recurring keywords.
- **P4 (if needed):** in `packages/supabase-client/src/events.ts:160-172`, extend `includeOngoing` to week/weekend/next-week, but only union long-running exhibitions (span > 14d). Probably easier as a JS-side post-filter than a PostgREST `or()` expression.
- Trigger date: 2026-05-12 review.

## Acceptance baseline

- P0 before: SGT-midnight `start_time` ≥ 60%.
- After P5: web cards no longer show "12:00 am" (no scraper rerun needed).
- After P2: DBS Singapore Gallery Highlights displays "Thu–Sun 3:30 PM".
- After P1: zero NatGallery rows with `end_time > 2099-01-01`.
- P0 after: placeholder-end share ≤ 5%; SGT-midnight share halved.
- P6: audit doc updated.
- 2026-05-12: decide on P3/P4.
