# Handler Chain Refactor — Implementation Plan

**Goal:** Separate date/time parsing logic from scraper source files into a layered handler chain: DB Rules → Shared Parsers → Source Handlers → DeepSeek.

**Principles:**
- P1: DB rules are primary (checked first, managed via admin)
- P2: Shared parsers are fallback (common patterns across all sources)
- P3: Source-specific handlers for edge cases only
- P4: Scrapers are thin (fetch only, no parsing logic)

**Spec:** docs/specs/2026-04-06-self-healing-datetime-system.md

---

## Task 1: Create date-handler.ts Orchestrator

Create `apps/scraper/src/lib/date-handler.ts` — the single entry point for all date/time extraction.

```typescript
extractDateTime(rawText: string, source: string, context?: object): ScheduleResult | null
```

Chain: loadRules(source) → tryRules() → parseMultiSessionNotes() → sourceHandler() → null

---

## Task 2: Create Source Handlers

Extract source-specific parsing from each scraper into `apps/scraper/src/lib/handlers/`:

- `sistic-handler.ts` — parseSisticDate, parseDateField, fetchDetailTime, enrichWithDetailTimes
- `sportshub-handler.ts` — parseDateString, DOORS OPEN extraction, exhibition hours
- `gbtb-handler.ts` — parseDateRange, gbb-hours span, free detection
- `nparks-handler.ts` — event-card-particular parsing, time range extraction
- `onepa-handler.ts` — parseOnePADate, parseOnePAEndDate, combineDateAndTime

Each handler exports: `handleSourceDate(rawText: string, context?: object): ScheduleResult | null`

---

## Task 3: Make Scrapers Thin

For each of the 12 scrapers:
1. Remove all date/time parsing logic
2. Import `extractDateTime` from date-handler
3. Pass raw text + source to the handler
4. Keep only: API fetching, HTML fetching, field mapping, upsert

Migration order (by complexity):
1. onepa (simplest — just date + sessionTime)
2. nparks (time range in HTML)
3. gbtb (info field parsing)
4. sports-hub (card date + detail enrichment)
5. sistic (most complex — detail API + 4 formats)
6. Others (eventbrite, meetup, nlb — mostly API-driven, minimal change)

---

## Task 4: Write DB Rule extract_logic

Replace the 7 stub rules (`return null;`) in date_format_rules with real extraction logic.
Test each via admin page "Test Rule" button.

---

## Task 5: Integration Test

Run full scraper cycle. Verify:
- DB rules execute first
- Shared parsers catch what DB rules miss
- Source handlers catch edge cases
- DeepSeek handles unknowns
- All 136+ tests pass
- No regressions in event count or time accuracy
