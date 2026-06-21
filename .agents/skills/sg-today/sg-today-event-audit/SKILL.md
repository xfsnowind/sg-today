---
name: sg-today-event-audit
description: Run the unified SG Today event data-quality audit — date/time + occurrences + category + price accuracy verified in a single pass over every active event. Use when the user wants a comprehensive health check, says "run audit", "full audit", "audit events", "check everything", or wants to verify event data after major changes.
---

# SG Today — Event Data Audit

> **Warning:** Most token-intensive skill. Spawns up to 5 parallel subagents that fetch every event's source URL and judge date/time + occurrences + category + price in one pass. Expect 10–20 minutes of runtime and significant token usage.

Four audits in one pass — each event is fetched once and that single fetch produces date/time, occurrence (for recurring events), category, AND price verdicts. Avoids scanning every event multiple times.

E2E frontend tests are **not** part of this skill — run `/sg-today-e2e-audit` separately.

## Audit Components

| Audit | What it checks |
|-------|----------------|
| **Date/Time** | Stored `start_time` / `end_time` vs source URL |
| **Occurrences** | For `is_recurring=true` events: stored `event_occurrences` rows (date + start_time + end_time) vs source schedule. Only runs when the date/time verdict is `correct` (otherwise the event itself is wrong and the occurrence comparison is meaningless). |
| **Category** | Stored `category[]` vs title + description + price/free flag (with optional source-page context) |
| **Price** | Stored `price_min` / `price_max` / `currency` / `is_free` vs source URL (±1 SGD tolerance) |

## Out of scope — visual / rendering audits live elsewhere

This skill audits **event data quality** in Supabase (date / time / price / category / occurrences vs source URLs). It does **not** audit social-post images.

If you came here looking to audit a rendered social-post carousel for **text edge-clipping, photo cropping, font-size, layout collisions, or palette discipline**, the right reference is `.agents/skills/sg-today/_shared/social-post-self-audit.md` (the 6-axis post-render checklist used by `sg-today-instagram` and `sg-today-rednote`). That checklist's Axis A ("Font size & legibility") includes the **mandatory text-overflow / clipping check** — every text row (title, sub-line, schedule, venue, bullets, CTA) must be measured before render AND visually verified after rasterising by reading the PNG back via the `Read` tool. Concrete field example: 2026-05-18 IG slide 5 (`Data Analytics with Python`) shipped with sub-line `Python · for absolute beginners` clipped at both edges because the sub-line's font-size wasn't measured. Always read every rendered PNG back and confirm no row's leading/trailing glyph is half-visible at the canvas edge.

## Guardrails — avoid known false-positive families

The 2026-05-01 audit produced ~150 false positives that were later traced to
audit-side bugs, not scraper bugs. Subagents MUST follow these rules to keep the
report signal high:

1. **Compare dates in SGT, never UTC slices.** The DB stores UTC; converting via
   `iso.slice(0,10)` drifts to the previous day for any SGT 00:00–07:59 event.
   Use `Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Singapore", ... })` for
   both DB and source dates before comparison. Past audits misjudged 11 NParks
   + 1 SportsHub events as `wrong_date` purely because of this.
2. **Detect placeholder JSON-LD ranges.** When source JSON-LD reports
   `endDate − startDate ≥ 365 days` or `endDate.year ≥ 2099`, the source is
   declaring "ongoing", not committing to a moment. Look for the next concrete
   session in `subEvent[]` / "Next session" / "When:" prose; if none, classify
   `unverifiable` (not `wrong_date`). Past audits flagged 4 NatGallery events as
   `wrong_date` because of 5-year placeholder ranges.
3. **Don't trust body-text dates on STB articles.** Bodies often quote the
   announcement / publish date (e.g. "released 14 January 2026"). Trust order
   for VisitSG events: STB API `eventStartDate` → venue JSON-LD via the
   allow-listed `ctaUrl` venues → labelled "Date:" prose only as a last resort.
   Past audits misjudged 2-3 VisitSG events because of this.
4. **Respect source-aware category defaults.** NatGallery/Esplanade/SISTIC art
   venues are correctly `arts`; SportsHub/Kallang are correctly `sports`; Mandai
   exhibits are correctly `family`; Meetup networking/language/boardgame
   defaults to `others`. Don't suggest `music` for a "Curator Tour" or `workshops`
   for a "Sunday Reading" — those are scraper-correct. Past audits over-flagged
   ~190 such events. (Detail rules below in "Category verdict".)
5. **Mark Cloudflare-blocked domains permanently_unverifiable.** Don't retry
   meetup.com 403/503 from the same machine — it will fail again. The scraper
   uses GraphQL, not HTML, so audit-side failure is not a scraper bug.
6. **`start_time = today` is acceptable design for ongoing exhibitions —
   compare `end_time` instead.** The platform only surfaces current/forward
   events (`packages/supabase-client/src/events.ts:160`), so for a multi-month
   exhibition that's already open, the scraper is allowed to store
   `start_time = today` (refreshed by each daily scrape) instead of the
   original opening date. The row still appears in "today" via the
   `start_time < now AND end_time > now` ongoing branch of the filter. **Do
   NOT flag `start_time = today` as a `wrong_date` bug for range
   exhibitions.** What you SHOULD flag is when `end_time` is ALSO today —
   that breaks the overlap predicate (`end_time >= range_start`) on
   weekend / week / next-week / "Last chance" views and the event vanishes
   tomorrow. Decision tree for range-exhibition events (raw_date_text has
   `DD MMM YYYY - DD MMM YYYY ...`):
   - DB `start_time` and `end_time` both = today → **wrong_end_time** (real
     bug — Phase 2 verifier should report this as "end_time overwritten to
     today; expected range_end from raw_date_text").
   - DB `start_time` = today AND `end_time` = real range_end → **correct**
     (design-intent; daily scrape refreshes start).
   - DB `start_time` = range_start AND `end_time` = range_end → **correct**
     (also fine; some sources do this).
   - DB `start_time` = today AND `end_time` is NULL → **wrong_end_time** for
     range exhibitions (NULL end_time means filter drops the row tomorrow).
   - DB `start_time` = arbitrary date inside `[range_start, range_end]` AND
     `end_time` past the range_end → **correct** (event genuinely runs).
   Verifier note: when the prose has `DD MMM YYYY - DD MMM YYYY`, your
   parser MUST capture BOTH ends. If it grabs only the LAST date (a common
   end-anchored regex bug — observed across 10/10 NParks rows in the
   2026-06-21 audit), it'll mislabel the END date as `actual_start` and
   the resulting `datetime_detail` will be misleading. Always emit both
   `actual_start` AND `actual_end` for range pages.
7. **Sources that store ongoing-exhibition ranges correctly** (per
   2026-06-21 audit cross-source comparison): sentosa, mandai, visitsg,
   natgallery, gbtb (13/13 multi-month events), sportshub. These store
   both range ends faithfully — don't flag their range exhibitions as
   today-fallback bugs. **Sources where ongoing-exhibition `end_time` is
   problematic:** nparks (9/10 rows with `end_time = today`),
   heritage-museum (13/13 NULL end_time, all-day cards by design but the
   NULL end_time means the row only shows on the start_date — flag as
   `wrong_end_time` if you want them to keep appearing day after day),
   heritage-fest (parser bails on ranges by design — already classified
   `unverifiable`, not a bug).
8. **OnePA `wrong_time` verdict is mostly verifier-side timezone confusion,
   not a scraper bug.** Observed pattern (2026-06-21 audit, 17/17 OnePA
   `wrong_time` rows): DB `start_time` and `raw_date_text` are the **same
   ISO UTC string** (e.g. both `2026-06-21T08:00:00+00:00`). The scraper
   correctly stores UTC `T08:00` (= SGT 16:00) for events whose source page
   says "4:00 PM SGT". The verifier's bug: it converted DB `start_time` to
   SGT for display (`16:00`) but then read `raw_date_text` as a literal
   wall-clock string (`08:00`), producing the misleading
   `"DB 16:00 != raw_date_text 08:00"` mismatch. The fetch failed
   (Incapsula 403) so there was no independent source-side time to
   compare against. Rules for OnePA:
   - When `raw_date_text` is an ISO UTC timestamp (starts with
     `\d{4}-\d{2}-\d{2}T`), normalise BOTH sides to SGT before comparison.
     If `start_time == raw_date_text` byte-for-byte, classify as `correct`
     (the scraper's own stored time equals what it captured at scrape time;
     there is nothing to verify against).
   - When the source fetch is blocked (Incapsula / Cloudflare) and the only
     remaining evidence is `raw_date_text`, classify as `unverifiable`, not
     `wrong_time` — never synthesize a wrong-time verdict from
     scraper-internal data that the scraper itself produced.
   - Detection rule: `source == "onepa" AND start_time == raw_date_text` →
     `correct` (or `unverifiable` if downstream consumers prefer that).
9. **SportsHub `T16:00:00+00:00` UTC pattern is the T+1 timezone bug.**
   Observed (2026-06-21 audit, 14/14 SportsHub `wrong_date` rows): every
   wrong row has DB `start_time` ending in `T16:00:00+00:00` (UTC 16:00 =
   SGT 00:00 next day = next-day midnight in SGT). Real concert time on the
   source page is typically 7:30–8:00 PM SGT (UTC 11:30–12:00). The
   T16:00 UTC artifact comes from one of two scraper paths:
   - **Venue JSON-LD with placeholder time.** The Kallang CMS sometimes
     emits `startDate: "<date>T00:00:00+08:00"` (SGT midnight as a "no
     time entered" placeholder) instead of the concert time. Scraper
     reads this verbatim and stores it. The +08:00 SGT midnight gets
     converted to UTC 16:00 on the previous day.
   - **Double-shift in time-enrichment.** `apps/scraper/src/sources/sports-hub.ts:316-320`
     reads `event.start_time` (which arrived as UTC midnight from
     `parseDateString`), extracts UTC date components, then writes back
     with `+08:00` SGT offset — but if some upstream code path has
     already added 8h, this produces a +16h shift instead of the
     intended +8h.
   Detection signature: `source == "sportshub" AND start_time ends with
   T16:00:00 UTC AND raw_date_text says concert is at evening time
   (typically 7-9 PM)`. Classify as `wrong_date` (the SGT date is off by
   +1 day due to the shift) with `actual_start` = the JSON-LD's real
   concert time. Fix scope: detect placeholder-midnight JSON-LD and
   prefer the prose "Event time:" / "Show time:" labels; trace whether
   `parseDateString` or `mergeDateWithTime` is the source of the
   double-shift. (Roadmap I1 — Luxon migration shipped 2026-06-21 —
   routes the SGT↔UTC arithmetic in `sources/sports-hub.ts` and
   `lib/handlers/sportshub.ts` through `lib/sgt-time.ts`, which
   eliminates the double-shift class by construction. Verifier-side
   detection of this signature is still useful for catching CMS-emitted
   placeholder times.)
10. **SISTIC year off-by-one — same month-day, year differs by 1 — is a
   known scraper bug with low display impact.** Pattern observed in the
   2026-06-21 audit on 19/33 SISTIC `wrong_date` rows: DB has e.g.
   `2026-09-28T07:00:00+00:00`, verifier's `actual_start` from API is
   `2025-09-28`. Same calendar day (Sep 28), year off by one. Root cause:
   `apps/scraper/src/sources/sistic.ts` reads e.g.
   `event_date: "Sun, 28 Sep - Sun, 21 Jun 2026"` (start has no year),
   inherits the end-anchored year (2026), applies to the start → `28 Sep
   2026`. The real series origin was `28 Sep 2025` (from the API's
   separate `start_date: "Sun, 28 Sep 2025"` field which the scraper
   ignores). Verifier behaviour:
   - Compare **full date** (year + month + day). When years differ but
     month-day matches, classify as `wrong_year_off_by_one` (a softer
     sub-verdict of `wrong_date`), not the generic `wrong_date`. This
     surfaces the scraper bug pattern explicitly so the fix is easier to
     scope (`sources/sistic.ts` year inference), and so the audit
     reviewer can decide whether to ship a fix or live with the bug
     (`day-of-year matches the recurring schedule, only year is off → low
     display impact`).
   - The platform impact for these rows is small because the workshop
     usually does recur on the same day-of-year; the wrong-year future
     date hits "approximately the right day" even if it doesn't land on
     a real session. The user's framing (2026-06-21): "DB start is the
     date with time, actual start is date — but actually they are the
     same date" (interpreting "same date" as same calendar day).
   - Detection rule: `dbYear ≠ actualYear AND dbMonthDay == actualMonthDay
     AND |dbYear − actualYear| == 1 AND source == "sistic"`. The
     bidirection check matters — sometimes DB is +1 year (Sep 2026 for a
     2025 series), sometimes -1 (rare; would manifest if scraper
     end-anchors a 2025 year onto a 2026 start prose).
   - Prefer to use SISTIC's API `start_date` field (e.g.
     `"Sun, 28 Sep 2025"`) as the year-of-record, not the year embedded
     in `event_date` prose. The API's `start_date` carries an explicit
     year; `event_date` often elides the start year, making it ambiguous.

## Valid Categories

| Category | Description |
|----------|-------------|
| music | Concerts, live music, DJ sets, comedy shows, musicals |
| arts | Exhibitions, galleries, theatre, heritage tours, book clubs, film |
| food | Food festivals, dining, cooking classes, pub crawls |
| sports | Running, yoga, fitness, martial arts, tai chi, esports |
| family | Kids events, storytelling, playground, toddler activities |
| workshops | Workshops, seminars, conferences, craft sessions, courses |
| free | `is_free=true` OR both `price_min` and `price_max` are null |
| others | Fallback — no specific category fits |

An event can have multiple categories (e.g. `["workshops", "family", "free"]`).

## Price Verdict Rules

- `price_correct` — DB matches source within **±1 SGD** on `price_min` and `price_max`, and `is_free` agrees.
- `price_missing` — Source page shows a numeric price but DB has `price_min`/`price_max` null.
- `price_wrong` — Both DB and source have prices, but they differ by more than ±1 SGD.
- `is_free_mismatch` — DB `is_free` flag disagrees with source page (e.g. DB says free, page lists fee; or DB has price but `is_free=true`).
- `price_unverifiable` — Source page returns no clear price signal (SPA shell, dynamic ticket widget, fetch failed). Excluded from accuracy denominator.

Currency: DB stores `SGD` for everything; flag any source page that quotes a non-SGD currency (rare — surfaced in 2026-04-29 audit only for one Eventbrite USD event).

## Occurrence Verdict Rules

Only applies when `is_recurring = true` in the events table. For non-recurring events, set `occurrence_issue = "not_recurring"` and skip.

The verdict is **gated on the date/time verdict**: if `datetime_issue !== "correct"`, set `occurrence_issue = "skipped_datetime_wrong"` and do not bother comparing — fix the parent event first, occurrences will be regenerated.

Compare the set of `event_occurrences` rows (`{date, start_time, end_time}`) for the event against the source-page schedule:

- `occurrence_correct` — every DB occurrence exists on the source schedule, and every source-listed session is in the DB. Times match within ±30 min on `start_time` (and `end_time` when both sides have it). Date match requires exact-date equality.
- `occurrence_missing` — DB has FEWER sessions than the source page lists (e.g. source shows weekly sessions through July, DB only has the next 4). Most common failure mode.
- `occurrence_extra` — DB has sessions that the source page does NOT list (cancelled / removed dates still in DB).
- `occurrence_wrong_time` — dates match but `start_time` / `end_time` differ by > 30 min for one or more sessions.
- `occurrence_empty` — `is_recurring=true` but `event_occurrences` is empty (occurrence generation never ran or failed silently). Critical bug — flag prominently.
- `occurrence_unverifiable` — source page does not list explicit per-session dates (e.g. only "every Saturday" with no end date, or schedule is behind a ticket widget). Excluded from accuracy denominator.
- `not_recurring` — `is_recurring=false`. Do not run this check.
- `skipped_datetime_wrong` — date/time verdict is wrong; occurrence comparison deferred until parent is fixed.

For half-open recurring events ("every Saturday", no explicit end): treat the next 8 weeks (≈8 sessions) as the expected window. If DB has roughly that count and the weekday cadence matches, classify as `occurrence_correct`; if DB has 0–2 sessions only, classify as `occurrence_missing`.

## Workflow

> **Important:**
> - Most commands run from `apps/scraper/`; the Phase-1 wrapper runs from repo root. Committed scripts read `../../.env.audit` and import workspace `src/lib/*` extractors. Bare `pnpm audit` triggers `pnpm`'s built-in security audit, NOT this audit — use `pnpm run audit:local` (or the wrapper script) instead.
> - **All audit artifacts (audit.db, JSON sidecars, agent results, merged + retry files) live under `<repo-root>/tmp/`** — never write to `apps/scraper/` directly. The committed scripts and `apps/scraper/src/audit.ts` already point there via `apps/scraper/scripts/audit-paths.ts` (`PATHS.auditDb`, `PATHS.merged`, `PATHS.agentResult(id)`, etc.). The skill creates `tmp/` automatically; it is gitignored.

### Prerequisites (one-time)

The audit runs against an **isolated local Supabase** (Docker-based shadow DB) so prod is never touched and the accuracy reading is deterministic. Setup:

```bash
brew install supabase/tap/supabase     # if not already installed
cd <repo-root> && supabase init        # only if supabase/config.toml is missing
cp .env.audit.example .env.audit       # then fill in the values per the template comment
```

`.env.audit` needs:
- **local** Supabase URL+keys (printed by `supabase start`)
- **prod** URL + service-role key (read-only — used to seed `date_format_rules` from prod)
- `EVENTBRITE_API_KEY` for date/price verification
- `SKIP_DEEPSEEK=1` (default) so the audit measures the existing code+rules, not a moving target. Override per-run with the wrapper's `--with-deepseek` flag when you want to test the rule-learning close.

See CLAUDE.md → "Local audit (shadow Supabase)" for the full setup walk-through.

### DeepSeek mode (default vs `--with-deepseek`)

The wrapper defaults to **DeepSeek-skipped**. `SKIP_DEEPSEEK=1` (set in `.env.audit`) short-circuits all four DeepSeek call sites — `callDeepSeek()`, `callDeepSeekCategory()`, `callDeepSeekPrice()`, and the inline calls in sistic / eventbrite / onepa scrapers — so:

- The audit measures *current scraper code + current prod rules*, deterministically.
- Re-running the audit on the same branch yields the same accuracy numbers.
- No rules are written to `date_format_rules`, `category_keywords`, or `price_patterns` mid-run.

Pass `--with-deepseek` to the wrapper when the goal is the opposite — verify the **four rule-learning loops close**:

- **Date** (issue #4 + #8): scrapers flag events with `extraction_fallback` / `occurrence_picked` → `runValidationAndAutoFix` sends them to DeepSeek → new rows in `date_format_rules`. The audit itself never writes back; if a verdict turns up `wrong_date` / `wrong_time`, an operator reads the report and raises a code-fix PR.
- **Category** (issue #5): `runCategoryFix` detects suspicious events ("others"-only, sistic/sportshub-only "arts") → DeepSeek reclassifies → new rows in `category_keywords`.
- **Price** (issue #6): visitsg / mandai scrapers save `raw_price_text` on hardcoded-extractor miss → `runPriceFix` sends to DeepSeek → new rows in `price_patterns`.
- **Occurrence**: `runOccurrenceGenerationCron` finds `is_recurring=true` events with no occurrence rows → DeepSeek single-occurrence backstop.

The audit Phase-1 (`src/audit.ts:main`) runs all four post-scrape steps in the same order and with the same gating as the production cron, so `--with-deepseek` exercises the full prod-equivalent pipeline end-to-end. The DeepSeek call counts (per source for date + price, per batch for category) are persisted to `tmp/deepseek-stats.json` and surfaced as a "DeepSeek Calls" section in the audit report.

Accuracy is **non-deterministic** — depends on what DeepSeek learned mid-run; not directly comparable to baseline `--with-deepseek=off` runs. Use it for: verifying that issues #4 / #5 / #6 / #8 actually feed events through to rule writes. Don't use it for week-over-week accuracy regression diffing — for that, stick to the deterministic default.

### Audit invariants

All 6 invariants below MUST hold for every audit run. The Phase-1 wrapper enforces them; if you bypass the wrapper, you are responsible for preserving each.

1. **Storage:** local Docker Postgres only. Started via `supabase start` (Supabase CLI), torn down via `supabase stop --no-backup` (volume wiped).
2. **Scraper code parity:** the audit runs **the exact same `apps/scraper/src/...` code that prod runs** — same TypeScript files, same imports, same git working tree. The audit pipeline (`src/audit.ts:main`) mirrors the production cron's order: scrape → dedup → `runValidationAndAutoFix` (date) → `runCategoryFix` (#5) → `runPriceFix` (#6) → `runOccurrenceGenerationCron` → snapshot. `audit.ts` calls these via lib modules (`lib/category-fix.ts`, `lib/price-auto-fix.ts`, `lib/occurrence-cron.ts`) instead of importing `index.ts` — `index.ts`'s top-level cron.schedule block would fire on import otherwise. By default `SKIP_DEEPSEEK=1` short-circuits all DeepSeek call sites; passing `--with-deepseek` drops that short-circuit and exercises every learning loop. No other config, gate, or feature flag changes between local-audit and prod.
3. **Prod isolation:** the only prod read is `audit:seed-rules` copying `date_format_rules` (read-only via `PROD_SUPABASE_SERVICE_ROLE_KEY`). Prod is **never** written to. Inspecting the local Supabase URL after `supabase start` shows `127.0.0.1:54321`, never the prod URL.
4. **Seed parity:** `date_format_rules` is fetched from prod **before** the scraper starts (Phase-1 step 2). This guarantees the audit measures *current scraper code + current prod rules*, not *current scraper code + empty rules*.
5. **Verdict coverage:** every event gets four verdicts:
   - **date/time** — `start_time` AND `end_time` vs source URL (a mismatch in either side flags `wrong_time`)
   - **occurrence** — `event_occurrences` rows vs source schedule (recurring events only; gated on date/time being correct)
   - **category** — stored `category[]` vs title + description + price/free flag
   - **price** — `price_min` / `price_max` / `currency` / `is_free` vs source page (±1 SGD tolerance)
6. **Branch parity:** the audit measures the scraper code on the **currently checked-out branch**. Switch branches → re-run wrapper to re-audit. For PR validation, check out the PR branch locally and run the wrapper; compare the resulting `docs/audits/event/<date>.md` against `main`'s.

### Phase 1: Scrape + Snapshot (local shadow DB)

The committed wrapper at `apps/scraper/scripts/audit-local.sh` runs the full Phase-1 pipeline against an isolated local Supabase: starts Docker stack, seeds `date_format_rules` from prod, runs the scraper, snapshots events to SQLite, dumps the recurring + occurrences sidecars, then tears down (volume wiped).

```bash
cd <repo-root> && apps/scraper/scripts/audit-local.sh
# Flags:
#   --keep                    leave local supabase running after audit (skip teardown)
#   --skip-seed               don't re-copy date_format_rules from prod (reuse last seed)
#   --with-deepseek           run the FULL pipeline incl. DeepSeek learning. Default is
#                             SKIP_DEEPSEEK=1 (deterministic baseline). Use this only
#                             when you want to verify the rule-learning loop closes.
#                             Accuracy becomes non-deterministic between runs.
#   --source <name1,name2>    scrape only the named sources. Skips cross-source dedup
#                             (subset audits never have a complete picture).
#                             Valid: visitsg, gbtb, natgallery, sentosa, nparks,
#                             sportshub, esplanade, nlb, mandai, activesg,
#                             eventbrite, meetup, sistic, onepa
```

**Smoke-test before a full run.** A full audit takes ~15-30 min. When you're iterating on a single source's parser, scrape just that one first to catch wrapper / .env.audit / scraper-bug issues fast:

```bash
cd <repo-root> && apps/scraper/scripts/audit-local.sh --source mandai
# completes in 2-3 min, produces tmp/audit.db with just mandai events
```

What the wrapper runs (each step is also runnable standalone):

1. `supabase start` — boots the local Postgres + REST stack via Docker, auto-applies `supabase/migrations/`. `supabase/config.toml` disables `realtime / inbucket / storage / studio / edge_runtime / analytics` to lower the resource footprint.
2. `pnpm --filter @sg-today/scraper run audit:seed-rules` — copies `date_format_rules` from prod → local (uses `PROD_SUPABASE_URL` + `PROD_SUPABASE_SERVICE_ROLE_KEY` from `.env.audit`). Without this, the audit would measure the scraper's accuracy with empty rules rather than against prod's accumulated rule set.
3. `pnpm --filter @sg-today/scraper run audit:local` — full scrape pipeline (slow + fast scrapers → dedup → validation/auto-fix → snapshot to SQLite). DeepSeek is short-circuited via `SKIP_DEEPSEEK=1` so no rules are learned mid-run. Pass `--with-deepseek` to the wrapper to override (`SKIP_DEEPSEEK=0` exported by the wrapper takes precedence over the file value because Node's `--env-file` does not override existing process env).
4. `pnpm --filter @sg-today/scraper run audit:dump-sidecars-local` — dumps `is_recurring` + `event_occurrences` from the local DB into JSON sidecars **before** teardown (the local volume is wiped on stop).
5. `supabase stop --no-backup` — wipes the local volume so the next audit starts clean. (Skipped under `--keep`.)

The wrapper logs per-source counts at the end, e.g.:

```
[audit] Exported 1166 events to <repo-root>/tmp/audit.db
  sistic: 321
  nlb: 258
  ...
```

After Phase 1 finishes, `<repo-root>/tmp/` contains all three Phase-2 inputs:

- `audit.db` — events snapshot from local DB (includes `price_min`, `price_max`, `currency`, `ticket_url`; see `apps/scraper/src/lib/audit-db.ts`)
- `audit-is-recurring.json` — `{ [event_id]: boolean }`
- `audit-occurrences.json` — `{ [event_id]: [{date, start_time, end_time}, ...] }`

> **Pre-flight Bash hint.** Use **atomic single-purpose** Bash calls for the
> pre-flight checks (`supabase --version`, `docker info | grep Server`,
> `test -f .env.audit && echo ok`). Compound chains of the form
> `cmd1 && cmd2; echo ---; cmd3 | head` trigger this harness's permission
> sandbox and get denied. Sandbox-denial is recoverable but wastes a turn.
> Same applies to listing files in possibly-sensitive paths — `test -f` is
> safer than `ls -la` against `.env*` paths.

> **Why local instead of prod?** Running scrapers + audit against an isolated local Supabase has three advantages over the old prod-scrape flow:
> 1. **Zero risk of polluting prod** — local volume is wiped after audit; prod data is untouched.
> 2. **Reproducible baseline** — default `SKIP_DEEPSEEK=1` freezes the code+rules combo for the duration of the audit, so the accuracy reading is deterministic. (Override with `--with-deepseek` only when verifying the learning loop, not for regression diffing.)
> 3. **Pre-merge regression detection** — can run on any branch (including unmerged PRs); compare runs across branches to see whether a PR moved accuracy.
>
> **Diagnostic side effect:** the local DB applies the latest schema constraints unconditionally (e.g. `events.currency NOT NULL`). Running the audit pipeline against a fresh local DB has historically surfaced silent prod bugs (scrapers passing `currency: null` defeating the column default; per-source ISO time builders producing `T30:00:00` malformed timestamps). When the wrapper logs `[<source>] Failed: upsertEvents failed: ...`, that's a real bug to file.

### Phase 2: Combined Verification (single iteration per event)

**Goal:** every event in `audit.db` is verified once. That single check produces FOUR verdicts: date/time, occurrence (for `is_recurring=true`), category, price.

#### Partitioning

Hard limit: **at most 10 agents** (parallel subagent dispatch beyond this risks API stream timeouts and significant token cost).

- `num_agents = min(10, ceil(total_events / 200))`
- Minimum 3 agents, **maximum 10 agents**
- Greedy bin-packing: sort sources by event count desc, assign each to the bin with the smallest current total
- Sources >300 events (e.g. nlb, sistic): split across multiple agents via `tmp/unchecked-{source}-{a|b|...}.json`. Each agent reads only its assigned IDs. For SISTIC there's a committed split helper:

```bash
cd apps/scraper && pnpm tsx scripts/split-sistic.ts
# writes tmp/unchecked-sistic-a.json + tmp/unchecked-sistic-b.json (half each)
```

**Important — per-host throttle does NOT coordinate across agents.** Each agent sleeps ~2.5s between requests to a given host, but two agents fetching from the same host both run on independent clocks → combined load is `n_agents × 1 req / 2.5s` per host. This is why the partitioning rule above tries to give each agent a **distinct host pool** when possible. When you must split one host (sistic, nlb, onepa) across multiple agents, keep the split shallow (≤ 2 agents per host) to avoid WAF / 429 storms. If a single host has > 600 events you're better off accepting a longer single-agent run than splitting 3-way.

Example partitioning for ~1300 events across 13 sources (sistic 350, nlb 243, natgallery 192, eventbrite 178, meetup 156, onepa 79, nparks 46, visitsg 34, gbtb 26, sportshub 24, ...):

- Agent 1: sistic batch A (175)
- Agent 2: sistic batch B (175) + sportshub (24) ≈ 199
- Agent 3: nlb (243)
- Agent 4: natgallery (192) + onepa (79) ≈ 271
- Agent 5: eventbrite (178) + meetup (156) + nparks (46) + visitsg (34) + gbtb (26) ≈ 440

For larger audits (>1500 events) at the 10-agent cap, push further on host-distinct splitting — e.g. nlb-a / nlb-b, eventbrite alone, meetup alone, natgallery alone, onepa-a / onepa-b. The wall-clock win above 5 agents is marginal (typically 20-30%, not 2×) because the bottleneck is the slowest single bin and the dominant sources are already host-bound.

#### Reuse existing extractors

Per-source price extraction already lives in `apps/scraper/scripts/audit-prices.ts`. Tell agents to read that file and call into its helpers (`extractEventbrite`, `extractSistic`, `extractNatGallery`, `extractNparks`, `extractMeetup`, `extractGenericFromHtml`, `findJsonLdOffers`, etc.) rather than re-implementing the logic. Per-source HTML/API patterns are already encoded there.

For SISTIC: prefer the detail API for date/time (`https://cms.sistic.com.sg/sistic/docroot/api/event-detail?client=1&code={alias}` → parse `event_date_notes` for EXPLICIT/RECURRING/GROUPED schedules) AND for price (the API response includes `tickets[].price`). The static HTML reader from `audit-prices.ts` will return UNKNOWN for SISTIC — accept that for price unless you wire in headless rendering.

For OnePA: detail-page inline JSON (`"minPrice":N,"maxPrice":N`) is the trustworthy price signal — the list API returns 0 for everything. The on-event scraper already lifts this; verify the same path.

#### Implementation hint for each agent

Loading hundreds of events into LLM context per call is wasteful. Tell each agent to write a small `mjs`/`tsx` script that:

1. Reads its assigned event slice from `tmp/audit.db` (or from `tmp/unchecked-{source}-{slice}.json` for split sources). Easiest is to import `PATHS` from `./audit-paths.js` — `PATHS.auditDb`, `PATHS.uncheckedSlice('sistic', 'a')`, etc.
2. For each event: fetches source URL once, applies source-specific extractors for date/time + price, and applies category rules in code
3. Writes its output JSON in one pass

Agents that loop with per-event LLM calls will time out.

#### Spawn all subagents in a single message

Each agent gets its event slice and writes one combined output JSON. Use this prompt template (fill in `AGENT_ID`, `SOURCES_LIST`, `SOURCES_SQL_LIST`, `SOURCES_JSON_ARRAY`):

````
You are event-audit agent AGENT_ID for the SG Today project.

Your task: for EVERY event assigned to you, produce FOUR verdicts in a single
pass — (a) date/time vs source URL, (b) occurrences vs source schedule (only when
`is_recurring=true` AND date/time verdict is `correct`), (c) category vs title +
description + price, (d) price vs source URL. Fetch each source URL ONCE and judge
all of them from that single fetch.

**Setup:**

Write your agent script to `apps/scraper/scripts/agent-AGENT_ID.ts` (this path is
gitignored — it is throwaway, regenerated each run). Inside the script:

1. Import the shared paths helper to get all artifact locations under `tmp/`:
   ```ts
   import { PATHS } from './audit-paths.js';
   import Database from 'better-sqlite3';
   import { readFileSync, writeFileSync } from 'fs';
   const db = new Database(PATHS.auditDb);
   const events = db.prepare("SELECT * FROM events WHERE source IN ('SOURCE_1','SOURCE_2')").all();
   db.close();
   ```
2. If you were assigned a split-source ID list, read
   `PATHS.uncheckedSlice('sistic', 'a')` (or the appropriate source/slice) and
   filter by those IDs instead.
3. Read the two Phase-1 sidecars synchronously:
   ```ts
   const recurringMap = JSON.parse(readFileSync(PATHS.isRecurring, 'utf8'));
   const occByEvent   = JSON.parse(readFileSync(PATHS.occurrences, 'utf8'));
   ```
4. Annotate each event with `is_recurring = !!recurringMap[ev.id]` and pull
   `occByEvent[ev.id] || []` when you need occurrence rows.
5. At the end, write your combined output JSON to
   `PATHS.agentResult(AGENT_ID)` — i.e. `<repo-root>/tmp/audit-result-<AGENT_ID>.json`.
   **Do NOT write to `apps/scraper/`** — the merge step only reads from `tmp/`.

Run the script with `pnpm tsx --env-file=../../.env.audit scripts/agent-AGENT_ID.ts`
from `apps/scraper/`. Use a top-level async IIFE (`await main()` in module scope
fails under tsx's CJS transform — wrap in `async function main(){...} main()`) or
just use a module-level `await` only via the file (not via `pnpm tsx -e`).
Note: `.env.audit` is needed by the agent script for `EVENTBRITE_API_KEY` (for
the Eventbrite per-event API). The agent does NOT touch the local Supabase —
all DB reads come from `tmp/audit.db` + JSON sidecars produced in Phase 1.

Relevant fields per event for your verdicts:
- date/time: `start_time`, `end_time`, `raw_date_text` (audit.db) + `is_recurring` (merged from `tmp/audit-is-recurring.json`)
- occurrences: `occByEvent[event_id]` — array of `{date, start_time, end_time}` (HH:MM:SS in SGT, may be null). Empty/undefined when the event has no occurrence rows.
- category: `category` (JSON-encoded string array), `title`, `description` (audit.db)
- price: `price_min`, `price_max`, `currency`, `is_free`, `ticket_url` (audit.db)

---

**Per-source date/time strategy:**

- **SISTIC** — WebFetch returns CSR shell. Extract alias from `source_url` and fetch
  `https://cms.sistic.com.sg/sistic/docroot/api/event-detail?client=1&code={alias}`.
  Parse `event_date_notes` (EXPLICIT date+time list / RECURRING weekday pattern /
  GROUPED date groups). Compare with stored `start_time`/`end_time`. Sanity-check
  `raw_date_text`.
- **Eventbrite** — fetch source_url; for series events extract `recurrenceDescription`
  and verify against EXPLICIT/RECURRING/GROUPED schedule formats.
- **Meetup** — fetch source_url; check JSON-LD or `recurrenceDescription`.
- **OnePA** — fetch source_url; look for "Date & Time" section and recurring patterns
  ("Every Wednesday", "Last Friday of the month", "Excluding 1 May").
- **GBTB** — fetch source_url; look for schedule spans like "Every Sat & Sun".
- **SportHub** — fetch source_url; look for per-day "DOORS OPEN" / "Event Time" sections.
- **VisitSG** — date-only storage (midnight UTC). Verify the date via WebFetch and
  classify time as `no_time_on_page` (expected, not an error).
- **All other HTML sources** (nlb, natgallery, sentosa, esplanade, mandai, activesg, nparks):
  extract date/time from page text, JSON-LD, meta tags, or visible date elements.

For recurring events (`is_recurring = true`): verify the overall range here. The
per-session occurrence comparison is its own separate verdict (next section).

**Comparison rules — always compare in SGT, never UTC slices.** The DB stores
`start_time` as UTC ISO (e.g. `2025-07-19T01:00:00Z`). That's SGT 19 Jul 09:00.
A naïve `iso.slice(0,10)` gives `2025-07-19` (UTC date) which is the SGT date
when the SGT hour is 08:00–23:59 — but for SGT 00:00–07:59, UTC slice gives the
*previous* day. Source pages always render dates in SGT. Compare like this:

```ts
function toSGTDate(iso: string): string {
  const d = new Date(iso);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Singapore",
    year: "numeric", month: "2-digit", day: "2-digit",
  }).format(d); // returns YYYY-MM-DD in SGT
}
const dbDate     = toSGTDate(stored_start);
const sourceDate = toSGTDate(observed_start);
const datetimeIssue = dbDate === sourceDate ? "correct" : "wrong_date";
```

Apply the same rule to occurrence dates. Past audits (2026-05-01) misjudged 11
NParks events + 1 SportsHub event as `wrong_date` purely because the audit
script sliced UTC and the correct SGT-9am storage drifted to "previous UTC day".
That's a pure measurement bug; the scrapers were correct.

**Detect & accept placeholder source dates** — some CMS-driven sources (notably
NatGallery, occasionally STB) emit JSON-LD with year-long or multi-year date
ranges as a "this is open / running" placeholder rather than a real event start.
If the JSON-LD's `endDate − startDate ≥ 365 days`, or `endDate.year ≥ 2099`, or
the JSON-LD start has SGT 00:00 with span > 1 year, treat it as a placeholder:

- Do NOT compare DB `start_time` against the raw JSON-LD `startDate`.
- Look for the next concrete session: visible "When:" / "Next session" prose, or
  a `subEvent[]` array. If the DB matches one of those, mark `correct`.
- Otherwise classify as `unverifiable` (not `wrong_date`) — the source itself
  doesn't commit to a single moment.

**VisitSG (STB) body-text dates are unreliable.** STB articles often reference
the announcement / publish date in body text (e.g. "released 14 January 2026")
that is NOT the event date. Trust order:

1. STB list-API field `eventStartDate` (already what the scraper uses).
2. The venue's JSON-LD `Event.startDate` reachable via the card's `ctaUrl`
   (Esplanade, GBTB, NatGallery, Sentosa, Kempinski, Mandai, MalayHeritage,
   STB media releases). Mirror the same allow-list the scraper uses in
   `enrichFromVenueJsonLd`.
3. Visible labelled date prose on the venue page (`Date:`, `When:`, `Schedule:`).

Never lift a bare "DD Mon YYYY" out of free body text on either the STB article
page or a venue page when (1) above already gave a date — body-text dates are
only a last resort.

Date/time classification:
- `correct` — dates match in SGT (1-day tolerance for recurring/multi-session)
- `wrong_date` — SGT date differs (substantive — different calendar day)
- `wrong_year_off_by_one` — SGT month-day matches but year differs by ±1
  (specific SISTIC year-inference bug pattern, see guardrail #8). Lower
  display severity because the day-of-year usually aligns with the
  workshop's recurring schedule; the fix is still real (scraper should
  use the API's explicit `start_date` year, not the end-anchored year
  from `event_date` prose). Emit this verdict only when the source is
  `sistic` and the year delta is exactly ±1; otherwise fall through to
  `wrong_date`.
- `wrong_time` — SGT date matches but time differs by > 30 min
- `wrong_end_time` — for ONGOING range exhibitions (raw_date_text has
  `DD MMM YYYY - DD MMM YYYY`): DB `start_time` is acceptable (today or
  range_start, both valid per guardrail #6) BUT `end_time` is wrong — it
  was overwritten to today, set to start_time, or left NULL. The bug
  surface is `end_time`, not `start_time`. Emit `actual_end` = the page's
  real range_end. Without this verdict, a today-fallback bug like NParks'
  10 ongoing exhibitions gets misreported as `wrong_date` with the END
  date in `actual_start`, which produces misleading remediation guidance.
- `unverifiable` — page has no clear date info, or returns a placeholder range
- `fetch_failed` — HTTP error
- `no_source_url` — source_url was null

**For range exhibitions, always emit BOTH `actual_start` AND `actual_end`.**
A common end-anchored regex bug grabs only the LAST `DD MMM YYYY` it finds
and labels it `actual_start` — but for an `X - Y` range that's always `Y`
(the end). The 2026-06-21 audit's RV4 + Phase 2 verifier hit this bug on
10/10 NParks ongoing exhibitions. Use `/(\d{1,2}\s+\w{3,9}\s+\d{4})\s*-\s*(\d{1,2}\s+\w{3,9}\s+\d{4})/`
(or equivalent for `DD MMM` patterns) to capture both ends in one match.

---

**Occurrence verification** (only when `is_recurring = true`):

This verdict is GATED on the date/time verdict. Apply this decision tree:

1. `is_recurring = false` → `occurrence_issue = "not_recurring"`, skip the rest.
2. `is_recurring = true` AND `datetime_issue !== "correct"` → `occurrence_issue =
   "skipped_datetime_wrong"`, skip the rest. (Fix the parent first.)
3. `is_recurring = true` AND `occByEvent[event_id]` is empty/missing →
   `occurrence_issue = "occurrence_empty"`. Critical bug.
4. Otherwise: from the source page, extract the explicit per-session schedule. The
   same fetch you used for the date/time verdict is enough — re-parse it for the
   full session list, not just the first/next session.

Per-source occurrence extraction:
- **SISTIC** — the detail API's `event_date_notes` field expands EXPLICIT (full
  date+time list), RECURRING (weekday pattern + start/end window), and GROUPED
  (multiple date groups). Use the same parsing helpers as the date/time verdict.
- **Eventbrite series** — fetch the series detail or
  `https://www.eventbrite.sg/api/v3/destination/events/?event_ids={source_id}` to
  get all sessions. `recurrenceDescription` may also list explicit dates.
- **Meetup** — JSON-LD `subEvent[]` if present; otherwise the visible "Upcoming
  events" list on the group page.
- **OnePA / GBTB / SportHub / NParks** — visible schedule blocks on the detail page
  (e.g. "Every Wednesday from 1 May to 31 Aug, excluding 1 May").
- **VisitSG / NLB / NatGallery / Sentosa / Esplanade / Mandai / ActiveSG** —
  JSON-LD `subEvent[]`, recurring schedule prose, or visible date list.

Build the source-side set: `expectedSessions = [{date, start_time?, end_time?}, ...]`.
Build the DB-side set from `occByEvent[event_id]`. Compare:

- All DB dates ⊆ source dates AND all source dates ⊆ DB dates AND for matching
  dates `start_time`/`end_time` agree within ±30 min → `occurrence_correct`.
- |DB| < |source| (DB missing future sessions) → `occurrence_missing`. Note in
  detail how many sessions are missing and when they fall.
- |DB| > |source| (DB has dates the source no longer lists) → `occurrence_extra`.
- Dates align but at least one session has start_time off by > 30 min →
  `occurrence_wrong_time`.
- Source page only says "every Saturday" with no end and DB has 0–2 sessions →
  `occurrence_missing` (project ~8 weeks of sessions as the expected window).
- Source page only says "every Saturday" with no end and DB has ~8 sessions in the
  right cadence → `occurrence_correct`.
- Source page does not list explicit per-session dates and the cadence cannot be
  inferred → `occurrence_unverifiable`.
- Fetch failed → `occurrence_unverifiable` (it shares the date/time fetch — if that
  one failed the verdict is already `skipped_datetime_wrong`).

Occurrence classification (one of):
- `occurrence_correct`
- `occurrence_missing`
- `occurrence_extra`
- `occurrence_wrong_time`
- `occurrence_empty`
- `occurrence_unverifiable`
- `not_recurring`
- `skipped_datetime_wrong`

---

**Price helpers must come from `_price-base.ts`** (roadmap I3 + I5 —
`docs/audits/event/2026-06-21-improvement-roadmap.md`):

The audit verifier and the per-source scraper handlers MUST share the
same fee-context noise filter, free-admission vocabulary, and JSON-LD
offers parser. The shared module lives at
`apps/scraper/src/lib/handlers/_price-base.ts` and exports:

- `FEE_CONTEXT_RE` — deposit / booking-fee / service-fee / voucher /
  spend $ / minimum-spend / opening-special noise. Use via
  `hasFeeContextBefore(text, matchIndex, windowChars=40)` which stops at
  the nearest sentence boundary so a prior-sentence fee mention does NOT
  contaminate a next-sentence price.
- `FREE_ADMISSION_RE` — verb-anchored free phrases only ("free
  admission", "complimentary entry", "no charge", "no ticket required",
  "FOC"). Does NOT match bare `\bfree\b` — "feel free", "free shipping",
  "free membership sign up", "Free Programmes" nav text all must NOT
  trip the detector.
- `extractJsonLdOffers(html)` — Event.offers / AggregateOffer parser
  returning `{min, max, currency, isFree}`.

**Mandate:** verifier price/free helpers MUST import from
`apps/scraper/src/lib/handlers/_price-base.ts` — never re-implement
inline. Scraper handlers MUST also use this module to keep the two
sides aligned. Adding a new noise phrase or free marker = ADD it here
(per the CLAUDE.md "ADD-only by default" rule); the verifier and every
handler then pick it up for free.

Why this matters: the 2026-06-21 P1a finding flagged 20 sportshub
events as `price_wrong` because the verifier didn't have the scraper's
"non-refundable fee" skip. Every such drift between scraper and
verifier turns into audit-side false positives that the reviewer has
to triage. Importing from the shared module makes that drift
impossible by construction.

**Per-source price strategy** (reuse the helpers in
`apps/scraper/scripts/audit-prices.ts` — do NOT re-implement):

- **Eventbrite** — `extractEventbrite()`: prefers the per-event API
  (`https://www.eventbriteapi.com/v3/events/{source_id}/?expand=ticket_availability`,
  `Authorization: Bearer ${EVENTBRITE_API_KEY}`) which returns
  `ticket_availability.minimum_ticket_price` / `maximum_ticket_price`. HTML JSON-LD
  fallback if the API key is missing or the call fails.
- **Meetup** — `extractMeetup()`: JSON-LD offers first, then `feeSettings` inline JSON.
- **SISTIC** — for price, use the detail API's `tickets[].price` (the static HTML reader
  in `extractSistic()` does NOT see the SPA-rendered prices and will return UNKNOWN —
  expected, see prices-2026-04-29 audit notes). Take min/max across all tickets.
- **OnePA** — fetch source_url and look for inline `"minPrice":N,"maxPrice":N` JSON.
  This is the canonical price; the list API returns 0 for everything. Static HTML
  often returns UNKNOWN — accept that classification when the inline JSON is absent.
- **NatGallery** — `extractNatGallery()`: parses the visible "Ticket Information:" block.
- **NParks** — `extractNparks()`: reads the first `event-card-type-cost` pill.
- **GBTB / SportHub / VisitSG / NLB / Mandai / Sentosa / Esplanade / ActiveSG** —
  `extractGeneric()` → `extractGenericFromHtml()`: JSON-LD `offers` first, then
  `<meta product:price:amount>`, then context-anchored "$X" / "S$X" matches in body
  text (skipping noise phrases like "minimum spending of $50").

Price classification:
- `price_correct` — DB equals observed within ±1 SGD on both min/max AND `is_free` agrees
- `price_missing` — DB price_min/max null; source has a numeric price
- `price_wrong` — both have prices but differ beyond ±1 SGD
- `is_free_mismatch` — `is_free` flag disagrees with source
- `price_unverifiable` — observed null, no free signal, fetch_failed, or SPA shell

When `is_free` is `true` in DB AND source page has no $ AND no free signal AND
both DB price fields are null → classify as `price_correct` (both agree there is no fee).
This matches the existing `audit-prices.ts` `classify()` rule.

> **Critical: never label `price_unverifiable` when ANY signal was observed.**
> The 2026-05-02 audit had 173 events the verifier saw a "Free" pill / ticket-block /
> EB API `min=0 max=0 free=true` for, but classified as `price_unverifiable`.
> ~~Half were real `is_free_mismatch` scraper bugs~~ that got hidden in the
> unverifiable bucket. The remainder were `price_correct` mislabeled.
>
> Decision tree the verifier MUST follow:
> 1. Did the source page emit a "Free" signal (pill, ticket-block, free-text, EB API `free=true`, etc.)?
>    - YES → DB `is_free=true` ⇒ `price_correct` (both agree free)
>    - YES → DB `is_free=false` ⇒ `is_free_mismatch` (DB wrong)
>    - **NEVER** `price_unverifiable` when a Free signal was found.
> 2. Did the source page emit a numeric price?
>    - YES + DB has price → compare ±1 SGD (`price_correct`/`price_wrong`)
>    - YES + DB price null → `price_missing`
>    - NEVER `price_unverifiable` when a numeric price was found.
> 3. ONLY when the page returned a SPA shell, fetch failed, or had absolutely no
>    price-related text/markup → `price_unverifiable`.

---

**Category verdict** — judge the stored `category[]` using:
- The event title (primary signal)
- The event description (secondary; may be null)
- `is_free` / `price_min` / `price_max` for the `free` flag
- Any extra context discovered while fetching the source URL (e.g. the source page
  reveals the event is actually a comedy show, not a generic "others")

Common-sense rules:
- "Stretch Band Workout" → sports, not music
- "Comedy Show" → music or arts, not others
- "Book Club" → arts, not others
- `free` is correct only if the event is genuinely free (`is_free=true` AND/OR both
  `price_min` and `price_max` are null AND no source-side price signal)
- `others` is acceptable for genuinely uncategorizable events (networking, social
  meetups, flea markets) — do NOT flag those
- DO flag clear errors (paid event tagged `free`; comedy tagged `others`; tai chi
  tagged `others`; sistic/sportshub event with only `arts` when it's clearly music)
- Don't flag minor multi-tag ambiguity (a dance fitness class as both `sports` and
  `arts` is fine)

**Source-aware defaults — do NOT flag the following:**

The scraper applies source-aware category defaults (see `apps/scraper/src/lib/categorize.ts` —
e.g. natgallery/esplanade/sistic events default to `arts`, sportshub/kallang to `sports`,
mandai to `family`). Past audits over-flagged these because the audit's title-keyword
heuristic is naïve (e.g. "Curator Tour" matched a generic "tour"→music keyword and
flagged `arts → music` for 90 NatGallery events that were correctly `arts`). To avoid
drowning the report in noise:

- **NatGallery / Esplanade / SISTIC art venues** — `arts` is virtually always correct
  for their guided tours, exhibitions, talks, panels, gallery openings, art jams,
  curator walks. Do NOT suggest `music` for these unless the title literally says
  "concert", "live music", "DJ", "symphony", "orchestra", or names a musician.
- **NatGallery festivals tagged `["arts"]`** — accept; these are art festivals.
- **SportsHub / The Kallang sporting events tagged `["sports"]`** — accept even
  when the title contains words like "music night" or "concert" (those are typically
  half-time entertainment, not the main billing).
- **Mandai exhibits and animal experiences** — `family` is correct; do not suggest
  `music` for "Songbird Discovery" / "Pango-pup" / "Capy Celebration" types just
  because a song or animal name matches a music keyword.
- **Meetup networking / language exchange / boardgame nights / dating / casual
  social meetups** — `others` is the right home; do NOT flag stored `["others"]`
  as `category_missing` and demand `workshops`/`arts`. The 46 false positives in
  the 2026-05-01 audit were almost all from this overreach. Only flag a meetup
  event when the title clearly maps to a specific bucket (e.g. "Spec Coding
  Workshop", "Volleyball Clinic", "Toastmasters Public Speaking" → workshops;
  music gigs → music).

When in doubt, prefer `category_correct` over speculative `category_wrong`. False
positives waste reviewer time and obscure the real misses.

Category classification:
- `category_correct` — stored array is acceptable
- `category_wrong` — stored array has a clearly wrong tag, or is missing one
- `category_missing` — stored array is just `["others"]` but a specific category fits
- `category_wrong_free` — `free` tag is wrong (paid event tagged free, or vice-versa)

Note: when the price verdict is `price_missing` / `is_free_mismatch`, the category
verdict for `free` should reflect the SOURCE truth, not the DB truth (otherwise both
verdicts will drift the same way). Use the observed price to judge the `free` tag.

---

**Rate limiting and transient-failure handling:**

Phase-2 agents fan out hundreds of HTTP requests to the same set of domains. To
keep individual sources happy and minimise spurious `unverifiable` verdicts:

- **Throttle per domain:** group events by `URL.host`. Process in batches of 10
  per host with `await sleep(2000)` between batches. Never exceed **1 req/sec
  per host**. (Cross-host concurrency is fine — fetch eventbrite + meetup +
  sistic pages in parallel.)
- **Reuse fetched HTML:** one event = one fetch. Run all four extractors
  (date / occurrence / category / price) over the same HTML/JSON response.
  Re-fetching the same URL for each extractor is the #1 cause of self-induced
  rate limits.
- **Set User-Agent:** include a real-browser UA string. Bare `node-fetch` UA
  triggers WAF on several domains (notably `meetup.com`, `eventbrite.com`).
- **On 429 / 503 / connection-reset (transient):** mark `unverifiable` for now.
  Do NOT retry inline — Phase 4 owns retries with longer cool-downs (`sleep 5`
  to `sleep 15`). Inline retry inside Phase 2 amplifies the rate-limit storm.
- **On 403 with Cloudflare body / `cf-mitigated` header:** mark
  `permanently_unverifiable` immediately. Retrying from the same IP fails
  identically. The scraper itself uses different paths (GraphQL / detail APIs
  with auth) — the audit failure is audit-side, not a scraper bug.
- **On HTML / SPA shell with no schema-org Event:** mark `unverifiable`.
  Phase 4's retry plan has source-specific fallbacks (SISTIC detail API,
  Eventbrite destination API, JSON-LD `subEvent[]` deeper scan).

---

**Output:**
Write one combined JSON to `tmp/audit-result-AGENT_ID.json` (use
`PATHS.agentResult(AGENT_ID)` from `./audit-paths.js`):

```json
{
  "agent_id": AGENT_ID,
  "sources": SOURCES_JSON_ARRAY,
  "completed_at": "<ISO timestamp>",
  "total_checked": <number>,
  "datetime": {
    "correct": <number>,
    "wrong": <number>,
    "unverifiable": <number>
  },
  "occurrence": {
    "recurring_total": <number>,
    "correct": <number>,
    "missing": <number>,
    "extra": <number>,
    "wrong_time": <number>,
    "empty": <number>,
    "unverifiable": <number>,
    "skipped_datetime_wrong": <number>
  },
  "category": {
    "correct": <number>,
    "wrong": <number>
  },
  "price": {
    "correct": <number>,
    "missing": <number>,
    "wrong": <number>,
    "is_free_mismatch": <number>,
    "unverifiable": <number>
  },
  "results": [
    {
      "event_id": "<uuid>",
      "title": "<title>",
      "source": "<source>",
      "source_url": "<url>",

      "stored_start": "<ISO>",
      "stored_end": "<ISO or null>",
      "actual_start": "<ISO or null>",
      "actual_end": "<ISO or null>",
      "datetime_issue": "correct|wrong_date|wrong_year_off_by_one|wrong_time|wrong_end_time|unverifiable|no_source_url|fetch_failed",
      "datetime_detail": "<explanation, or null if correct>",

      "is_recurring": <boolean>,
      "stored_occurrences": [{ "date": "YYYY-MM-DD", "start_time": "HH:MM:SS|null", "end_time": "HH:MM:SS|null" }],
      "actual_occurrences": [{ "date": "YYYY-MM-DD", "start_time": "HH:MM:SS|null", "end_time": "HH:MM:SS|null" }],
      "occurrence_issue": "occurrence_correct|occurrence_missing|occurrence_extra|occurrence_wrong_time|occurrence_empty|occurrence_unverifiable|not_recurring|skipped_datetime_wrong",
      "occurrence_detail": "<short note (e.g. 'DB has 4 sessions, source lists 12'), or null if correct/not_recurring>",

      "current_category": ["..."],
      "suggested_category": ["..."],
      "category_issue": "category_correct|category_wrong|category_missing|category_wrong_free",
      "category_reason": "<brief explanation, or null if correct>",

      "stored_price_min": <number|null>,
      "stored_price_max": <number|null>,
      "stored_currency": "<SGD|null>",
      "stored_is_free": <boolean>,
      "actual_price_min": <number|null>,
      "actual_price_max": <number|null>,
      "actual_currency": "<currency code|null>",
      "actual_is_free": <boolean|null>,
      "price_issue": "price_correct|price_missing|price_wrong|is_free_mismatch|price_unverifiable",
      "price_detail": "<short note from extractor, or null if correct>"
    }
  ]
}
```

Process ALL assigned events — no sampling, no caps. Every event must appear once in
`results` with `datetime_issue`, `occurrence_issue`, `category_issue`, AND
`price_issue` fields. For non-recurring events, `occurrence_issue` is
`"not_recurring"` and `stored_occurrences` / `actual_occurrences` are empty arrays.

**MANDATORY self-check before signing off.** A recurring agent failure mode is:
"agent kicks off the script in the background, then exits before the script
finishes" — the result file never gets written, or gets written with 0 records,
and the orchestrator has to re-run the script manually. To prevent this:

1. Run the script in the **foreground** (do not use a background flag). The
   agent must not exit until the tsx process finishes.
2. Before responding "done", verify the output file exists and has all
   assigned records:
   ```ts
   const out = JSON.parse(readFileSync(PATHS.agentResult(AGENT_ID), 'utf8'));
   if (out.total_checked !== EXPECTED_COUNT) throw new Error(`expected ${EXPECTED_COUNT}, got ${out.total_checked}`);
   ```
3. End the response with a single line proving the file was written:
   `✓ wrote tmp/audit-result-<AGENT_ID>.json (N events)`. If you can't write
   this line truthfully, you have NOT finished — keep working.
````

### Phase 3: Merge + Coverage Check

After all subagents finish, run the committed merge script. It reads every
`tmp/audit-result-*.json` (excluding the retry file) plus `tmp/audit.db`,
resolves the canonical `source` and `source_url` per event from the DB (some
agents mis-set these), tolerates both wrapped (`{results:[...]}`) and bare-array
result files, and prints any events still missing per source:

```bash
cd apps/scraper && pnpm tsx scripts/merge-audit-results.ts
# writes tmp/audit-merged.json + logs Total/Checked/Unchecked counts
```

If `Unchecked > 0`, spawn additional agents for the missing IDs before continuing.

### Phase 4: Retry Unverifiable (date/time + occurrences + price)

Events whose `datetime_issue` is `unverifiable` / `fetch_failed`, whose
`occurrence_issue` is `occurrence_unverifiable` / `occurrence_empty`, OR whose
`price_issue` is `price_unverifiable` get **one** retry pass with alternative
strategies. The committed pipeline reuses the same Phase-4 logic on every audit
run — the retry agent's script template is in this skill (Phase 4 prompt below)
and the merge step is `merge-retry.ts`.

#### Single-round comprehensive retry (canonical path, prefer this)

Run **`apps/scraper/scripts/agent-retry-comprehensive.ts`** as the default
Phase-4 step. It subsumes the five specialized agents (`agent-retry`,
`agent-retry-cdp`, `agent-retry-cdp-deep`, `agent-retry-cdp-natgallery-visitsg`,
`agent-sistic-recheck`) into one script that resolves every
`permanently_unverifiable` / `occurrence_empty` candidate in a single pass:

**Prefer 3-shard parallel execution** when the candidate count is >150 — the script supports `RETRY_SLICE_INDEX` / `RETRY_SLICE_TOTAL` / `RETRY_OUTPUT_PATH` env vars. Single-process wall time at ~10s/candidate × 600+ candidates = 20+ min; 3 shards in parallel finish in ~7 min (CDP proxy can multiplex across tabs; each shard opens/closes its own tabs).

```bash
cd apps/scraper

# Option A — 3 parallel shards (recommended for ≥150 candidates):
RETRY_SLICE_INDEX=0 RETRY_SLICE_TOTAL=3 RETRY_OUTPUT_PATH=../../tmp/audit-result-retry-0.json \
  pnpm tsx --env-file=../../.env.audit scripts/agent-retry-comprehensive.ts > /tmp/retry-0.log 2>&1 &
RETRY_SLICE_INDEX=1 RETRY_SLICE_TOTAL=3 RETRY_OUTPUT_PATH=../../tmp/audit-result-retry-1.json \
  pnpm tsx --env-file=../../.env.audit scripts/agent-retry-comprehensive.ts > /tmp/retry-1.log 2>&1 &
RETRY_SLICE_INDEX=2 RETRY_SLICE_TOTAL=3 RETRY_OUTPUT_PATH=../../tmp/audit-result-retry-2.json \
  pnpm tsx --env-file=../../.env.audit scripts/agent-retry-comprehensive.ts > /tmp/retry-2.log 2>&1 &
wait
# Merge the three shard outputs into the single tmp/audit-result-retry.json that merge-retry.ts expects:
jq -s '{agent_id:"retry-merged", results: (map(.results) | add)}' \
  ../../tmp/audit-result-retry-0.json \
  ../../tmp/audit-result-retry-1.json \
  ../../tmp/audit-result-retry-2.json > ../../tmp/audit-result-retry.json
pnpm tsx scripts/merge-retry.ts

# Option B — single-process (small candidate counts, < 150):
pnpm tsx --env-file=../../.env.audit scripts/agent-retry-comprehensive.ts
pnpm tsx scripts/merge-retry.ts
```

Pipeline inside the script:

1. **Skip-list** — facebook / instagram / tiktok / youtube + STB media-release
   → `permanently_unverifiable` immediately, no probe.
2. **Per-source dispatch:**
   - `sistic` → `cms.sistic.com.sg/sistic/docroot/api/event-detail` (no CDP)
   - `eventbrite` → per-event API with `EVENTBRITE_API_KEY` (no CDP)
   - `meetup` → Cloudflare-blocked, immediately `permanently_unverifiable`
   - all others → CDP probe via `http://localhost:3456` proxy (5s + 4×2s
     hydration) → JSON-LD scan + body-text festival range scanner +
     daily/ongoing marker + tier-anchored body $X price extraction.
3. **Universal classifier ladder** (apply in order, first match wins):
   - dt: JSON-LD startDate match → range covers DB+today → subEvent[] match
     → festival range scan → daily/ongoing+within-90d → API field match
     → otherwise `permanently_unverifiable`.
   - px: JSON-LD offers match → `price=0` ⇒ free signal → body $X anchored
     match → DB free=true + no signals (Meetup convention) → otherwise
     `permanently_unverifiable`.
   - occurrence: keep `occurrence_empty` for recurring (critical, never
     upgrade).
4. **Output** to `tmp/audit-result-retry.json` (consumed by `merge-retry.ts`).

Override the run-date (for replay against historical
`tmp/audit-merged.json`) via `AUDIT_TODAY=YYYY-MM-DD`.

**Why single-round is the default now:** prior audits iterated 4–5 retry
rounds (Phase 4, 4b, 4c, 4d, 4e, 4f) because each round discovered a new
failure pattern that the previous rounds didn't handle. The comprehensive
agent bakes ALL the discovered strategies (placeholder JSON-LD, festival
ranges, daily markers, venue allow-list, SISTIC API, Eventbrite API,
skip-list, etc.) into one script — the next audit doesn't have to
rediscover them.

**Specialized agents kept as fallbacks:** the five tracked agents
(`agent-retry.ts`, `agent-retry-cdp.ts`, `agent-retry-cdp-deep.ts`,
`agent-retry-cdp-natgallery-visitsg.ts`, `agent-sistic-recheck.ts`) remain
in `apps/scraper/scripts/` as reference implementations. Use them when
the comprehensive agent doesn't cover a new failure pattern — copy the
relevant logic into `agent-retry-comprehensive.ts` so the next audit
benefits.

#### Legacy multi-round flow (for reference)

**Cool-down before retry batch starts:** wait 60s after Phase 2 ends before
issuing any retry fetches. Most "rate-limit"-class `unverifiable` (429/503/
connection-reset) clear within that window. This is more effective than
per-request `sleep 5` and applied uniformly by the retry agent.

> **Critical: NEVER synthesize observed values.** The 2026-05-02 retry pass had
> to be rolled back because the retry agent, when it fetched a page and found
> no date, fell back to writing `actual_start = today's date` and then flagged
> the DB value as `wrong_date`. This produced 161 false-positive `wrong_date`
> verdicts (24 gbtb + 50 onepa + others all stamped with the same SGT
> "today" timestamp) that contaminated `audit-merged.json` after merge.
>
> Retry rule: if the retry strategy did not OBSERVE a concrete date / price /
> session, leave the verdict as `unverifiable` (or upgrade to
> `permanently_unverifiable`). Do NOT fill `actual_start` / `actual_price_*`
> with placeholder values like "today", `null`, `0`, or any synthesized data.
> If the retry truly resolved the case, only then update both the verdict AND
> the `actual_*` fields with the observed value.

**Retry strategies by failure mode** (apply in order; first match wins):

1. **`fetch_failed` due to 429 / 503 / ECONNRESET / ETIMEDOUT** — retry the same
   URL with `sleep 5` between requests, max 2 attempts. If still failing, mark
   `permanently_unverifiable`.
2. **SISTIC** (CSR shell — first pass returned `unverifiable` from HTML): skip
   WebFetch, fetch the detail API
   (`https://cms.sistic.com.sg/sistic/docroot/api/event-detail?client=1&code={alias}`)
   and parse `event_date_notes` for date/time + the EXPLICIT/RECURRING/GROUPED
   session list for occurrences + `tickets[].price` for price.
3. **No date on page** — re-fetch and look for `<script type="application/ld+json">`,
   `<meta property="og:*">`, `<time datetime="...">`, any `subEvent[]` array.
4. **Eventbrite "Multiple dates"** — check `raw_date_text` in DB OR call
   `https://www.eventbrite.sg/api/v3/destination/events/?event_ids={id}` —
   the response also enumerates the full session list for the occurrence verdict.
5. **Eventbrite `price_unverifiable`** — refetch via `extractEventbrite()` with the
   API key to recover `ticket_availability` (search-API responses often drop it).
6. **`occurrence_empty` for recurring** — re-confirm `is_recurring=true` against
   the source page. If the source clearly is recurring, the occurrence-generation
   step in the scraper failed — keep `occurrence_empty` and log as critical.
7. **Instagram / social URLs** — mark `permanently_unverifiable` immediately, no retry.
8. **Cloudflare-blocked domains** (`meetup.com`, sometimes `eventbrite.com`) — if
   the first fetch returned 403/503 with a Cloudflare challenge body or
   `cf-mitigated` header, retrying from the same IP fails identically. Mark
   `permanently_unverifiable` immediately. The scrapers use GraphQL / authed
   APIs, NOT HTML, so the audit-side failure is not a scraper bug.
9. **Redirect / empty body** — retry with `timeout = 30s` (vs Phase 2's 10s).

Use the committed helper to surface the candidate list:

```bash
cd apps/scraper && pnpm tsx scripts/list-retry-candidates.ts
# writes tmp/audit-retry-candidates.json + logs counts per (datetime/occurrence/price)
# bucket plus a per-source breakdown — feed this into the retry agent's prompt.
```

Spawn a single retry agent (its script lives at `apps/scraper/scripts/agent-retry.ts`,
gitignored). It writes `tmp/audit-result-retry.json` (must be a wrapped
object `{ agent_id, results: [...] }` for the merger to find it). Use
`PATHS.retryResult` from `./audit-paths.js` for the output path.

Merge the retry results into `tmp/audit-merged.json`:

```bash
cd apps/scraper && pnpm tsx scripts/merge-retry.ts
# overrides datetime_issue/occurrence_issue/price_issue per event when the retry
# resolved it, and logs upgrade counts.
```

Events still failing become `permanently_unverifiable` for date/time, occurrences,
and/or price.

Category verdicts do not need a retry pass (no fetching dependency).

#### Phase 4b: web-access CDP fallback for source-side reach issues

After the static-HTTP retry above completes, a non-trivial slice of events
remain `permanently_unverifiable` because the source page **cannot be reached
by curl/fetch alone** — not because the source has no data, but because:

- **Cloudflare 403/503** on `meetup.com` (the first-pass retry marks these
  permanent under rule 8, but a real Chrome with cookies + JS challenge
  resolution gets through immediately).
- **SPA shells with no static HTML** (sistic ArtScience pages render prices
  client-side via React; static `extractSistic()` returns UNKNOWN).
- **Cloudfront / WAF on venue subdomains** that pattern-match scripted UAs.

The user's local Chrome has legitimate cookies, fingerprint, and a real JS
runtime — running the eval **inside** that browser bypasses every reach
issue above. The `web-access` skill exposes a CDP proxy on
`http://localhost:3456` that does exactly this. Use it as the LAST retry pass
before signing off.

**Pre-check** (must succeed before running):

```bash
node "${CLAUDE_SKILL_DIR}/scripts/check-deps.mjs"
# expects: node ok / chrome ok (port 9222) / proxy ready
```

Surface to the user the **standard skill warning** before kicking off a
CDP run: "部分站点对浏览器自动化操作检测严格，存在账号封禁风险。已内置防护
措施但无法完全避免，继续操作即视为接受。"

**What's worth retrying via CDP** (and what isn't):

| Class | Worth CDP retry? | Why |
| ----- | ---------------- | --- |
| meetup price (Cloudflare-blocked) | ✅ huge win | CDP gets full JSON-LD; `is_free=true` + no `$` body text → `price_correct` (absence-of-price = free) |
| meetup datetime (Cloudflare-blocked) | ✅ huge win | JSON-LD `startDate`/`endDate` present once Cloudflare resolves |
| sistic price on SPA-only pages | ✅ partial | Hydrated DOM has `S$X — S$Y` body text; extract min/max |
| sistic datetime on "Daily" attractions | ❌ skip | Page itself says "Daily" with no concrete next session — genuinely unverifiable |
| natgallery placeholder JSON-LD ranges | ❌ skip | Source itself emits `endDate: 3000-…` placeholder — CDP sees the same |
| visitsg social/ticketing URLs (instagram, ticketmaster, livenation, facebook) | ❌ skip | These pages are non-event UIs; CDP can't synthesize a date |
| Eventbrite events that 401'd in API | ❌ skip | The event was deleted or unpublished — page renders "Something went wrong" |
| nlb.libcal.com transient HTTP 400 | ❌ skip | Already a transient that retried in Phase 4 — usually a deleted event |

**Probe pattern** (build per agent retry — script lives at
`apps/scraper/scripts/agent-retry-cdp.ts`, gitignored):

1. **Open** a background tab via `curl -s "http://localhost:3456/new?url={cleanUrl}"`
   — strip `utm_*` and `aff` params; keep the rest. Returns `{targetId}`.
2. **Wait + poll** for hydration. Initial buffer 2.5s, then up to 4 re-evals
   spaced 1.5s apart. Exit early when JSON-LD `startDate` OR JSON-LD `offers`
   OR a "Free admission" body match appears. Total budget ≈ 8-9s/page.
3. **Eval** an in-page extractor (POST body = JS expression) that returns a
   single JSON-stringified object with: `startDate`, `endDate`, `offers
   {min,max,currency,isFree}`, `bodyDates[]` (labelled "Date:/When:" prose),
   `bodyPrices[]` (matched `S$X` / `From SGD` / "Free admission" strings),
   `rawTitle`. Aggregate `numericPrices.min/max` into `offers` when JSON-LD
   has no offers but the body has `S$XX`.
4. **Close** the tab via `curl /close?target={targetId}` — the proxy keeps
   running but the tab is gone. The user's own tabs MUST NOT be touched.
5. **Throttle** ≥ 2.5s between probes regardless of host. Cross-host
   parallelism is fine but most retry pools are single-host (meetup or
   sistic).

**Implementation gotchas — don't repeat these:**

- **Regex escaping in eval body.** The proxy `/eval` endpoint takes the JS
  source as a raw HTTP body. Inside a TS template literal, `\\s` becomes
  `\s` after substitution — usually fine, but **never** mix `\$` with `\\$`.
  Use `[$]` (character class) for the dollar sign instead — it has zero
  escape ambiguity. Same for en-dashes: `[-–]` works whether the
  body is sent as text/plain or form-encoded.
- **Don't classify `price_unverifiable` when CDP succeeded.** When the page
  loads, no offers in JSON-LD, no `$` in body, AND DB has `is_free=true` +
  `price_min/max=null` — that's `price_correct` (both agree there is no
  fee). This is the "Meetup convention": the platform's free-tier doesn't
  display a "Free" badge, absence of fee = free. Rejecting these as
  `price_unverifiable` masks the real coverage win.
- **Do not write `actual_*` placeholder values when CDP gave nothing.** The
  same SKILL Phase-4 rule applies — if no JSON-LD startDate AND no body
  date, leave verdict at `permanently_unverifiable` and `actual_start =
  null`. Synthesizing today's date or `null` would corrupt the merge.
- **Set `Content-Type: text/plain`** on the eval POST. Node's `fetch`
  default is fine, but being explicit avoids the proxy ever inferring
  form-urlencoded.

**Verdict tally** beyond just `dt+=correct` and `px+=correct`. Most CDP
upgrades are `price_correct` (62 in the 2026-05-03 run) but `price_missing`
(DB null + page has number) and `is_free_mismatch` are also valid upgrades
that move the event out of `permanently_unverifiable`. Log the full
`verdict_counts` map at end-of-run so re-runs can see what moved where.

Run + merge:

```bash
cd apps/scraper && pnpm tsx --env-file=../../.env.audit scripts/agent-retry-cdp.ts
# writes tmp/audit-result-retry-cdp.json
# Then merge into audit-merged.json (one of two ways):
#   a) Swap-rename: cp retry.json retry.json.bak; cp retry-cdp.json retry.json;
#      pnpm tsx scripts/merge-retry.ts; restore the bak. (Quick & one-shot.)
#   b) Bespoke merge: read retry-cdp.json, override only when verdict !=
#      permanently_unverifiable, write merged.json. Cleaner long-term.
```

After CDP retry, the report's `## Confirmed Unverifiable Events` section
should drop sharply. The 2026-05-03 audit went from 215 → 153 price
unverifiables (62-event meetup wedge fully resolved).

#### Phase 4c: deep CDP probe — last-mile date verification

After Phase-4b's first CDP pass, a small residual of events stays
`permanently_unverifiable` because the simple "JSON-LD Event.startDate
match DB" check misses several legitimate event-page shapes. The 2026-05-03
audit had 22 such residuals; a deeper probe rescued 16 of them, leaving
only 6 truly source-side ambiguous (deleted events, social URLs, postponed
exhibition). The strategies below — applied **in order, first-match wins**
— are the ones that worked. Implement them via
`apps/scraper/scripts/agent-retry-cdp-deep.ts` (gitignored throwaway).

##### Why the simple Phase-4b check misses these

The Phase-4b classifier only marks `correct` when JSON-LD has a concrete
`startDate` AND `endDate − startDate < 365 days`. That rejects:

- Long-running exhibitions (`startDate: 2025-01-17`, `endDate: 2027-12-31`) —
  but DB legitimately stores the **opening date** (`2025-01-17`).
- "Open ongoing" attractions (`endDate: 3000-05-26`) — same as above plus
  more aggressive placeholder.
- Festival pages whose JSON-LD lacks Event entirely but body text has the
  range (e.g. `"30 Apr – 3 May 2026"`).
- Multi-city tours where JSON-LD startDate is the **first city** and DB has
  the SG-specific date.
- SISTIC SPA pages where JSON-LD never appears in the rendered DOM but the
  detail API has the schedule.
- Calendar-style venue pages that show **other** events' dates inline,
  hiding the true event date in a `name + "Opening Hours"` block.

##### Strategies (apply in order, accept on first match)

For each remaining `permanently_unverifiable` event, run a single CDP probe
that captures all of: `jsonldEvents[]`, `jsonldSubEvents[]`, `inlineDates[]`
(every "DD Mon YYYY" on the page), `monthYearOnly[]`, `labelMatches[]`
(`When:/Date:/Schedule:/Period:`), `dateRanges[]` (regex below), and
`dailyMarkers[]` (`/\b(Daily|Open daily|Ongoing|Always (running|on))\b/`).
Then test:

1. **JSON-LD startDate matches DB** — even when endDate is a placeholder
   (`>365d span` or `year>=2099`). For long-running exhibitions, the start
   moment IS concrete — the placeholder endDate just means "ongoing", not
   "we don't know when it started". Resolved 8 NatGallery exhibitions
   (FRAMED / OUTBOUND / GLISTEN / Singapore Stories / DBS Highlights /
   Building Highlights / Highlights of the Gallery / How to Art).
2. **JSON-LD range covers DB AND today** — `startDate ≤ db ≤ endDate AND
   startDate ≤ today ≤ endDate`. The event is genuinely running right now;
   the scraper anchored DB on "today". Resolved BTS World Tour Singapore.
3. **JSON-LD `subEvent[]` session matches DB** — for series events whose
   parent has placeholder dates but children have concrete sessions.
4. **Festival date range scanner** — full-text regex
   `/(<weekday>,\s+)?<day>\s+<mon>(<year>)?\s*[-–—to]\s*(<weekday>,\s+)?<day>\s+<mon>\s+<year>/i`
   captures: `"30 Apr – 3 May 2026"` (start year omitted, inherit from end),
   `"7 May to 7 June 2026"`, `"Fri, 21 Aug - Sun, 27 Sep 2026"`. Match if DB
   equals the range start, the range end, OR falls within
   `[start, end]`. Resolved Esplanade Tapestry, Cultural Extravaganza,
   Lilytopia.
5. **SISTIC detail-API fallback** for SPA pages — query
   `https://cms.sistic.com.sg/sistic/docroot/api/event-detail?client=1&code={alias}`
   directly. Match in priority order:
     - DB == `start_date` (long-running attractions / multi-day series open
       on `start_date`)
     - DB ∈ `[start_date, end_date]` (recurring schedule)
     - DB == first session in `event_date` (e.g.
       `"Fri, 10 July, 7.30pmSat, 11 July, 4pmSun, 12 July, 4pm"` → first
       parsable date)
     - `event_date` matches `/daily|ongoing/i` AND DB within ±90 days of today
       (today-anchored attraction; the API's `start_date`/`end_date` may be
       stale because SISTIC keeps the page live past the announced end).
   Resolved 4 SISTIC events (Speedboat / Gil Shaham / SSO Chamber /
   asmfb2026).
6. **`Daily` / `Ongoing` body marker + DB ≤ 90 days off today** — when no
   JSON-LD but the body text has `"Daily"` / `"Ongoing"` AND there's no
   negative marker (`/postponed|cancell?ed|concluded|ended\s+on/i` in
   labels). Genuine current-running attraction. Resolved asmfb2026 via this
   path.

##### Conservative verdict rules — only `correct` or `permanently_unverifiable`

For Phase-4c retries, **never emit `wrong_date` / `wrong_time`** based on
body-text-only signals. The 2026-05-03 audit's first attempt mis-flagged 4
visitsg events as `wrong_date` because the page showed festival sessions
that didn't include the DB's opening-day date. The user's audit feedback
was unambiguous: "for visitsg wrong_date cases the DB is correct, the audit
is wrong". Reasoning: festival/exhibit pages display *visible* sessions
(public tours, weekend programmes), not necessarily the canonical opening
date the scraper stored. Body-text dates are evidence of concurrent
activity, NOT evidence the DB is wrong.

Therefore the deep probe's classifier returns either:
- `correct` + `actual_start` set to the matched date, OR
- `permanently_unverifiable` + `actual_start = null` + a note listing
  every date seen on the page, for manual triage.

JSON-LD `Event.startDate` (with explicit timezone, non-placeholder) is the
ONLY signal trusted enough to flip a verdict to `wrong_*`. Even then,
prefer surfacing the match as `correct` first via strategies 1–3 above
before flipping to wrong.

##### Skip lists — events to leave as `permanently_unverifiable` immediately

Don't burn proxy time on these:

- **Social URLs** — `www.facebook.com`, `www.instagram.com` host. No event
  metadata, never extractable from the URL alone.
- **STB media-release pages** — `www.stb.gov.sg/about-stb/media-publications`.
  Body text quotes the announcement date, not the event date (skill rule 3).
  Strategy 4's range scanner won't help; trust the STB list-API result.
- **Deleted events** — first-pass HTTP returned 401/404/410 (e.g. Eventbrite
  cancelled events return "Something went wrong"). Page won't recover.
- **Postponed exhibitions** where the page literally says "postponed till
  further notice" — source itself doesn't commit to a date.

##### Probe hydration tuning

Phase-4b uses 2.5s + 4×1.5s polls (~8.5s budget). Phase-4c needs longer
because:
- Cloudflare challenge on meetup is sometimes slower than the 8.5s budget
- SPA shells (sistic) need time for React hydration before JSON-LD inserts
- venue calendar pages (gbtb, natgallery) lazy-load events

Bump initial wait to 5s, polls to 4×2s (~13s budget). Exit early when ANY
of these appear: JSON-LD Event, inline date, label match, or body
length > 1500 chars.

##### Implementation gotchas (lessons learned)

- **Regex literals in CDP eval JS get mangled in HTTP body transit.** Inside
  a TS template literal, `\\$` becomes `\$` after substitution; that's
  usually fine but `\\u2013` (en-dash) sometimes survives as `–` and
  sometimes as the literal en-dash `–`. **Use `[$]` and `[-–]` character
  classes** instead of `\$` / `[\\-\\u2013]` — character classes have no
  escape ambiguity and survive both encodings.
- **Read CDP probe output before classifying.** When `dt+=0 px+=0` after
  scoring 100s of events, the bug is almost always in the classifier, not
  the probe. Add `if (i < 5) console.log(JSON.stringify(probe).slice(0,
  300))` to confirm offers/dates are populated. The 2026-05-03 first run
  silently failed because Agent E's offers extractor was using the
  fee-inclusive endpoint while the classifier expected cost-only — both
  data and classification were broken in different ways.
- **SISTIC API response shape**: the detail endpoint returns the event
  object **directly at the root** — NOT wrapped in `{data: {...}}`.
  Earlier retry agents assumed wrapping and reported "no body" 119 times.
- **`event_date_notes` may be HTML** — strip tags before regex matching
  (`text.replace(/<[^>]+>/g, " ")`).

##### Coverage summary (2026-05-03 audit)

After Phase-4 (static HTTP) + Phase-4b (CDP for meetup price) +
Phase-4c (deep CDP date), the residual `permanently_unverifiable` is:

| Source | Count | Reason |
| --- | --- | --- |
| visitsg/facebook | 1 | social URL — no metadata |
| visitsg/instagram | 2 | social URL — no metadata |
| visitsg/nationalgallery (postponed) | 1 | source says "postponed till further notice" |
| nlb.libcal.com 400 | 1 | event deleted on source |
| eventbrite.sg 401 | 1 | event deleted on source |

These 6 are **genuinely unverifiable** by any audit-side strategy and the
report should accept them. Going below 6 requires either (a) the user
manually overriding the verdict, or (b) the source publishing the event
again on a non-social URL.

### Phase 5: Unified Report

Generate the unified report via the committed script. It reads
`tmp/audit-merged.json`, groups by source, computes per-source accuracy for all
four verdicts (excluding unverifiable rows from each denominator), and writes to
`docs/audits/event/YYYY-MM-DD.md` (today's date is computed at runtime — no
hardcoded values):

```bash
cd apps/scraper && pnpm tsx scripts/generate-audit-report.ts
# logs the output path; ~700 lines of markdown depending on issue count.
```

The resulting report **MUST match the format of the canonical baseline at
`docs/audits/event/2026-05-01.md` exactly** so report-to-report diffs (via
`scripts/diff-audit-reports.ts` and visual review) line up. The format below
mirrors that baseline column-for-column. If the baseline ever changes its
structure, update this template AND `scripts/generate-audit-report.ts` together.

```markdown
# SG Today Event Audit Report — DD Mon YYYY

**Method:** `/sg-today-event-audit` skill — single-pass verification of date/time +
occurrences (for recurring events) + category + price across N parallel subagents
(Phase 2) followed by a single retry agent for unverifiable rows (Phase 4). Date/time,
occurrence, and price unverifiable events were retried with alternative methods;
category verdicts are first-pass only. Price tolerance: ±1 SGD. Occurrence time
tolerance: ±30 min. Date tolerance: 1 day for recurring events, exact otherwise.

**Total DB events:** N active (R recurring, N-R non-recurring)
**Events verified:** N/N — 100% coverage

---

## Date/Time Accuracy

| Source | DB Count | Correct | Wrong Date | Wrong Time | Unverifiable | Fetch Failed | Permanently Unverifiable | Accuracy |
| ------ | -------- | ------- | ---------- | ---------- | ------------ | ------------ | ------------------------ | -------- |

(One row per source, sorted by accuracy ascending — worst first. Last row is
**TOTAL** with bolded values across all numeric columns. Accuracy denominator
excludes `Unverifiable / Fetch Failed / Permanently Unverifiable` from the
denominator.)

### Date/Time Issues by Source

For each source with errors, a `#### {source} (N issues)` sub-section, then a
table:

| Title | Issue | DB Start | Actual Start | Detail |
| ----- | ----- | -------- | ------------ | ------ |

Title is a markdown link to `source_url` with affiliate / utm params preserved
(reuse the value from `tmp/audit-merged.json`). Issue is one of `wrong_date`,
`wrong_time`. List ALL events individually — never summarise with "N more"
(except for the very long sistic batch where the report uses `_(32 more)_`
as the LAST row of a long table). Every title MUST be a clickable link.

### Confirmed Unverifiable Events (N total)

Events that failed both the initial pass AND the retry. List per-source as
sub-sections (`#### {source} (M unverifiable)`) with title + reason + what
was tried on each attempt. Used for triaging which sources need a better
verifier (audit-side) vs better scraper (scraper-side).

---

## Occurrence Accuracy (recurring events only)

Denominator is the recurring subset whose date/time verdict is `correct`
(excludes `skipped_datetime_wrong`).

| Source | Recurring | Correct | Missing | Extra | Wrong Time | Empty | Unverifiable | Skipped (DT wrong) | Accuracy |
| ------ | --------- | ------- | ------- | ----- | ---------- | ----- | ------------ | ------------------- | -------- |

(One row per source with at least one recurring event. Sources where the
denominator is 0 (all events `skipped_datetime_wrong`) show `—` in the
Accuracy column. Last row **TOTAL** bolded.)

### Occurrence Issues

| Title | Source | Issue | DB Sessions | Actual Sessions | Detail |
| ----- | ------ | ----- | ----------- | --------------- | ------ |

For each event with an occurrence problem: title (markdown link), source,
issue type, DB session count, source session count, and detail (e.g. "DB has
26 sessions; source lists 1; extra 25 (e.g. 2026-01-18, 2026-01-25, 2026-02-01)"
or "DB has 1 sessions; source lists 7; missing 4 (e.g. 2026-05-09, 2026-05-16,
2026-05-23)"). List ALL events individually.

### Critical: occurrence_empty events (N total)

Events flagged `is_recurring=true` but with zero rows in `event_occurrences`.
These indicate occurrence-generation failures in the scraper pipeline. List
as bullets with title (markdown link), source, and the source schedule that
should have been generated.

### Suggested fixes

- **Cluster of `occurrence_missing` on one source** → `parseOccurrenceText()` cap
  is hit too early for that source's schedule format, OR the recurring schedule
  prose isn't being passed to `runOccurrenceGeneration()`. Check the source's
  scraper file in `apps/scraper/src/sources/{source}.ts`.
- **`occurrence_empty` on Eventbrite / SISTIC series** → the inline DeepSeek
  fallback didn't trigger; verify `shouldGenerateOccurrences()` returns true and
  `_pendingOccurrences` is set.
- **`occurrence_extra`** → cancelled / removed sessions are not being pruned on
  upsert. Consider deleting and regenerating occurrences when the source schedule
  changes.

---

## Category Accuracy

| Source | DB Count | Correct | Wrong | Missing | Wrong Free | Accuracy |
| ------ | -------- | ------- | ----- | ------- | ---------- | -------- |

(One row per source, sorted by accuracy ascending — worst first. Last row
**TOTAL** bolded. The four issue columns split out so the diff helper can
spot which class of mistake is moving.)

### category missing (N)

| Title | Source | Current | Suggested | Reason |
| ----- | ------ | ------- | --------- | ------ |

Events stored as `["others"]` (or `["others", "free"]`) where a specific
category fits. Suggested column is the cat list the verifier proposes.
Reason is one short line (e.g. `current=["others"] but suggested=workshops`).
List ALL events individually.

### category wrong (N)

| Title | Source | Current | Suggested | Reason |
| ----- | ------ | ------- | --------- | ------ |

Events with a specific tag that is clearly wrong. Same column spec as above.
List ALL events individually.

### category wrong free (N)

| Title | Source | Current | Suggested | Reason |
| ----- | ------ | ------- | --------- | ------ |

Events whose `free` tag disagrees with the source price (paid event tagged
free, or free event tagged paid). Same column spec.

### Suggested keyword updates

If patterns emerge (e.g. "many comedy shows tagged `others`"), suggest concrete
additions to `apps/scraper/src/lib/categorize.ts`.

---

## Price Accuracy

| Source | DB Count | Correct | Missing | Wrong | is_free Mismatch | Unverifiable | Accuracy |
| ------ | -------- | ------- | ------- | ----- | ---------------- | ------------ | -------- |

(Accuracy denominator excludes `Unverifiable` rows. One row per source,
sorted by accuracy ascending — worst first. Last row **TOTAL** bolded.)

### price missing (N)

| Title | Source | DB Price | DB is_free | Observed Price | Observed Notes |
| ----- | ------ | -------- | ---------- | -------------- | -------------- |

Events where DB has `price_min/max = null` but the source page shows a
numeric price. List ALL events individually.

### price wrong (N)

(Same column spec — when both have prices but they differ by > $1 SGD.)

### is free mismatch (N)

| Title | Source | DB is_free | Observed Price | Detail |
| ----- | ------ | ---------- | -------------- | ------ |

Events where the `is_free` flag disagrees with the source page.

### Suggested fixes

Common patterns from prior audits:
- DB_MISSING clusters → the source needs a price-extraction handler. Reference the
  per-source handlers added in commits like `8bb1d4f` (GBTB), `a1dc0f3` (NParks),
  `2f65d9a` (SportsHub), `902e83d` (Eventbrite per-event API), `c508179` (OnePA),
  `9abafc5` (NatGallery).
- IS_FREE_MISMATCH on Meetup → the per-event description scraper is missing the
  `feeSettings` block; review `lib/handlers/` and the scraper's price path.
- All-UNKNOWN sources (sistic, onepa) → expected when verifying via static HTML; the
  on-event scrapers use API/inline-JSON paths that the audit emulates.

---

## Sources with 100% Accuracy

| Source | Verified | Notes |
| ------ | -------- | ----- |

(Sources where date/time, occurrences, category, AND price all hit 100% on the verifiable subset.)

---

## Summary

- Total events: N (R recurring)
- Date/time correct: N (X%) | wrong: N | confirmed unverifiable: N
- Occurrences correct: N / R-eligible (X%) | missing: N | extra: N | wrong_time: N | empty: N | unverifiable: N | skipped (datetime wrong): N
- Category correct: N (X%) | wrong: N
- Price correct: N (X%) | missing: N | wrong: N | is_free mismatch: N | unverifiable: N
- Sources with date issues: M / total
- Sources with occurrence issues: M / sources-with-recurring
- Sources with category issues: M / total
- Sources with price issues: M / total
- Overall health: Good / Issues Found / Critical
```

### Phase 6: Suggest Fixes

Before generating fix suggestions, **triage the unverified events by root-cause class**. Per-dimension accuracy numbers (date 91% / price 97%) hide scraper bugs that the verifier mislabeled as `unverifiable`. Run:

```bash
cd apps/scraper && pnpm tsx scripts/triage-unverified.ts
# writes tmp/audit-triage.md grouping unverified events into:
#   - scraper-bug         (signal observed; DB doesn't match — fix scraper)
#   - verifier-mislabel   (signal observed; DB matches — fix Phase-2 classifier)
#   - verifier-gap        (no signal reachable — improve verifier strategy)
#   - source-genuine      (source itself ambiguous — accept as permanent)
```

The triage output is the input for the fix recommendations below — focus on `scraper-bug` clusters first.

Print a short summary to the terminal (full detail lives in the Markdown report). Then suggest concrete fixes:

- **Date/time errors** — usually live in `apps/scraper/src/lib/handlers/{source}.ts` or `apps/scraper/src/sources/{source}.ts`. Investigate per-source.
- **Occurrence errors** — `parseOccurrenceText()` in `apps/scraper/src/lib/occurrence-text-parser.ts` (or the per-source caller) is the first place to look for `occurrence_missing` / `occurrence_wrong_time`. For `occurrence_empty`, verify `shouldGenerateOccurrences()` in `apps/scraper/src/lib/occurrence-classifier.ts` and the `runOccurrenceGeneration()` DeepSeek fallback in `apps/scraper/src/index.ts`. The actual session generation lives in `generateOccurrences()` (`apps/scraper/src/lib/occurrence-generator.ts`); persistence is `upsertOccurrences()` in `apps/scraper/src/lib/upsert.ts`. For `occurrence_extra`, the scraper isn't pruning removed sessions — consider deleting and regenerating on schedule changes.
- **Category errors** — update keywords in `apps/scraper/src/lib/categorize.ts` per the report's "Suggested keyword updates" section.
- **Price errors** — extend the per-source price extraction in `apps/scraper/src/sources/{source}.ts` and/or add detail-page enrichment matching the patterns in `audit-prices.ts`.

After applying fixes, **re-run this audit** end-to-end to confirm the delta. The local-audit pipeline is fast (~15-30 min) and isolated, so iterating fix → audit → fix is cheap:

```bash
# Full re-run (all sources)
cd <repo-root> && apps/scraper/scripts/audit-local.sh

# Or scope down to the source(s) you just changed:
cd <repo-root> && apps/scraper/scripts/audit-local.sh --source nparks,gbtb

# Then re-spawn Phase 2 verifier subagents (or a single agent for the source slice)
# and merge as before.
```

After both reports exist (before-fix and after-fix), use the committed diff helper to print a per-source × per-dimension Δ table:

```bash
cd apps/scraper && pnpm run audit:diff -- 2026-05-01.md 2026-05-02.md
# or pass full paths if outside docs/audits/event/
```

It writes a markdown table to stdout — paste into the PR description / commit message to make the regression-vs-improvement story explicit.
