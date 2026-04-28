# Scraper Run Audit Report — 12 Apr 2026

**Session:** 07:19 – 07:47 UTC (28 min)  
**Generated:** 2026-04-12  
**Events analysed:** 1,000 (query limit; actual session touched more)

---

## Executive Summary

| Metric | Value | Status |
|--------|-------|--------|
| Total events touched | 1,000 | ⚠️ Hit 1k query cap |
| Has specific time | 999 / 1,000 | ✅ 99.9% |
| Midnight UTC (no time) | 0 | ✅ |
| Has end_time | 745 / 1,000 | 74.5% |
| Start time in past | 151 | ⚠️ 15.1% |
| Needs review | 1 | |
| Failed sources | sistic, meetup | ❌ (both fixed this session) |

---

## Per-Source Quality

| Source | Events | Has Time | Midnight UTC | End Time | Past Events | Run Status |
|--------|--------|----------|--------------|----------|-------------|------------|
| nlb | 373 | 100% ✅ | 0 | 86% | 61 (16%) | ✅ success |
| sistic | 246 | 100% | 0 | 57% | 31 (13%) | ❌ failed |
| eventbrite | 146 | 100% ✅ | 0 | 95% ✅ | 17 (12%) | ✅ success |
| meetup | 114 | 100% | 0 | 83% | 19 (17%) | ❌ failed |
| nparks | 45 | 98% | 0 | 0% ⚠️ | 3 (7%) | ✅ success |
| onepa | 44 | 100% ✅ | 0 | 100% ✅ | 5 (11%) | ✅ success |
| gbtb | 23 | 100% ✅ | 0 | 0% ⚠️ | 6 (26%) | ✅ success |
| natgallery | 9 | 100% ✅ | 0 | 56% | 9 (100%) | ✅ success |

> Note: Only 8 of 40+ session sources appear in the 1,000-row sample. Remaining sources (activesg, zouk, mandai, sentosa, esplanade, sportshub, visitsg, etc.) were not captured due to query limit.

---

## Failed Sources

### ❌ sistic

- **Error:** `upsertEvents failed: date/time field value out of range: "2026-04-18T27:00:00+08:00"`
- **Root cause:** DeepSeek returned a 24-hour-overflow time (`27:00`) for a late-night event using the entertainment-industry midnight-rollover convention.
- **Fix applied this session:** Added `normalizeOverflowTime()` in `apps/scraper/src/sources/sistic.ts` — hours ≥ 24 are normalised by advancing the date (e.g. `27:00` on Apr 18 → `03:00` on Apr 19).
- **DB state:** 246 events remain from previous successful run; not updated this session.

### ❌ meetup

- **Error:** `upsertEvents failed: ON CONFLICT DO UPDATE command cannot affect row a second time`
- **Root cause:** Meetup's GraphQL API returned duplicate event IDs across paginated results. The batch upsert tried to update the same row twice in one statement.
- **Fix applied this session:** Added deduplication by `source_id` in `apps/scraper/src/lib/upsert.ts` before the Supabase upsert call. Applies to all scrapers.
- **DB state:** 114 events remain from previous successful run; not updated this session.

---

## Past Events Breakdown (151 total)

| Source | Past Count | With Future End | Verdict |
|--------|------------|-----------------|---------|
| nlb | 61 | 9 (15%) | ⚠️ 52 stale events with no future end_time |
| sistic | 31 | 30 (97%) | ✅ Ongoing exhibitions — expected |
| meetup | 19 | 0 (0%) | ❌ All stale — failed run left DB un-updated |
| eventbrite | 17 | 8 (47%) | Mixed |
| natgallery | 9 | 5 (56%) | Mixed — exhibition pattern |
| gbtb | 6 | 0 (0%) | ❌ All stale — no end_time data from source |
| onepa | 5 | 5 (100%) | ✅ Active multi-day events |
| nparks | 3 | 0 (0%) | ⚠️ Stale |

**Key concern:** nlb has 52 events where start_time is past AND either no end_time or end_time is also past. These are candidate for archiving or removal.

---

## End-Time Coverage

| Coverage | Sources |
|----------|---------|
| 100% | onepa |
| 95% | eventbrite |
| 86% | nlb |
| 83% | meetup |
| 57% | sistic, natgallery |
| 0% | **gbtb, nparks** |

`gbtb` and `nparks` provide zero end times — source pages do not publish event end times. Consider whether this is acceptable or whether a default duration (e.g. +2h) should be applied.

---

## Start-Time Hour Distribution (SGT)

Clustering at specific hours may indicate placeholder/default times rather than real schedules.

```
SGT Hour  | Count | Bar
---------|-------|--------------------------------------------
 09:00   |   82  | ████████
 10:00   |  118  | ████████████  ⚠️
 11:00   |   73  | ███████
 12:00   |   48  | █████
 13:00   |   37  | ████
 14:00   |  174  | █████████████████  ⚠️ (peak)
 15:00   |  102  | ██████████  ⚠️
 16:00   |   45  | █████
 17:00   |   28  | ███
 18:00   |   47  | █████
 19:00   |  150  | ███████████████  ⚠️
 20:00   |   44  | █████
```

**6 hours with >50 events** account for ~700 of 1,000 (70%). Natural peaks at 14:00 (matinee) and 19:00 (evening) are expected. 10:00 and 11:00 clustering may include default times — warrants spot-check.

---

## Special Cases

**Midnight SGT event (1)**

| Field | Value |
|-------|-------|
| Title | Race Against Time Tour |
| Source | nparks |
| Start (UTC) | 2026-05-22T16:00:00Z |
| Start (SGT) | 2026-05-23 00:00 |

Could be a genuine midnight event or a date-only default. Recommend manual verification.

**Needs review (1)**

| Field | Value |
|-------|-------|
| Title | The Cycle of Grace 八雅之循 Cultural Extravaganza 华彩 |
| Source | sistic |
| raw_date_text | *(empty)* |

Empty `raw_date_text` flagged for review. Likely affected by the sistic 27:00 failure this run.

---

## Audit Script Query Limitation

The audit script queries `events` filtered by `updated_at` within the session window with **no pagination**, hitting Supabase's default 1,000-row limit. This means:

- Only **8 of ~40 sources** are represented in this report
- Sources like activesg, zouk, mandai, esplanade, sportshub, visitsg, sentosa were not captured
- Future runs of `latest-run-audit.ts` should paginate to get full coverage

---

## Action Items

| Priority | Item | Owner |
|----------|------|-------|
| ✅ Done | Fix sistic `27:00` overflow time | sistic.ts |
| ✅ Done | Fix meetup upsert duplicate key | upsert.ts |
| 🔴 High | Add pagination to `latest-run-audit.ts` | scripts |
| 🟡 Medium | Investigate & archive nlb stale events (52) | nlb scraper |
| 🟡 Medium | Investigate gbtb/nparks missing end_time | gbtb/nparks scrapers |
| 🟢 Low | Verify "Race Against Time Tour" midnight SGT time | manual |

---

*Report generated from `/tmp/latest-run-audit.json` — raw data available for re-analysis.*
