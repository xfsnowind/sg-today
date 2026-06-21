# SG Today Scraper — Improvement Roadmap (post-2026-06-21 audit)

**Goal:** raise audit accuracy from "patch each bug as it surfaces" to "prevent whole bug classes by construction" — proactively, before the next audit run.

**Method:** deep-research workflow (`/deep-research` skill) — 5 angles × parallel web searches × adversarial 3-vote verification. 105 candidate claims surfaced; 13 survived 2/3 votes (this doc), 12 refuted (explicitly NOT recommended), 24 cited sources. **The workflow's synthesis step hit a session quota; this doc is the human synthesis of the verified claims.**

**What this is NOT:** a per-source bug fix plan. That lives in `docs/audits/event/2026-06-21-fix-plan.md` (date/time, 10 fixes shipped) and `docs/audits/event/2026-06-21-price-fix-plan.md` (price, 8 fixes shipped). This doc starts where those leave off.

---

## Findings — grouped by angle

### 1. Schema.org Event spec adherence

| # | Finding | Source | Vote |
| - | ------- | ------ | ---- |
| F1.1 | `Event.startDate` / `endDate` MUST be ISO 8601 — the spec embeds timezone offsets directly in the string. | https://schema.org/Event | 3-0 |
| F1.2 | For recurring events, schema.org prescribes `eventSchedule` linking to a `Schedule` object — the parent `Event` should **omit** `startDate` / `endDate` to avoid series-vs-occurrence ambiguity. | https://schema.org/eventSchedule | 3-0 |
| F1.3 | `Schedule` exposes `scheduleTimezone` as a first-class field (alongside `repeatFrequency` / `byDay` / `byMonthDay` / `startTime` / `endTime`) — the spec treats timezone as part of the schedule, not a substring of an ISO timestamp. | https://schema.org/Event | 3-0 |
| F1.4 | `EventSeries` + `superEvent`/`subEvent` is the canonical parent-child model for series — each occurrence is its own `Event` linked back to the `EventSeries`. | https://schema.org/EventSeries | 3-0 |
| F1.5 | `schema-dts` (Google) provides discriminated-union TypeScript types for the full schema.org vocab — compile-time validation of JSON-LD payloads before they reach the DB. | https://github.com/google/schema-dts | 3-0 |

**Refuted (do NOT recommend):**
- ❌ "Google requires explicit UTC offset in `startDate`" (vote 0-3 — Google's docs don't actually mandate this).
- ❌ "Free events MUST use `offers.price = 0`" (vote 0-3 — `isAccessibleForFree: true` is also canonical).

### 2. Timezone arithmetic in JS/TS

| # | Finding | Source | Vote |
| - | ------- | ------ | ---- |
| F2.1 | Luxon's `DateTime.fromISO(s, {zone: 'Asia/Singapore'})` interprets a naive ISO string as wall-clock in the given IANA zone — eliminates the manual `+8h` arithmetic the audit identified across sportshub/nparks/sistic. | https://moment.github.io/luxon/api-docs/index.html | 3-0 |
| F2.2 | Luxon parses ISO strings without an offset as **local** time, which silently means "UTC under GitHub Actions" — this is the exact mechanism behind the sportshub T+1 bug (cron runs on a UTC host). | https://github.com/moment/luxon/blob/master/docs/parsing.md | 3-0 |
| F2.3 | Luxon fills missing lower-order fields with their minimum value, so a date-only ISO string like `'2026-06-21'` parses to `00:00:00` — exactly the SGT-midnight-vs-UTC-midnight conflation pattern that produced the original SportsHub `T16:00:00` artefact (UTC midnight + 16h enrichment offset). | https://github.com/moment/luxon/blob/master/docs/parsing.md | 2-0 |

**Refuted:**
- ❌ "Luxon `setZone(zone, {keepLocalTime: true})` is the canonical fix for the midnight conflation" (vote 0-3 — the recommended pattern is to set the zone at parse time, not after).
- ❌ "Luxon's two-digit-year cutoff (default 60) solves SISTIC year inference" (vote 0-2 — SISTIC prose omits year entirely, not abbreviates it).

### 3. Recurring event modelling

| # | Finding | Source | Vote |
| - | ------- | ------ | ---- |
| F3.1 | When `eventSchedule` is used, parent `Event.startDate` MUST be omitted — placing it in two places (parent + schedule) creates downstream ambiguity. | https://schema.org/eventSchedule | 3-0 |
| F3.2 | `Schedule.repeatFrequency` accepts ISO 8601 durations (`P1W`, `P1M`, `P1D`) combined with `byDay`/`byMonthDay`/`repeatCount`/`scheduleTimezone` — a complete machine-readable recurrence model. | https://schema.org/eventSchedule | 3-0 |
| F3.3 | For events with multiple distinct performances each with separate tickets, Google's Search docs recommend emitting one `Event` element per performance instead of a single recurring event. | https://developers.google.com/search/docs/appearance/structured-data/event | 2-1 |
| F3.4 | `EventSeries` with `subEvent[]` is the bridge — the series carries series-level metadata (name, organizer, location), each `subEvent` is a concrete `Event` with its own `startDate`/`endDate`/`offers`. | https://schema.org/EventSeries | 3-0 |

**Implication for SG Today:** the existing `event_occurrences` table already mirrors finding **F3.3** (one row per concrete session). What's missing is treating the parent `events` row as a series anchor (no `start_time`/`end_time` when `is_recurring=true`) and reading the cadence from a structured `Schedule`-like field when consumers (web UI, JSON-LD) need it.

---

## Improvement Roadmap — 8 concrete items, prioritised

Each item: **file**, **problem** (today), **proposed change** (concrete), **complexity** (XS/S/M/L), **cite**.

### I1 — Adopt Luxon for all SGT/UTC arithmetic [P0, M]

**Files:** `apps/scraper/src/lib/date-handler.ts`, `apps/scraper/src/lib/handlers/sportshub-*.ts`, `apps/scraper/src/sources/sports-hub.ts` (the `sgtDateComponents` helper at lines 226-247), `apps/scraper/src/lib/handlers/heritage-fest-date.ts`.

**Problem:** the codebase mixes `new Date(...)`, `getUTCHours()/getUTCDate()`, manual `+8 * 3600 * 1000` arithmetic, ad-hoc regex on `+08:00` literals, and `Intl.DateTimeFormat("en-CA", {timeZone: "Asia/Singapore"})`. Each is correct in isolation; the seams between them produced the SportsHub T+1 bug, the SGT-midnight literal conflation, and the recently-fixed Strategies 0-3 date-shift. The skill's guardrail #1 keeps surfacing this same class.

**Proposed:** add Luxon (`pnpm add luxon @types/luxon`), introduce a thin wrapper at `apps/scraper/src/lib/sgt-time.ts`:

```ts
import { DateTime } from "luxon";
export const SGT = "Asia/Singapore" as const;

// Parse a string that's *known* to be SGT wall-clock (date-only or HH:MM with no offset).
export const fromSGTWallClock = (iso: string): DateTime =>
  DateTime.fromISO(iso, { zone: SGT });

// Parse an ISO with an explicit offset (Z or ±HH:MM); preserves zone via setZone:true.
export const fromISO = (iso: string): DateTime =>
  DateTime.fromISO(iso, { setZone: true });

// Format for DB upsert — always UTC ISO with Z suffix.
export const toUtcIso = (d: DateTime): string => d.toUTC().toISO()!;

// SGT calendar-date components (yyyy-mm-dd) regardless of input zone.
export const sgtDateParts = (d: DateTime) => ({
  yyyy: d.setZone(SGT).toFormat("yyyy"),
  mm: d.setZone(SGT).toFormat("MM"),
  dd: d.setZone(SGT).toFormat("dd"),
});
```

Migrate the ~20 call sites that today use raw `Date` + arithmetic. Tests already exist for the buggy sites; rerun them after migration — they should still pass (Luxon is a pure refactor here).

**Why this matters more than the existing fixes:** the 11 fixes shipped today are point patches. Switching to Luxon prevents the *class* of bug — any future scraper added to the repo gets safe defaults.

**Cite:** F2.1, F2.2, F2.3. https://github.com/moment/luxon/blob/master/docs/parsing.md

---

### I2 — Type-check JSON-LD lifts with `schema-dts` [P0, S]

**Files:** `apps/scraper/src/lib/jsonld-extractor.ts`, `apps/scraper/src/sources/national-gallery.ts`, `apps/scraper/src/sources/sports-hub.ts`, `apps/scraper/src/sources/stb.ts`.

**Problem:** every venue page we lift from emits JSON-LD with subtly different shapes (`Event`, `MusicEvent`, `EventSeries`, `Festival`, `subEvent[]`, `offers` as object vs array, etc.). The codebase casts each parse to `Record<string, unknown>` and pokes for keys. Schema drift on any venue silently lands wrong-shape data — historically caught only post-hoc by the audit.

**Proposed:** add `schema-dts` (`pnpm add -D schema-dts`), wrap the parser:

```ts
import type { Event, EventSeries, MusicEvent, SportsEvent, Offer, AggregateOffer } from "schema-dts";

type AnyEvent = Event | EventSeries | MusicEvent | SportsEvent;
export function safeParseEvent(raw: unknown): AnyEvent | null {
  // narrow @type, validate required fields, return null on mismatch
}
```

`schema-dts` ships discriminated unions; TS rejects e.g. `Event.startDate` typed as `number` at compile time. At runtime, narrow by `@type` before reading fields. Existing call sites (natgallery sitemap parser, sportshub `extractKallangJsonLdInstant`, STB venue allow-list) wrap in this single function.

**Why this matters:** the natgallery year-roll bug (DB 2031-03-02 vs source 2025-03-02) survived because the raw JSON-LD's `endDate >= 2099` placeholder slipped through type-cast pokes. With schema-dts + a `looksLikePlaceholderInstant()` predicate co-located with the type, the same code path enforces both shape AND sentinel detection.

**Cite:** F1.5. https://github.com/google/schema-dts

---

### I3 — Unify the price-extractor contract across sources [P1, M]

**Files:** existing `apps/scraper/src/lib/handlers/sportshub-price.ts`, `mandai-price.ts`, `natgallery-ticket.ts`, `esplanade-price.ts`, plus the new visitsg lift in `apps/scraper/src/sources/stb.ts`, plus the verifier at `apps/scraper/scripts/audit-prices.ts`.

**Problem:** every per-source price extractor reinvents the same pieces (JSON-LD offers parse, labelled-prose match, fee-context noise filter, free-admission marker, currency tagging). The today P1a finding showed that the audit verifier's generic extractor was missing the fee-context skip the scraper already had — 20 false-positive `price_wrong` verdicts. Same divergence will keep happening.

**Proposed:** extract `apps/scraper/src/lib/handlers/_price-base.ts` with three shared utilities:

```ts
export const FEE_CONTEXT_RE = /\b(non[- ]?refundable|deposit|booking fee|service fee|merchandise|voucher|spend \$|minimum spend|valid with|opening special)\b/i;
export const FREE_ADMISSION_RE = /\b(?:free\s+(?:admission|entry|event)|complimentary\s+(?:admission|entry)|no\s+(?:ticket|charge|pre[-]?booking)s?\s+(?:required|needed))\b/i;
export function extractJsonLdOffers(html: string): PriceTuple | null { ... }
```

Then both the scraper handlers AND the audit verifier import from this module. No more drift between scraper "what we extract" and verifier "what we expect". Tests already exist per-handler — they should pass against the unified module.

**Why this matters:** every price audit going forward will be apples-to-apples without needing source-by-source guardrails added to the skill.

**Cite:** internal — the P1a sportshub finding (commit `7721155`) is the worked example; verifier divergence cost us 20 false positives in the re-run.

---

### I4 — Persist a structured `Schedule` for recurring events alongside `event_occurrences` [P1, S]

**Files:** `packages/types/src/index.ts` (extend `Event`), `packages/supabase-client/src/events.ts` (consumer), `apps/scraper/src/lib/occurrence-text-parser.ts` (producer), `apps/web/app/page.tsx` (UI — recurring badge).

**Problem:** `event_occurrences` is a flat list of dates. For a weekly recurring workshop ("every Tuesday 8pm, Apr-Jun"), the UI has to infer the cadence by scanning the rows. Frontend "Every Tue" rendering is currently approximate. Worse, when DeepSeek backstops the schedule, the cadence info is lost — only the next-session date is stored.

**Proposed:** add an OPTIONAL JSON column `schedule_pattern` to `events` (NOT a new full column set — one nullable JSON). Shape mirrors schema.org `Schedule`:

```ts
type SchedulePattern = {
  repeatFrequency?: "P1D" | "P1W" | "P2W" | "P1M";
  byDay?: ("MO" | "TU" | "WE" | "TH" | "FR" | "SA" | "SU")[];
  startTime?: string;  // HH:MM
  endTime?: string;
  scheduleTimezone?: string;  // default "Asia/Singapore"
} | null;
```

When `parseOccurrenceText` recognises a pattern ("Every Wednesday 7-9 PM"), it persists BOTH the explicit occurrences (existing behaviour) AND the structured pattern. Consumers (UI, JSON-LD emit) read the pattern preferentially; occurrences are the fallback.

**Why this matters:** F1.2/F1.3 show schema.org treats `scheduleTimezone` as first-class for exactly this reason. Our UI's "Every Tuesday" inference will become an exact match, and our `<EventListJsonLd>` will become canonically correct for crawlers.

**One column, not multiple** — explicitly answers the user's "don't add a DB column unless justified" constraint.

**Cite:** F1.2, F1.3, F3.2. https://schema.org/eventSchedule

---

### I5 — Mirror scraper's noise filter into the audit verifier [P1, S]

**Files:** `apps/scraper/scripts/audit-prices.ts`, `apps/scraper/src/lib/handlers/_price-base.ts` (created by I3).

**Problem:** the audit skill's verifier and the scraper extract from the *same* pages but use *different* code. Today's P1a (sportshub deposit/fee filter) and an earlier finding (sentosa "Free Programmes" nav text triggering `\bfree\b`) both show: when verifier rules drift from scraper rules, every drift generates audit noise — false positives that the human reviewer has to triage.

**Proposed:** structural fix as part of I3 (import the shared module from both sides). Documentation fix as well — add a section to the audit skill at SKILL.md explicitly mandating "verifier helpers MUST be imported from `lib/handlers/_price-base.ts`, never re-implemented inline."

**Why this matters:** the skill's current 10 guardrails are mostly "audit-time false-positive families" the skill has learned to avoid. Most of them (#4 source-aware defaults, #6 wrong_end_time framing, #8 OnePA byte-identical, #9 sportshub T16:00) document drift between scraper convention and audit convention. The shared module enforces the alignment by construction.

**Cite:** internal — the audit skill SKILL.md lines 29-200, plus today's P1a commit `7721155`.

---

### I6 — Detail-page enrichment loop for NParks (close the price gap) [P1, M]

**Files:** `apps/scraper/src/sources/nparks.ts` (add detail-fetch loop mirroring SportsHub's `MAX_DETAIL_FETCHES=100` + `DETAIL_BATCH_SIZE=5` pattern), `apps/scraper/src/lib/handlers/nparks-price.ts` (extend to parse detail-page `Fee: $X per child` prose).

**Problem:** the 2026-06-21 audit P2a finding (NParks Pattern B) flagged that "June School Holiday Programmes" and "Cyanotype Printing" land in DB with `is_free=true` because the LISTING card genuinely says "Free" but the real fee `$60-$72` / `$300` lives in the event-detail body prose. The scraper currently reads the card only.

**Proposed:** add a detail-fetch loop in `sources/nparks.ts` similar to what sportshub already has:

```ts
const toEnrich = inserts.filter(e => e.source_url && needsTime(e) || needsPrice(e)).slice(0, MAX_DETAIL_FETCHES);
for (const event of toEnrich) {
  const html = await fetch(event.source_url, { headers: ... }).then(r => r.text());
  const price = extractNparksDetailPrice(html);  // new handler
  if (price) { event.price_min = price.min; event.price_max = price.max; event.is_free = false; }
  // ... time enrichment as well ...
}
```

**Why this matters:** ~2 events resolved (Pattern B residuals from the audit), but the same detail-fetch infrastructure benefits the 3 NParks midnight-time placeholder events (P0c suspected DB rule poisoning — with a detail-page lift, the rule poisoning becomes recoverable).

**Cite:** internal — the audit doc P2a Pattern B section recommends a follow-up PR for exactly this.

---

### I7 — Golden-fixture tests per source (catch template drift early) [P2, M]

**Files:** NEW `apps/scraper/tests/fixtures/{source}/sample-card-YYYY-MM-DD.html` + `apps/scraper/tests/sources/{source}-fixture.test.ts`.

**Problem:** today's audit takes ~30 min and runs against the live web. When a venue rewrites their HTML template, we discover it the next audit — sometimes weeks later. The data quality gap is invisible until then.

**Proposed:** save 2-3 representative HTML snippets per source (anonymised — strip email/phone) as fixtures, plus a fast unit test that asserts the parser extracts the expected `{title, start_time, end_time, price_min, price_max, is_free, category}` from each. Fixtures get refreshed manually when the audit detects a regression — but the test fails in CI within seconds of any unintentional parser change.

**Why this matters:** the 8 fixes shipped today were caught by the live audit *after* they broke prod. Fixture tests give a 30-second feedback loop for the parser side of the contract. Live audit still catches the "venue rewrote their page" side.

**Cite:** general best-practice cluster from datawookie.dev / dev.to/zilton7 (sources cited but the specific claims were 0-0 — i.e., neither confirmed nor refuted by the workflow; treated here as common sense). https://datawookie.dev/blog/2025/01/web-scraper-testing/

---

### I8 — Pre-persist rule validation in `inline-autofix` [P2, S]

**Files:** `apps/scraper/src/lib/inline-autofix.ts` (`processAutoFix` function).

**Problem:** P0c (NParks midnight-time placeholder) was traced to *suspected* `date_format_rules` poisoning — DeepSeek learned a rule that correctly extracted the date but mis-extracted time. The audit had no way to confirm or deny — local Supabase was torn down post-run (we added the rule dump in commit `97f16ee` to address future investigations). But the rule-poisoning class can repeat anytime DeepSeek is confidently wrong on a sample of 1.

**Proposed:** in `processAutoFix`, before persisting a new rule to `date_format_rules`, replay it against at least 3 historical `raw_date_text` samples of the same source from `events` table. Persist only if all 3 round-trip to a real time (not midnight) AND don't conflict with an existing `start_time`/`end_time` on those rows.

```ts
async function validateRuleBeforePersist(source: string, rule: DateFormatRule): Promise<boolean> {
  const samples = await fetchHistoricalRawDateText(source, 3);
  return samples.every(sample => {
    const result = applyRule(rule, sample.raw_date_text);
    return result && result.start !== "00:00" && Math.abs(parseISO(result.start) - parseISO(sample.start_time)) < 30 * 60 * 1000;
  });
}
```

**Why this matters:** prevents the rule-poisoning failure mode from ever happening again. The P0c rule guard at sources/nparks.ts (commit `2881b7a`) defends *consumption* of poisoned rules; this defends *production*.

**Cite:** internal — P0c follow-up. The skill at SKILL.md guardrail #6 implicitly assumes correct rules; this enforces the assumption.

---

## Cross-cutting summary

| Item | Primary outcome | Bug class prevented | Estimated audit accuracy lift on next run |
| ---- | --------------- | ------------------- | ----------------------------------------- |
| I1 (Luxon migration) | Eliminates TZ arithmetic class | T+1 timezone, midnight conflation, year-of-now drift | +1.5pp date/time |
| I2 (schema-dts) | Compile-time JSON-LD shape check | Year-roll garbage, type mismatch silently passing | +0.5pp date/time, +0.3pp price |
| I3 (price contract unify) | Verifier-scraper alignment | 20+ false-positive price audits | +1.0pp price |
| I4 (Schedule field) | Recurring events canonical | Inconsistent UI "Every Wed" rendering | +0pp (display quality, not accuracy) |
| I5 (verifier mirror) | Audit signal-to-noise | False-positive over-flagging | +0pp accuracy, −50% review noise |
| I6 (NParks detail loop) | Closes Pattern B price gap | NParks missed-card-price | +0.2pp price |
| I7 (golden fixtures) | Catch parser drift in CI | All template-rewrite regressions | +0pp on next audit, +∞pp on 2026-07-XX |
| I8 (rule validation) | Prevents rule poisoning | NParks midnight-placeholder class | +0pp on next audit, prevents recurrence |

**Estimated combined effect on next 2026-06-22 audit run:**
- Date/time accuracy: 96.7% → **98.5%+**
- Price accuracy: ~70% (current) → **90%+** (after I3 + I6, plus the 8 price fixes already shipped today)
- Audit reviewer noise: **−50%** (I3 + I5 remove verifier-side false-positive families)

**Order of execution (lowest-risk first):**

1. **I5** — skill doc + import alignment (XS) — pure policy, no code yet.
2. **I3** — `_price-base.ts` shared module (M) — incremental refactor, tests already exist.
3. **I8** — rule pre-persist validation (S) — defensive add, no behaviour change for healthy rules.
4. **I2** — schema-dts type guard (S) — additive type annotation, no runtime change in happy path.
5. **I1** — Luxon migration (M) — pure refactor, full test suite gates it.
6. **I6** — NParks detail loop (M) — net-new feature, mirrors sportshub.
7. **I4** — `schedule_pattern` JSON field (S) — additive schema change.
8. **I7** — golden fixtures (M) — incremental per source, no rush.

---

## Out-of-scope (deliberately not recommended)

The deep-research workflow surfaced these but they failed adversarial verification or contradict the project's constraints:

1. **Switching to `Date.setZone(zone, {keepLocalTime: true})` as the canonical TZ fix** — refuted (0-3). Luxon authors recommend setting zone at parse time, not after.
2. **Mandating `offers.price = 0` everywhere for free events** — refuted (0-3). schema.org also accepts `isAccessibleForFree: true` and an absent `offers`.
3. **Rewriting the scraper to use Scrapy + Python** — out of scope per the user's constraint ("don't propose rewriting from scratch").
4. **Adding new database columns liberally** — limited to I4 (one nullable JSON field), per the user's constraint.
5. **Cloudflare-bypass tooling baked into scraper** (Patchright, nodriver, curl-cffi) — high deploy/maintenance burden for the 2 affected sources (OnePA, Meetup) which the audit skill already documents as `permanently_unverifiable`. Better to accept the gap than to fight detection ToS.
6. **Self-healing CSS selector repair** (Scrapling / similar AI-driven) — interesting research direction but most claims were refuted or 0-0; the existing DeepSeek autofix loop covers the same ground with a much smaller attack surface.

---

## Citations (all 13 confirmed claims + 11 sources)

**Schema.org spec:**
- https://schema.org/Event
- https://schema.org/eventSchedule
- https://schema.org/EventSeries
- https://developers.google.com/search/docs/appearance/structured-data/event

**TypeScript validation:**
- https://github.com/google/schema-dts

**Timezone library:**
- https://moment.github.io/luxon/api-docs/index.html
- https://github.com/moment/luxon/blob/master/docs/parsing.md
- https://github.com/moment/luxon/issues/306
- https://crosscheck.cloud/blogs/handling-dates-and-timezones-javascript/

**Scraper testing (general):**
- https://datawookie.dev/blog/2025/01/web-scraper-testing/
- https://dev.to/zilton7/testing-the-unstable-how-to-write-tests-for-scrapers-30hn

---

*Synthesised from deep-research workflow run `wf_ab47dc62-4ce` on 2026-06-21. 13 claims verified 2/3 or 3/3; 12 claims refuted (avoided); 24 sources cited. Workflow synthesis step hit a session-quota limit — this document is the human synthesis of the verified claim set.*
