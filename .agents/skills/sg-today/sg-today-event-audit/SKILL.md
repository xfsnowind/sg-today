---
name: sg-today-event-audit
description: Run the unified SG Today event data-quality audit — date/time + occurrences + category + price accuracy verified in a single pass over every active event. Use when the user wants a comprehensive health check, says "run audit", "full audit", "audit events", "check everything", or wants to verify event data after major changes.
---

# SG Today — Event Data Audit

> **Warning:** Most token-intensive skill. Spawns up to 10 parallel subagents that fetch every event's source URL and judge date/time + occurrences + category + price in one pass. Expect 15–30 minutes for the scrape (Phase 1), more for the agents, and significant token usage.

Four audits in one pass — each event is fetched once and that single fetch produces date/time, occurrence (for recurring events), category, AND price verdicts. Avoids scanning every event multiple times.

E2E frontend tests are **not** part of this skill — run `/sg-today-precommit-checks` separately.

## Audit Components

| Audit | What it checks |
|-------|----------------|
| **Date/Time** | Stored `start_time` / `end_time` vs source URL |
| **Occurrences** | For `is_recurring=true` events: stored `event_occurrences` rows (date + start_time + end_time) vs source schedule. Only runs when the date/time verdict is `correct` (otherwise the event itself is wrong and the occurrence comparison is meaningless). |
| **Category** | Stored `category[]` vs title + description + price/free flag (with optional source-page context) |
| **Price** | Stored `price_min` / `price_max` / `currency` / `is_free` vs source URL (±1 SGD tolerance) |

## Out of scope — visual / rendering audits live elsewhere

This skill audits **event data quality** in Supabase (date / time / price / category / occurrences vs source URLs). It does **not** audit social-post images.

If you came here looking to audit a rendered social post for **text edge-clipping, photo cropping, font-size, layout collisions, or wrong facts**: the default direct-design pipeline (`/sg-today-rednote`, `/sg-today-instagram`, `/sg-today-weekly-batch`, since 2026-09-30) is audited by the independent `sg-today-slide-auditor` agent plus the `social:render-html` and `social:image-lint` gates. The legacy 6-axis checklist `.agents/skills/sg-today/legacy/_shared/social-post-self-audit.md` now serves only the `-fixed` (P×S) skills.

## Guardrails — avoid known false-positive families

These rules exist because each mislabels a scraper-correct event as a bug.
Subagents MUST follow them to keep the report signal high:

1. **Compare dates in SGT, never UTC slices.** The DB stores UTC; converting via
   `iso.slice(0,10)` drifts to the previous day for any SGT 00:00–07:59 event.
   Use `Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Singapore", ... })` for
   both DB and source dates before comparison.
2. **Detect placeholder JSON-LD ranges.** When source JSON-LD reports
   `endDate − startDate ≥ 365 days` or `endDate.year ≥ 2099`, the source is
   declaring "ongoing", not committing to a moment. Look for the next concrete
   session in `subEvent[]` / "Next session" / "When:" prose; if none, classify
   `unverifiable` (not `wrong_date`).
3. **Don't trust body-text dates on STB articles.** Bodies often quote the
   announcement / publish date (e.g. "released 14 January 2026"). Trust order
   for VisitSG events: venue JSON-LD via the allow-listed `ctaUrl` venues → STB
   API `eventStartDate` (often an editorial "feature window") → labelled
   "Date:" prose only as a last resort.
4. **Respect source-aware category defaults.** GBTB and NatGallery events are
   correctly `arts`. A SportsHub row tagged `Entertainment` at the National Stadium or
   the Singapore Indoor Stadium (comedy and theatre included), and a SISTIC/SportsHub
   title with "tour" or "live", is correctly `music`. Meetup networking/language/boardgame
   defaults to `others`. Don't suggest `music` for a "Curator Tour" or `workshops`
   for a "Sunday Reading" — those are scraper-correct. (Detail rules below in "Category verdict".)
5. **Mark Cloudflare-blocked domains permanently_unverifiable.** Don't retry
   meetup.com 403/503 from the same machine — it will fail again. The scraper
   uses GraphQL, not HTML, so audit-side failure is not a scraper bug.
6. **`start_time = today` is acceptable design for ongoing exhibitions —
   compare `end_time` instead.** The platform only surfaces current/forward
   events (`rowsToShow` in `packages/supabase-client/src/read-plan.ts`), so for a multi-month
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
   end-anchored regex bug), it'll mislabel the END date as `actual_start` and
   the resulting `datetime_detail` will be misleading. Always emit both
   `actual_start` AND `actual_end` for range pages.
7. **Sources that store ongoing-exhibition ranges correctly:** sentosa,
   mandai, visitsg, natgallery, gbtb, sportshub, nparks. These store both range
   ends faithfully — don't flag their range exhibitions as today-fallback
   bugs. nparks does so since 2026-06-21 (`3de3154db`): a row of it with
   `end_time = today` is a regression → `wrong_end_time`. **Sources where
   ongoing-exhibition `end_time` is problematic:** the two heritage ones, disabled
   since 2026-08-26 (`ALL_SOURCES` in `lib/run/orchestrator.ts`), so a run has
   no rows of them until they come back: heritage-museum (NULL end_time,
   all-day cards by design but the NULL end_time means the row only shows on
   the start_date — flag as `wrong_end_time` if you want them to keep
   appearing day after day), heritage-fest (parser bails on ranges by
   design — already classified `unverifiable`, not a bug).
8. **OnePA `wrong_time` verdict is mostly verifier-side timezone confusion,
   not a scraper bug.** OnePA's API writes the Singapore clock with a false
   `+00:00`: `raw_date_text` `2026-12-22T16:00:00+00:00` means 4:00 PM SGT. The
   scraper keeps the clock and stores it as `+08:00` (`sgtFromUtcSlot` in
   `sources/onepa.ts`), so the DB has `2026-12-22T08:00:00+00:00`. The two
   strings are never equal, and that is correct. The verifier bug is reading
   `raw_date_text` as a UTC instant (4:00 PM UTC = 00:00 SGT next day), or
   comparing its clock with the UTC clock of the DB, which produces a
   misleading 8-hour mismatch when the fetch failed (Incapsula 403) so there
   was no independent source-side time to compare against. Rules for OnePA:
   - When `raw_date_text` is an ISO timestamp (starts with
     `\d{4}-\d{2}-\d{2}T`), read its date and clock as SGT and ignore the
     `+00:00`. Convert DB `start_time` to SGT. If the two agree, classify as
     `correct` (the scraper's own stored time equals what it captured at
     scrape time; there is nothing to verify against).
   - When the source fetch is blocked (Incapsula / Cloudflare) and the only
     remaining evidence is `raw_date_text`, classify as `unverifiable`, not
     `wrong_time` — never synthesize a wrong-time verdict from
     scraper-internal data that the scraper itself produced.
   - Detection rule: `source == "onepa" AND SGT clock of start_time == literal
     clock of raw_date_text` → `correct` (or `unverifiable` if downstream
     consumers prefer that).
9. **SportsHub `T16:00:00+00:00` means "no hour found", not a wrong day.**
   The Kallang listing has no clock, and a bare day is stored at SGT midnight
   (`T00:00:00+08:00` = UTC 16:00 of the day before; #183,
   `lib/handlers/sportshub-listing.ts`). The SGT date of such a row is right;
   only the hour is missing. Real concert time on the source page is typically
   7:30–8:00 PM SGT (UTC 11:30–12:00). Verifier behaviour for a row with
   `source == "sportshub" AND start_time ends with T16:00:00 UTC`:
   - SGT date agrees with the page and the page names an hour → `wrong_time`,
     with `actual_start` = the hour of the "Event Time" card (not "Doors Open
     Time"). Fix scope: the steps at the top of
     `lib/handlers/sportshub-time.ts`; one of them should have read that hour.
   - SGT date agrees and the page names no hour → `correct`.
   - SGT date differs → `wrong_date`. Compare the SGT dates: the UTC slice of
     such a row is always the previous day.
   The site has had no JSON-LD since its rebuild (2026-08-24), so the hour is
   in the visible text only. (The SGT↔UTC arithmetic of the sportshub files
   routes through `lib/dates/sgt-time.ts`, which eliminates the old
   double-shift class by construction.)
10. **SISTIC year off-by-one — same month-day, year differs by 1 — is a
   scraper bug fixed on 2026-06-21; a new one is a regression.** DB had e.g.
   `2026-09-28T07:00:00+00:00`, verifier's `actual_start` from API was
   `2025-09-28`. Same calendar day (Sep 28), year off by one. Root cause:
   the scraper read e.g. `event_date: "Sun, 28 Sep - Sun, 21 Jun 2026"`
   (start has no year), inherited the end-anchored year (2026) and applied it
   to the start → `28 Sep 2026`. The real series origin was `28 Sep 2025`,
   from the API's separate `start_date: "Sun, 28 Sep 2025"` field. The year
   of that field now wins (`preferStructured` in `lib/handlers/sistic.ts`).
   Verifier behaviour:
   - Compare **full date** (year + month + day). When years differ but
     month-day matches, classify as `wrong_year_off_by_one` (a softer
     sub-verdict of `wrong_date`), not the generic `wrong_date`. This
     surfaces the scraper bug pattern explicitly so the fix is easier to
     scope (`parseDateField` in `lib/handlers/sistic.ts`), and so the audit
     reviewer can decide whether to ship a fix or live with the bug
     (`day-of-year matches the recurring schedule, only year is off → low
     display impact`).
   - The platform impact for these rows is small because the workshop
     usually does recur on the same day-of-year; the wrong-year future
     date hits "approximately the right day" even if it doesn't land on
     a real session.
   - Detection rule: `dbYear ≠ actualYear AND dbMonthDay == actualMonthDay
     AND |dbYear − actualYear| == 1 AND source == "sistic"`. The
     bidirection check matters — sometimes DB is +1 year (Sep 2026 for a
     2025 series), sometimes -1 (rare; would manifest if scraper
     end-anchors a 2025 year onto a 2026 start prose).
   - `start_time` of a series can also be its next session, read from
     `event_date_notes`. When that session falls on the start day one year
     later, the DB is right → `correct`.
   - Prefer to use SISTIC's API `start_date` field (e.g.
     `"Sun, 28 Sep 2025"`) as the year-of-record, not the year embedded
     in `event_date` prose. The API's `start_date` carries an explicit
     year; `event_date` often elides the start year, making it ambiguous.

## Valid Categories

| Category | Description |
|----------|-------------|
| music | Concerts, live music, DJ sets, musicals |
| arts | Exhibitions, galleries, theatre, comedy shows, heritage tours, book clubs, film |
| food | Food festivals, dining, cooking classes, pub crawls |
| sports | Running, yoga, fitness, martial arts, tai chi, esports |
| family | Kids events, storytelling, playground, toddler activities |
| workshops | Workshops, seminars, craft sessions, courses |
| tech | Tech talks and meetups, hackathons, AI/ML, coding, data, cybersecurity, robotics |
| free | `is_free=true`, no price above 0 and no amount to donate. Null prices alone are not free (`is_free=false` = price not known) |
| others | Fallback — no specific category fits (networking, social meetups, flea markets, conferences, summits) |

An event can have multiple categories (e.g. `["workshops", "family", "free"]`).

## Price Verdict Rules

- `price_correct` — DB matches source within **±1 SGD** on `price_min` and `price_max`, and `is_free` agrees.
- `price_missing` — Source page shows a numeric price but DB has `price_min`/`price_max` null.
- `price_wrong` — Both DB and source have prices, but they differ by more than ±1 SGD.
- `is_free_mismatch` — DB `is_free` flag disagrees with source page (e.g. DB says free, page lists fee; or DB has price but `is_free=true`).
- `price_unverifiable` — Source page returns no clear price signal (SPA shell, dynamic ticket widget, fetch failed). Excluded from accuracy denominator.

Currency: DB stores the currency the source gives (Eventbrite, Meetup and Luma can give another one), and `SGD` when it gives none; flag a row whose `currency` differs from the page's (non-SGD is rare — e.g. an Eventbrite USD event).

## Occurrence Verdict Rules

Only applies when `is_recurring = true` in the events table. For non-recurring events, set `occurrence_issue = "not_recurring"` and skip.

The verdict is **gated on the date/time verdict**: if `datetime_issue !== "correct"`, set `occurrence_issue = "skipped_datetime_wrong"` and do not bother comparing — fix the parent event first, occurrences will be regenerated.

Compare the set of `event_occurrences` rows (`{date, start_time, end_time}`) for the event against the source-page schedule:

- `occurrence_correct` — every DB occurrence exists on the source schedule, and every source-listed session is in the DB. Times match within ±30 min on `start_time` (and `end_time` when both sides have it). Date match requires exact-date equality.
- `occurrence_missing` — DB has FEWER sessions than the source page lists (e.g. source shows weekly sessions through July, DB only has the next 4). Most common failure mode.
- `occurrence_extra` — DB has sessions that the source page does NOT list (cancelled / removed dates still in DB).
- `occurrence_wrong_time` — dates match but `start_time` / `end_time` differ by > 30 min for one or more sessions.
- `occurrence_empty` — `is_recurring=true` but `event_occurrences` is empty (the scraper takes the flag off an event whose sessions it could not read, so either that step or the write of the sessions failed). Critical bug — flag prominently.
- `occurrence_unverifiable` — source page does not list explicit per-session dates (e.g. only "every Saturday" with no end date, or schedule is behind a ticket widget). Excluded from accuracy denominator.
- `not_recurring` — `is_recurring=false`. Do not run this check.
- `skipped_datetime_wrong` — date/time verdict is wrong; occurrence comparison deferred until parent is fixed.

For half-open recurring events ("every Saturday", no explicit end): treat the next 32 days, today included (4–5 weekly sessions), as the expected window: that is what the gbtb, mandai and sistic scrapers store for a run without an end (`OPEN_RUN_DAYS` in `lib/occurrences/occurrence-generator.ts`); the other sources store no session after the event's own end. If DB has roughly that count and the weekday cadence matches, classify as `occurrence_correct`; if DB has 1–2 sessions only, classify as `occurrence_missing` (0 is `occurrence_empty`).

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

See `docs/deployment-and-ops.md` → "Local audit (shadow Supabase)" for the full setup walk-through.

### DeepSeek mode (default vs `--with-deepseek`)

The wrapper defaults to **DeepSeek-skipped**. `SKIP_DEEPSEEK=1` (set in `.env.audit`) short-circuits every DeepSeek call — they all go through `askDeepSeek()` (`lib/deepseek/deepseek-call.ts`), the inline ones of the scrapers included — so:

- The audit measures *current scraper code + current prod rules*, deterministically.
- Re-running the audit on the same branch yields the same accuracy numbers.
- No rules are written to `date_format_rules`, `category_keywords`, or `price_patterns` mid-run.

Pass `--with-deepseek` to the wrapper when the goal is the opposite — verify that the **three rule-learning loops and the occurrence backstop close**:

- **Date**: a scraper that reads no usable date asks DeepSeek during the scrape (`applyDateAutoFix`, `lib/autofix/date-backstop.ts`) → `runValidationAndAutoFix` then asks about the stored rows that `validateExtraction` rejects (placeholder hour, inverted end, over before it was stored) → new rows in `date_format_rules`. The audit itself never writes back; if a verdict turns up `wrong_date` / `wrong_time`, an operator reads the report and raises a code-fix PR.
- **Category**: suspicious events ("others"-only, sistic/sportshub-only "arts") go to DeepSeek in batches during the scrape, and `runCategoryFix` takes the rest → DeepSeek reclassifies → new rows in `category_keywords`.
- **Price**: visitsg / mandai scrapers ask DeepSeek on hardcoded-extractor miss (`applyPriceAutoFix`, `lib/price/price-backstop.ts`) and save `raw_price_text` → new rows in `price_patterns`. `runPriceFix` then asks about the stored texts not asked in the last 30 days; the scrape saves a text only when it has asked, so on a fresh local DB it finds none.
- **Occurrence** (learns no rule): sessions are read and stored during the scrape. When the schedule text of an `is_recurring=true` event gives none, `applyOccurrenceAutoFix` (`lib/occurrences/occurrence-backstop.ts`, called inside `upsertEvents`) asks DeepSeek for one session and takes it from confidence 80. An event that still has none is stored with `is_recurring=false`. There is no step for this after the scrape.

The audit Phase-1 (`src/audit.ts:main`) runs three sweeps of its own after scrape and dedup (date, category, price). Production has none: it asks DeepSeek during the scrape only. So `--with-deepseek` exercises the scrape as prod runs it, plus a second look at the stored events that each sweep selects (dates: sources without authoritative JSON-LD, rows without a `review_status`; prices: unpriced rows with a `raw_price_text`). The DeepSeek call counts (per source for date + price, per batch for category) are persisted to `tmp/deepseek-stats.json` and surfaced as a "DeepSeek Calls" section in the audit report.

Accuracy is **non-deterministic** — depends on what DeepSeek learned mid-run; not directly comparable to baseline `--with-deepseek=off` runs. Use it for verifying that events actually feed through to rule writes. Don't use it for week-over-week accuracy regression diffing — for that, stick to the deterministic default.

### Audit invariants

All 6 invariants below MUST hold for every audit run. The Phase-1 wrapper enforces them; if you bypass the wrapper, you are responsible for preserving each.

1. **Storage:** local Docker Postgres only. Started via `supabase start` (Supabase CLI), torn down via `supabase stop --no-backup` (volume wiped).
2. **Scraper code parity:** the audit runs **the exact same `apps/scraper/src/...` code that prod runs** — same TypeScript files, same imports, same git working tree. The audit pipeline (`src/audit.ts:main`) mirrors the production order, scrape → dedup, then runs its own `runValidationAndAutoFix` (date) → `runCategoryFix` → `runPriceFix` → snapshot. `audit.ts` calls these via lib modules (`lib/run/run-sources.ts`, `lib/run/orchestrator.ts`, `lib/audit/audit-sweeps.ts`) instead of importing `index.ts` — that file starts a run of its own (scrape → dedup) as soon as it is imported. By default `SKIP_DEEPSEEK=1` short-circuits all DeepSeek call sites; passing `--with-deepseek` drops that short-circuit and exercises every learning loop. The audit sends no digest email and skips the Eventbrite purge; no other config, gate, or feature flag changes between local-audit and prod.
3. **Prod isolation:** the only prod read is `audit:seed-rules` copying `date_format_rules` (read-only via `PROD_SUPABASE_SERVICE_ROLE_KEY`). Prod is **never** written to. Inspecting the local Supabase URL after `supabase start` shows `127.0.0.1:54321`, never the prod URL.
4. **Seed parity:** `date_format_rules` is fetched from prod **before** the scraper starts (Phase-1 step 2). This guarantees the audit measures *current scraper code + current prod rules*, not *current scraper code + empty rules*. It covers the date rules only: `category_keywords` and `price_patterns` start empty, so a category or price that a learned rule fixes in prod can be wrong here.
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
#   --skip-seed               don't re-copy date_format_rules from prod (reuse last seed:
#                             only after a --keep run, the teardown wipes it)
#   --with-deepseek           run the FULL pipeline incl. DeepSeek learning. Default is
#                             SKIP_DEEPSEEK=1 (deterministic baseline). Use this only
#                             when you want to verify the rule-learning loop closes.
#                             Accuracy becomes non-deterministic between runs.
#   --source <name1,name2>    scrape only the named sources. Skips cross-source dedup
#                             (subset audits never have a complete picture).
#                             Valid: visitsg, gbtb, natgallery, sentosa, nparks,
#                             sportshub, esplanade, nlb, mandai, activesg,
#                             eventbrite, meetup, sistic, onepa, luma
```

**Smoke-test before a full run.** A full audit takes ~15-30 min. When you're iterating on a single source's parser, scrape just that one first to catch wrapper / .env.audit / scraper-bug issues fast:

```bash
cd <repo-root> && apps/scraper/scripts/audit-local.sh --source mandai
# completes in 2-3 min, produces tmp/audit.db with just mandai events
```

What the wrapper runs (each step is also runnable standalone):

1. `supabase start` — boots the local Postgres + REST stack via Docker, auto-applies `supabase/migrations/`. `supabase/config.toml` disables `realtime / inbucket / storage / studio / edge_runtime / analytics` to lower the resource footprint.
2. `pnpm --filter @sg-today/scraper run audit:seed-rules` — copies `date_format_rules` from prod → local (uses `PROD_SUPABASE_URL` + `PROD_SUPABASE_SERVICE_ROLE_KEY` from `.env.audit`). Without this, the audit would measure the scraper's accuracy with empty rules rather than against prod's accumulated rule set.
3. `pnpm --filter @sg-today/scraper run audit:local` — full scrape pipeline (all sources → dedup → date, category and price sweeps → snapshot to SQLite). DeepSeek is short-circuited via `SKIP_DEEPSEEK=1` so no rules are learned mid-run. Pass `--with-deepseek` to the wrapper to override (`SKIP_DEEPSEEK=0` exported by the wrapper takes precedence over the file value because Node's `--env-file` does not override existing process env).
4. `pnpm --filter @sg-today/scraper run audit:dump-sidecars-local` — dumps `is_recurring` + `event_occurrences` from the local DB into JSON sidecars **before** teardown (the local volume is wiped on stop). `audit:dump-rules-local` then dumps `date_format_rules` + `category_keywords`.
5. `supabase stop --no-backup` — wipes the local volume so the next audit starts clean. (Skipped under `--keep`.)

The wrapper logs per-source counts at the end, e.g.:

```
[audit] Exported 1166 events to <repo-root>/tmp/audit.db
  sistic: 321
  nlb: 258
  ...
```

After Phase 1 finishes, `<repo-root>/tmp/` contains all three Phase-2 inputs:

- `audit.db` — events snapshot from local DB (includes `price_min`, `price_max`, `currency`, `ticket_url`; see `apps/scraper/src/lib/audit/audit-db.ts`)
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
> **Diagnostic side effect:** the local DB applies the latest schema constraints unconditionally (e.g. `events.currency NOT NULL`), so the audit pipeline can surface silent prod bugs (e.g. scrapers passing `currency: null`; malformed `T30:00:00` timestamps). When the wrapper logs `[<source>] Failed: upsertEvents failed: ...`, that's a real bug to file.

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

Example partitioning for ~1300 events across 13 sources — by hand into 5 bins where the formula gives 7, because the big hosts decide the time (sistic 350, nlb 243, natgallery 192, eventbrite 178, meetup 156, onepa 79, nparks 46, visitsg 34, gbtb 26, sportshub 24, ...):

- Agent 1: sistic batch A (175)
- Agent 2: sistic batch B (175) + sportshub (24) ≈ 199
- Agent 3: nlb (243)
- Agent 4: natgallery (192) + onepa (79) ≈ 271
- Agent 5: eventbrite (178) + meetup (156) + nparks (46) + visitsg (34) + gbtb (26) ≈ 440

For larger audits (>1500 events) at the 10-agent cap, push further on host-distinct splitting — e.g. nlb-a / nlb-b, eventbrite alone, meetup alone, natgallery alone, onepa-a / onepa-b. The wall-clock win above 5 agents is marginal (typically 20-30%, not 2×) because the bottleneck is the slowest single bin and the dominant sources are already host-bound.

#### Reuse existing extractors

Per-source price extraction already lives in `apps/scraper/src/lib/audit/price-verify.ts`. Tell agents to read that file and call into its helpers rather than re-implementing the logic: `observeEventbriteApi(json)`, `observeSisticHtml(html)`, `observeNatGalleryHtml(html)`, `observeNparksHtml(html)`, `observeMeetupHtml(html)`, `observeGenericHtml(html)`, `findJsonLdOffers(html)` read a page the agent already fetched. For SportHub call `HTML_OBSERVERS.sportshub(html)`: it cuts off the cards of other events, prices included, at the end of the page. `observeEvent(row)` in `price-verify-io.ts` next to it also does the fetching. Per-source HTML/API patterns are already encoded there.

For SISTIC: prefer the detail API for date/time (`https://cms.sistic.com.sg/sistic/docroot/api/event-detail?client=1&code={alias}` → parse `event_date_notes` for EXPLICIT/RECURRING/GROUPED schedules) AND for price (its `ticket_pricing` names every tier). The scraper's price comes from the listing API's `min_price` / `max_price`, with `price_min` raised to the cheapest regular tier via `ticket_pricing` (`sisticDetailPriceFloor`, `src/lib/handlers/sistic-price.ts`) — so compare against the cheapest tier that any single buyer can have, not the cheapest tier overall (rules in the SISTIC price strategy below). The static HTML reader `observeSisticHtml` will return UNKNOWN for SISTIC — accept that for price unless you wire in headless rendering.

For OnePA: detail-page inline JSON (`"minPrice":N,"maxPrice":N`) is the price signal an audit can fetch. The scraper takes the price from its list API (`MinPrice` / `MaxPrice` in `src/sources/onepa.ts`; both 0 = free), which is trustworthy since the move to the new API (the old list returned 0 for everything). A lowest price of 0 below a higher one is the rate of a few people, so `price_min` null with the right `price_max` is correct there, not `price_missing` (#869).

#### Implementation hint for each agent

Loading hundreds of events into LLM context per call is wasteful. Tell each agent to write a small `mjs`/`tsx` script that:

1. Reads its assigned event slice from `tmp/audit.db` (or from `tmp/unchecked-{source}-{slice}.json` for split sources). Easiest is to import `PATHS` from `./audit-paths.js` — `PATHS.auditDb`, `PATHS.uncheckedSlice('sistic', 'a')`, etc.
2. For each event: fetches source URL once, applies source-specific extractors for date/time + price, and applies category rules in code
3. Writes its output JSON in one pass

Agents that loop with per-event LLM calls will time out.

#### Spawn all subagents in a single message

Each agent gets its event slice and writes one combined output JSON. Use this prompt template (fill in `AGENT_ID`, `SOURCES_LIST`, `SOURCES_SQL_LIST`, `SOURCES_JSON_ARRAY`):

````
You are event-audit agent AGENT_ID for the SG Today project. First read the
"Guardrails" section of `.agents/skills/sg-today/sg-today-event-audit/SKILL.md`:
the guardrail numbers below are its.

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
from `apps/scraper/`. A module-level `await` works in the file (the package is ESM),
but not in `pnpm tsx -e`, whose CJS transform rejects it.
Note: `.env.audit` is needed by the agent script for `EVENTBRITE_API_KEY` (for
the Eventbrite per-event API). The agent does NOT touch the local Supabase —
all DB reads come from `tmp/audit.db` + JSON sidecars produced in Phase 1.

Relevant fields per event for your verdicts:
- date/time: `start_time`, `end_time`, `raw_date_text` (audit.db) + `is_recurring` (merged from `tmp/audit-is-recurring.json`)
- occurrences: `occByEvent[event_id]` — array of `{date, start_time, end_time}` (HH:MM:SS in SGT, may be null). Empty/undefined when the event has no occurrence rows.
- category: `category` (JSON-encoded string array), `title`, `description` (audit.db)
- price: `price_min`, `price_max`, `currency`, `is_free`, `ticket_url` (audit.db). `is_free` is 0/1 there: make it a boolean before you compare it or pass it to `classifyPrice()`

---

**Per-source date/time strategy:**

- **SISTIC** — WebFetch returns CSR shell. Extract alias from `source_url` and fetch
  `https://cms.sistic.com.sg/sistic/docroot/api/event-detail?client=1&code={alias}`.
  Parse `event_date_notes` (EXPLICIT date+time list / RECURRING weekday pattern /
  GROUPED date groups). Compare with stored `start_time`/`end_time`. Sanity-check
  `raw_date_text`. `start_date` / `end_date` are not always the run (`pageRun()` in
  `lib/handlers/sistic-detail.ts`): when they name one day or end too early, the DB has
  the run of the page, and that is `correct`. So is a "Daily" attraction stored from
  the day its sale began, or from the first day it is surely open (today at the
  earliest) with sessions for at most 32 days and no `end_time`.
- **Eventbrite** — fetch source_url; for series events extract `recurrenceDescription`
  and verify against EXPLICIT/RECURRING/GROUPED schedule formats.
- **Meetup** — fetch source_url; check JSON-LD or `recurrenceDescription`.
- **OnePA** — fetch source_url; look for "Date & Time" section and recurring patterns
  ("Every Wednesday", "Last Friday of the month", "Excluding 1 May").
- **GBTB** — fetch source_url; look for schedule spans like "Every Sat & Sun".
- **SportHub** — fetch source_url; read the "Dates" panel and the "Event Time" card. Skip
  "Doors Open Time" (an hour early) and the cards of other events at the end of the page.
- **VisitSG** — date-only storage (SGT midnight) unless the venue page gave an hour. Verify
  the date via WebFetch; when it agrees and the page has no hour, classify as `correct`
  with "no time on page" in `datetime_detail` (expected, not an error).
- **All other HTML sources** (nlb, natgallery, sentosa, esplanade, mandai, activesg, nparks, luma):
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

Apply the same rule to occurrence dates. Slicing UTC instead makes correct
SGT-midnight storage (every date-only row) drift to the "previous UTC day" — a pure measurement bug that
mislabels correct scrapers as `wrong_date`.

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

1. The venue's JSON-LD `Event.startDate` reachable via the card's `ctaUrl`
   (Esplanade, GBTB, NatGallery, Sentosa, Eventbrite, SISTIC, NHB, SAM, ...).
   Where the scraper reads one, it replaces the date of the card. Mirror the
   same allow-list: `VENUE_PATTERNS` in `src/lib/handlers/visitsg-venue.ts`.
2. STB list-API field `eventStartDate` (what the scraper uses when the venue
   page gave no date; often an editorial "feature window").
3. Visible labelled date prose on the venue page (`Date:`, `When:`, `Schedule:`).

Never lift a bare "DD Mon YYYY" out of free body text on either the STB article
page or a venue page when (1) or (2) above already gave a date — body-text dates are
only a last resort.

Date/time classification:
- `correct` — dates match in SGT (1-day tolerance for recurring/multi-session)
- `wrong_date` — SGT date differs (substantive — different calendar day)
- `wrong_year_off_by_one` — SGT month-day matches but year differs by ±1
  (specific SISTIC year-inference bug pattern, see guardrail #10). Lower
  display severity because the day-of-year usually aligns with the
  workshop's recurring schedule; the fix is still real (the scraper uses
  the API's explicit `start_date` year since 2026-06-21, so a new case is
  a regression). Emit this verdict only when the source is
  `sistic` and the year delta is exactly ±1; otherwise fall through to
  `wrong_date`.
- `wrong_time` — SGT date matches but time differs by > 30 min
- `wrong_end_time` — for ONGOING range exhibitions (raw_date_text has
  `DD MMM YYYY - DD MMM YYYY`): DB `start_time` is acceptable (today or
  range_start, both valid per guardrail #6) BUT `end_time` is wrong — it
  was overwritten to today, set to start_time, or left NULL. The bug
  surface is `end_time`, not `start_time`. Emit `actual_end` = the page's
  real range_end. Without this verdict, a today-fallback bug gets
  misreported as `wrong_date` with the END date in `actual_start`, which
  produces misleading remediation guidance.
- `unverifiable` — page has no clear date info, or returns a placeholder range
- `permanently_unverifiable` — Cloudflare block (see "Rate limiting" below);
  the price of such an event stays `price_unverifiable`, so Phase 4 can still settle it
- `fetch_failed` — HTTP error
- `no_source_url` — source_url was null

**For range exhibitions, always emit BOTH `actual_start` AND `actual_end`.**
A common end-anchored regex bug grabs only the LAST `DD MMM YYYY` it finds
and labels it `actual_start` — but for an `X - Y` range that's always `Y`
(the end). Use
`/(\d{1,2}\s+\w{3,9}\s+\d{4})\s*[-–]\s*(?:[A-Za-z]{3,9},?\s+)?(\d{1,2}\s+\w{3,9}\s+\d{4})/`
(or equivalent for `DD MMM` patterns) to capture both ends in one match, also with
a weekday before the second date (NParks: "Wed, 06 May 2026 - Thu, 03 Sep 2026").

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
- **VisitSG / NLB / NatGallery / Sentosa / Esplanade / Mandai / ActiveSG / Luma** —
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
- Source page only says "every Saturday" with no end and DB has 1–2 sessions →
  `occurrence_missing` (project 32 days of sessions as the expected window).
- Source page only says "every Saturday" with no end and DB has 4–5 sessions in the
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

**Price helpers must come from `_price-base.ts`:**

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
  trip the detector. A bare "complimentary" does match ("complimentary
  drink"), so check what is complimentary before you report `is_free_mismatch`.
- `PRICE_NOISE_RE` — minimum spending / gift card / "over $50" / "USD $"
  / four-digit `S$`. Used by the STB scraper and `observeGenericHtml`; each
  adds the phrases that only it skips in its own file.
- `extractJsonLdOffers(html)` — Event.offers / AggregateOffer parser
  returning `{min, max, currency, isFree}`.
- `readDonation(text)` — the amount a text asks as a donation, or null. An
  event with one is not free, also beside the words "free admission" (#511).
  The scraper stores the amount as the price of a row that would otherwise be free
  and has no other fee. Call it yourself: the `observe*` helpers and the Phase-4
  retry do not (#883), so they can report a false `is_free_mismatch` here.

**Mandate:** verifier price/free helpers MUST import from
`apps/scraper/src/lib/handlers/_price-base.ts` — never re-implement
inline. Scraper handlers MUST also use this module to keep the two
sides aligned. Adding a new noise phrase or free marker = ADD it here
(per the CLAUDE.md "ADD-only by default" rule); the verifier and every
handler that imports it then pick it up for free.

Why this matters: any drift between scraper and verifier (e.g. the verifier
lacking the scraper's "non-refundable fee" skip) turns into audit-side false
positives that the reviewer has to triage. Importing from the shared module
prevents it, but not everywhere: the Meetup, VisitSG and Sentosa handlers also
have free or fee phrases of their own, and only the verifier uses
`extractJsonLdOffers`. Compare the two sides before you call a difference a bug.

**Per-source price strategy** (reuse the helpers in
`apps/scraper/src/lib/audit/price-verify.ts` — do NOT re-implement):

- **Eventbrite** — `observeEvent()` (`price-verify-io.ts`): prefers the per-event API
  (`https://www.eventbriteapi.com/v3/events/{source_id}/?expand=ticket_classes,ticket_availability`,
  `Authorization: Bearer ${EVENTBRITE_API_KEY}`) and reads `ticket_classes[].cost`, what the
  scraper stores. `ticket_availability` includes the fees and is only its fallback. HTML JSON-LD
  fallback if the API key is missing or the call fails.
- **Meetup** — `observeMeetupHtml()`: JSON-LD offers first, then `feeSettings` inline JSON.
- **SISTIC** — the static HTML reader `observeSisticHtml()` does NOT see the
  SPA-rendered prices and will return UNKNOWN — expected. The scraper's price
  comes from the listing API's `min_price` / `max_price` (`/api/events`), and
  `price_min` is raised with the detail API's `ticket_pricing`
  (`sisticDetailPriceFloor`, `src/lib/handlers/sistic-price.ts`; raise-only,
  within `[min, max]`) when the listing figure is a wheelchair-only tier, a
  group / bundle / concession / senior / student / NSF / PWD tier, or a
  promotion price that no tier has; a listing without `min_price` gets the
  cheapest regular tier. So the expected `price_min` is the cheapest **regular**
  tier, not the minimum across all tiers — under a min-of-all-tiers rule the
  correct dino2026 `52` (over "Wheelchair : S$38") and wolf1226 `158` (over
  "Group bundle of 5 or more: S$98") would be flagged wrong. A listing figure
  that no tier explains stands when the event has no promotion. Expected
  `price_max` is the listing `max_price`.
- **OnePA** — fetch source_url and look for inline `"minPrice":N,"maxPrice":N` JSON.
  The scraper stores the `MinPrice` / `MaxPrice` of its list API. Static HTML
  often returns UNKNOWN — accept that classification when the inline JSON is absent.
- **NatGallery** — `observeNatGalleryHtml()`: parses the visible "Ticket Information:" block.
- **NParks** — `observeNparksHtml()`: reads the first `event-card-type-cost` pill.
- **GBTB / SportHub / VisitSG / NLB / Mandai / Sentosa / Esplanade / ActiveSG / Luma** —
  `observeGenericHtml()`: JSON-LD `offers` first, then
  `<meta product:price:amount>`, then context-anchored "$X" / "S$X" matches in body
  text (skipping noise phrases like "minimum spending of $50"). SportHub through
  `HTML_OBSERVERS.sportshub`, which reads only the event's own part of the page.

Price classification:
- `price_correct` — DB equals observed within ±1 SGD on both min/max AND `is_free` agrees
- `price_missing` — DB price_min/max null; source has a numeric price
- `price_wrong` — both have prices but differ beyond ±1 SGD
- `is_free_mismatch` — `is_free` flag disagrees with source
- `price_unverifiable` — observed null, no free signal, fetch_failed, or SPA shell

When `is_free` is `true` in DB AND source page has no $ AND no free signal AND
both DB price fields are null → classify as `price_correct` (both agree there is no fee).
This matches the existing `classifyPrice()` rule in `price-verify.ts`.

> **Critical: never label `price_unverifiable` when ANY signal was observed.**
> A "Free" pill / ticket-block / EB API `min=0 max=0 free=true` are all
> signals — misfiling them as `price_unverifiable` hides real
> `is_free_mismatch` scraper bugs and mislabels `price_correct` events.
>
> Decision tree the verifier MUST follow:
> 1. Did the source page emit a "Free" signal (pill, ticket-block, free-text, EB API `free=true`, etc.)?
>    - YES → DB `is_free=true` ⇒ `price_correct` (both agree free)
>    - YES → DB `is_free=false` ⇒ `is_free_mismatch` (DB wrong)
>    - **NEVER** `price_unverifiable` when a Free signal was found.
>    - Exception: the text also asks an amount as a donation (`readDonation`) → not free;
>      take that amount as the price and go to 2.
>    - Exception: an Eventbrite free ticket that anybody can take, on sale beside a paid one →
>      `is_free=false`, `price_min` 0 and `price_max` the dearest price are right (#869); go to 2.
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
- `free` is correct only if the event is genuinely free (`is_free=true` AND no
  source-side price signal AND no amount asked as a donation). Null prices with
  `is_free=false` mean "price not known", not free
- `others` is acceptable for genuinely uncategorizable events (networking, social
  meetups, flea markets, conferences, summits) — do NOT flag those
- DO flag clear errors (paid event tagged `free`; comedy tagged `others`; tai chi
  tagged `others`; sistic/sportshub event with only `arts` when it's clearly music)
- Don't flag minor multi-tag ambiguity (a dance fitness class as both `sports` and
  `arts` is fine)

**Source-aware defaults — do NOT flag the following:**

The scraper applies source-aware category defaults (see `apps/scraper/src/lib/category/categorize.ts` —
e.g. gbtb/natgallery events default to `arts`; sistic/sportshub titles with "tour" or "live",
and sportshub shows at its arenas, get `music`). The audit's title-keyword heuristic is naïve (e.g. "Curator Tour"
matches a generic "tour"→music keyword and would flag `arts → music` for a correctly-`arts`
NatGallery event). To avoid drowning the report in noise:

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
  as `category_missing` and demand `workshops`/`arts`. Only flag a meetup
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

- **Throttle per domain:** group events by `URL.host`. One request at a time
  per host, with `await sleep(2500)` between them. Never exceed **1 req/sec
  per host**. (Cross-host concurrency is fine — fetch eventbrite + meetup +
  sistic pages in parallel.)
- **Reuse fetched HTML:** one event = one fetch. Run all four extractors
  (date / occurrence / category / price) over the same HTML/JSON response.
  Re-fetching the same URL for each extractor is the #1 cause of self-induced
  rate limits.
- **Set User-Agent:** fetch with `politeFetch()` (`src/lib/fetch/fetch.ts`), which
  sends the SG Today UA as the scrapers do; never a browser's UA
  (`docs/legal-compliance-audit.md`). A bare `node-fetch` UA triggers WAF on
  several domains (notably `meetup.com`, `eventbrite.com`).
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
      "datetime_issue": "correct|wrong_date|wrong_year_off_by_one|wrong_time|wrong_end_time|unverifiable|permanently_unverifiable|no_source_url|fetch_failed",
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
      "stored_currency": "<currency code>",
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
resolves the canonical `source` per event from the DB, and its `source_url` when
the agent gave none (some agents mis-set these), tolerates both wrapped
(`{results:[...]}`) and bare-array result files, and prints how many events are
still missing per source:

```bash
cd apps/scraper && pnpm tsx scripts/merge-audit-results.ts
# writes tmp/audit-merged.json + logs Total/Checked/Unchecked counts
```

If `Unchecked > 0`, spawn additional agents for the missing IDs (`unchecked` in `tmp/audit-merged.json`) before continuing.

### Phase 4: Retry Unverifiable (date/time + occurrences + price)

Events whose `datetime_issue` is `unverifiable` / `fetch_failed`, whose
`occurrence_issue` is `occurrence_unverifiable` / `occurrence_empty`, OR whose
`price_issue` is `price_unverifiable` get **one** retry pass with alternative
strategies. The committed pipeline reuses the same Phase-4 logic on every audit
run: `list-retry-candidates.ts` picks them, `agent-retry-comprehensive.ts`
retries them and `merge-retry.ts` merges.

#### Single-round comprehensive retry (canonical path, prefer this)

Run **`apps/scraper/scripts/agent-retry-comprehensive.ts`** as the default
Phase-4 step. It resolves every candidate that `list-retry-candidates.ts`
wrote to `tmp/audit-retry-candidates.json` in a single pass, so run that first:

**Prefer 3-shard parallel execution** when the candidate count is >150 — the script supports `RETRY_SLICE_INDEX` / `RETRY_SLICE_TOTAL` / `RETRY_OUTPUT_PATH` env vars. One process took 20+ min for 600+ candidates (a page takes 7.5 s or more, an API call far less); 3 shards in parallel finish in ~7 min (CDP proxy can multiplex across tabs; each shard opens/closes its own tabs).

```bash
cd apps/scraper
pnpm tsx scripts/list-retry-candidates.ts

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
   - `meetup` → Cloudflare-blocked, no probe: `permanently_unverifiable`, except the
     price of an event stored as free without prices, which becomes `price_correct`
   - all others → CDP probe via `http://localhost:3456` proxy (5s + 4×2s
     hydration) → JSON-LD scan + body-text festival range scanner +
     daily/ongoing marker + tier-anchored body $X price extraction.
     Until #883 item 8 is fixed the script opens tabs with GET `/new`, which the proxy
     refuses, so every page fails: change that one call in `cdpProbe` to POST with the
     URL in the body first, or use Phase 4b.
3. **Universal classifier ladder** (apply in order, first match wins; the
   checks are in `apps/scraper/src/lib/audit/audit-retry.ts`):
   - dt: JSON-LD startDate match → range covers DB+today → subEvent[] match
     → festival range scan → daily/ongoing+within-90d → the DB day written in
     the body text → otherwise `permanently_unverifiable`. `sistic` and
     `eventbrite` match the date of their API instead.
   - px: JSON-LD offers match (all 0 ⇒ free signal) → "Free admission" phrase
     ⇒ free signal → body $X anchored match → DB free=true + no signals
     (Meetup convention) → otherwise `permanently_unverifiable`. A free signal
     on an event the DB calls paid gives `is_free_mismatch`.
   - occurrence: keep `occurrence_empty` for recurring (critical, never
     upgrade) → otherwise `permanently_unverifiable`. The script reads the
     `occ:` retry reasons that `list-retry-candidates.ts` writes.
4. **Output** to `tmp/audit-result-retry.json` (consumed by `merge-retry.ts`).

Override the run-date (for replay against historical
`tmp/audit-merged.json`) via `AUDIT_TODAY=YYYY-MM-DD`.

**Why single-round is the default:** the comprehensive agent bakes ALL the
known retry strategies (placeholder JSON-LD, festival ranges, daily markers,
SISTIC API, Eventbrite API, skip-list, etc.) into one
script, so the next audit doesn't have to rediscover them across multiple
rounds.

**When a failure pattern is new:** add the logic to
`agent-retry-comprehensive.ts` (a probe) or `src/lib/audit/audit-retry.ts`
(a date or price check) so the next audit benefits. The five specialized
agents it replaced (`agent-retry`, `agent-retry-cdp`, `agent-retry-cdp-deep`,
`agent-retry-cdp-natgallery-visitsg`, `agent-sistic-recheck`) are deleted.
To see how one of them handled a case, read it from git history:

```bash
f=apps/scraper/scripts/agent-retry-cdp-deep.ts   # from the repo root
git show "$(git log -1 --format=%H --diff-filter=D -- $f)^:$f"
```

#### Legacy multi-round flow (for reference)

**Cool-down before retry batch starts:** wait 60s after Phase 2 ends before
issuing any retry fetches. Most "rate-limit"-class `unverifiable` (429/503/
connection-reset) clear within that window. This is more effective than
per-request `sleep 5` and applied uniformly by the retry agent.

> **Critical: NEVER synthesize observed values.** A retry agent that fetches a
> page, finds no date, and falls back to writing `actual_start = today's date`
> then flags the DB as `wrong_date` produces mass false-positive `wrong_date`
> verdicts that contaminate `audit-merged.json` after merge.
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
   session list for occurrences + `ticket_pricing` for price (cheapest regular
   tier — see the SISTIC price rule above).
3. **No date on page** — re-fetch and look for `<script type="application/ld+json">`,
   `<meta property="og:*">`, `<time datetime="...">`, any `subEvent[]` array.
4. **Eventbrite "Multiple dates"** — check `raw_date_text` in DB OR call
   `https://www.eventbrite.sg/api/v3/destination/events/?event_ids={id}` —
   the response also enumerates the full session list for the occurrence verdict.
5. **Eventbrite `price_unverifiable`** — refetch via `observeEvent()` with the
   API key to recover `ticket_classes` (search-API responses do not have it).
6. **`occurrence_empty` for recurring** — re-confirm `is_recurring=true` against
   the source page. If the source clearly is recurring, the write of its
   sessions failed, or the step that takes the flag off an event without any — keep `occurrence_empty` and log as critical.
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

Spawn a single retry agent (its throwaway script is an `apps/scraper/scripts/agent-*.ts`,
gitignored). It writes `tmp/audit-result-retry.json` (must be a wrapped
object `{ agent_id, results: [...] }` for the merger to find it). Each result is
`{ event_id, retry_outcome: { datetime_issue?, occurrence_issue?, price_issue? }, notes }`
with any `actual_*` field beside `retry_outcome`; the merger reads a new verdict only
from `retry_outcome`. Use `PATHS.retryResult` from `./audit-paths.js` for the output path.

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
  client-side via React; static `observeSisticHtml()` returns UNKNOWN).
- **Cloudfront / WAF on venue subdomains** that pattern-match scripted UAs.

The user's local Chrome has legitimate cookies, fingerprint, and a real JS
runtime — running the eval **inside** that browser bypasses every reach
issue above. The `web-access` skill exposes a CDP proxy on
`http://localhost:3456` that does exactly this. Use it as the LAST retry pass
before signing off.

**Pre-check** (must succeed before running):

```bash
# load the `web-access` skill first; the script is in ITS folder, not in this one
node "<web-access skill dir>/scripts/check-deps.mjs"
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
| sistic price on SPA-only pages | ✅ partial | Hydrated DOM has `S$X — S$Y` body text; extract min/max — but the displayed low end may be a wheelchair-only, group or concession tier, which the scraper deliberately skips (`sisticDetailPriceFloor`); check `ticket_pricing` before calling `price_wrong` |
| sistic datetime on "Daily" attractions | ❌ skip | Page itself says "Daily" with no concrete next session — the browser adds nothing; the "Daily" rule of the ladder decides |
| natgallery placeholder JSON-LD ranges | ❌ skip | Source itself emits `endDate: 3000-…` placeholder — CDP sees the same |
| visitsg social/ticketing URLs (instagram, ticketmaster, livenation, facebook) | ❌ skip | These pages are non-event UIs; CDP can't synthesize a date |
| Eventbrite events that 401'd in API | ❌ skip | The event was deleted or unpublished — page renders "Something went wrong" |
| nlb.libcal.com transient HTTP 400 | ❌ skip | Already a transient that retried in Phase 4 — usually a deleted event |

**Probe pattern** (build per agent retry, in a throwaway
`apps/scraper/scripts/agent-*.ts`, gitignored):

1. **Open** a background tab via `curl -s -X POST --data-raw '{cleanUrl}' http://localhost:3456/new`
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
upgrades are `price_correct`, but `price_missing` (DB null + page has number)
and `is_free_mismatch` are also valid upgrades that move the event out of
`permanently_unverifiable`. Log the full `verdict_counts` map at end-of-run
so re-runs can see what moved where.

Run + merge:

```bash
cd apps/scraper && pnpm tsx --env-file=../../.env.audit scripts/agent-<name>.ts
# the script writes tmp/audit-result-retry-cdp.json
# Then merge into audit-merged.json (one of two ways):
#   a) Swap-rename: cp retry.json retry.json.bak; cp retry-cdp.json retry.json;
#      pnpm tsx scripts/merge-retry.ts; restore the bak. (Quick & one-shot.)
#   b) Bespoke merge: read retry-cdp.json, override only when verdict !=
#      permanently_unverifiable, write merged.json. Cleaner long-term.
```

After CDP retry, the report's `## Confirmed Unverifiable Events` section
should drop sharply (the meetup-price wedge in particular resolves).

#### Phase 4c: deep CDP probe — last-mile date verification

After Phase-4b's first CDP pass, a small residual of events stays
`permanently_unverifiable` because the simple "JSON-LD Event.startDate
match DB" check misses several legitimate event-page shapes. A deeper probe
rescues most of them, leaving only truly source-side ambiguous cases
(deleted events, social URLs, postponed exhibitions). The strategies below —
applied **in order, first-match wins** — are the ones that work. Implement
them in an `apps/scraper/scripts/agent-*.ts` (gitignored throwaway).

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
that captures all of: `jsonldEvents[]` (each with its `subEvent[]`),
`inlineDates[]` (every "DD Mon" on the page, with its year if it has one),
`labelMatches[]` (`When:/Date:/Schedule:/Period:`), `dateRanges[]` (regex
below), and `dailyMarkers` (true for `/\b(Daily|Open daily|Ongoing|Always
(running|on))\b/` without a negative marker), as `runEval()` in
`agent-retry-comprehensive.ts` does. Then test:

1. **JSON-LD startDate matches DB** — even when endDate is a placeholder
   (`>365d span` or `year>=2099`). For long-running exhibitions, the start
   moment IS concrete — the placeholder endDate just means "ongoing", not
   "we don't know when it started".
2. **JSON-LD range covers DB AND today** — `startDate ≤ db ≤ endDate AND
   startDate ≤ today ≤ endDate`. The event is genuinely running right now;
   the scraper anchored DB on "today".
3. **JSON-LD `subEvent[]` session matches DB** — for series events whose
   parent has placeholder dates but children have concrete sessions.
4. **Festival date range scanner** — full-text regex
   `/(<weekday>,\s+)?<day>\s+<mon>(\s+<year>)?\s*(?:[-–—]|to)\s*(<weekday>,\s+)?<day>\s+<mon>\s+<year>/i`
   (the script's own regex misses a weekday before the second date)
   captures: `"30 Apr – 3 May 2026"` (start year omitted, inherit from end),
   `"7 May to 7 June 2026"`, `"Fri, 21 Aug - Sun, 27 Sep 2026"`. Match if DB
   equals the range start, the range end, OR falls within `[start, end]`.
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
6. **`Daily` / `Ongoing` body marker + DB ≤ 90 days off today** — when no
   JSON-LD but the body text has `"Daily"` / `"Ongoing"` AND there's no
   negative marker (`/postponed|cancell?ed|concluded|ended\s+on/i` in
   labels). Genuine current-running attraction.

##### Conservative verdict rules — only `correct` or `permanently_unverifiable`

For Phase-4c retries, **never emit `wrong_date` / `wrong_time`** based on
body-text-only signals. Festival/exhibit pages display *visible* sessions
(public tours, weekend programmes), not necessarily the canonical opening
date the scraper stored — so body-text dates showing sessions that exclude
the DB's opening-day date are evidence of concurrent activity, NOT evidence
the DB is wrong (for visitsg wrong_date cases in particular, the DB is
usually correct and the audit is wrong).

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
  300))` to confirm offers/dates are populated before assuming the probe failed.
- **SISTIC API response shape**: the detail endpoint returns the event
  object **directly at the root** — NOT wrapped in `{data: {...}}`.
  Assuming wrapping causes false "no body" reports.
- **`event_date_notes` may be HTML** — strip tags before regex matching
  (`text.replace(/<[^>]+>/g, " ")`).

##### Coverage summary

After Phase-4 (static HTTP) + Phase-4b (CDP for meetup price) +
Phase-4c (deep CDP date), the residual `permanently_unverifiable` should be
only genuinely source-side-ambiguous cases:

- social URLs (facebook / instagram) — no event metadata
- postponed exhibitions where the source says "postponed till further notice"
- deleted events (nlb.libcal.com 400, eventbrite.sg 401)

These are **genuinely unverifiable** by any audit-side strategy and the
report should accept them. Going lower requires either (a) the user
manually overriding the verdict, or (b) the source publishing the event
again on a non-social URL.

### Phase 5: Unified Report

Generate the unified report via the committed script. It reads
`tmp/audit-merged.json`, groups by source, computes per-source accuracy for all
four verdicts (excluding unverifiable rows from each denominator), and writes to
`docs/audits/event/YYYY-MM-DD.md` (today's UTC date, so yesterday's before 08:00
SGT; a second run on the same date overwrites the file):

```bash
cd apps/scraper && pnpm tsx scripts/generate-audit-report.ts
# logs the output path; ~700 lines of markdown depending on issue count.
```

The resulting report **MUST match the format of the canonical baseline at
`docs/audits/event/2026-05-01.md` exactly** so report-to-report diffs (via
`scripts/diff-audit-reports.ts` and visual review) line up. The format below
mirrors that baseline column-for-column (the occurrence table has one column
more, `Permanently Unverifiable`). If the baseline ever changes its
structure, update this template AND `scripts/generate-audit-report.ts` together.
The script does not write the `Suggested …` sections: add them by hand. It always
writes "5 parallel subagents" and "100% coverage": correct the number, and get
`Unchecked` to 0 in Phase 3 first. It ends the report with a `## DeepSeek Calls` section.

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
denominator. `no_source_url` counts as unverifiable, and so does a date,
occurrence or price verdict that is not in the Phase 2 list. A recurring event
without an occurrence verdict is unverifiable too.)

### Date/Time Issues by Source

For each source with errors, a `#### {source} (N issues)` sub-section, then a
table:

| Title | Issue | DB Start | Actual Start | Detail |
| ----- | ----- | -------- | ------------ | ------ |

Title is a markdown link to `source_url` with affiliate / utm params preserved
(reuse the value from `tmp/audit-merged.json`). Issue is one of `wrong_date`,
`wrong_year_off_by_one` (both counted under `Wrong Date`), `wrong_time`,
`wrong_end_time` (both under `Wrong Time`). List ALL events individually —
never summarise with "N more". Every title MUST be a clickable link.

### Confirmed Unverifiable Events (N total)

| Title | Source | Issue | Detail |
| ----- | ------ | ----- | ------ |

Events that failed both the initial pass AND the retry, in one table. It shows
the first 50; the last row then says `_(N more)_`. Used for triaging which sources need a better
verifier (audit-side) vs better scraper (scraper-side).

---

## Occurrence Accuracy (recurring events only)

Denominator is the recurring subset whose date/time verdict is `correct`
(excludes `skipped_datetime_wrong`).

| Source | Recurring | Correct | Missing | Extra | Wrong Time | Empty | Unverifiable | Permanently Unverifiable | Skipped (DT wrong) | Accuracy |
| ------ | --------- | ------- | ------- | ----- | ---------- | ----- | ------------ | ------------------------ | ------------------- | -------- |

(One row per source with at least one recurring event or session verdict. Sources where the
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

### Critical: occurrence_empty events (N)

Events flagged `is_recurring=true` but with zero rows in `event_occurrences`.
These indicate occurrence-generation failures in the scraper pipeline. List
as bullets with title (markdown link), source, and the source schedule that
should have been generated.

### Suggested fixes

- **Cluster of `occurrence_missing` on one source** → `parseOccurrenceText()` does
  not read all of that source's schedule format, OR the recurring schedule
  prose isn't being passed to `attachPendingOccurrences()` (esplanade, eventbrite,
  luma, meetup, sportshub; gbtb, mandai, natgallery and sistic build their sessions
  themselves). Check the source's scraper file in `apps/scraper/src/sources/`
  (gbtb = `gardens-by-the-bay.ts`, natgallery = `national-gallery.ts`,
  sportshub = `sports-hub.ts`, visitsg = `stb.ts`, the others `{source}.ts`).
- **`occurrence_empty`** → an event without sessions should have lost its flag
  (`demoteOrphanRecurring()` in `lib/occurrences/persist-occurrences.ts`). Read the
  run log for a failed write of its sessions or of that flag.
- **`occurrence_extra`** → a run that reads sessions replaces the whole stored set, so
  either the parser reads dates that are no sessions, or the last runs read none and
  the old set stayed.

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
The issue tables of category and price show the first 60 events; the last row
then says `_(N more)_`.

### category wrong (N)

| Title | Source | Current | Suggested | Reason |
| ----- | ------ | ------- | --------- | ------ |

Events with a specific tag that is clearly wrong. Same column spec as above.

### category wrong free (N)

| Title | Source | Current | Suggested | Reason |
| ----- | ------ | ------- | --------- | ------ |

Events whose `free` tag disagrees with the source price (paid event tagged
free, or free event tagged paid). Same column spec.

### Suggested keyword updates

If patterns emerge (e.g. "many comedy shows tagged `others`"), suggest concrete
additions to `apps/scraper/src/lib/category/categorize.ts`.

---

## Price Accuracy

| Source | DB Count | Correct | Missing | Wrong | is_free Mismatch | Unverifiable | Permanently Unverifiable | Accuracy |
| ------ | -------- | ------- | ------- | ----- | ---------------- | ------------ | ------------------------ | -------- |

(Accuracy denominator excludes `Unverifiable / Permanently Unverifiable` rows. One row per source,
sorted by accuracy ascending — worst first. Last row **TOTAL** bolded.)

### price missing (N)

| Title | Source | DB price (min–max) | DB is_free | Actual price | Actual is_free | Detail |
| ----- | ------ | ------------------ | ---------- | ------------ | -------------- | ------ |

Events where DB has `price_min/max = null` but the source page shows a
numeric price.

### price wrong (N)

(Same column spec — when both have prices but they differ by > $1 SGD.)

### is free mismatch (N)

(Same column spec.)

Events where the `is_free` flag disagrees with the source page.

### Suggested fixes

Common patterns from prior audits:
- DB_MISSING clusters → the source needs a price-extraction handler. Reference the
  existing per-source handlers (GBTB, NParks, SportsHub, Eventbrite per-event API,
  OnePA, NatGallery) as templates.
- IS_FREE_MISMATCH on Meetup → `feeSettings` was empty and the fee is only in the
  description; review `extractMeetupPriceFromText()` in `lib/handlers/meetup-price.ts`.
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
- Date/time correct: N (X%) | wrong_date: N | wrong_time: N | confirmed unverifiable: N
- Occurrences (eligible: E) correct: N (X%) | missing: N | extra: N | wrong_time: N | empty: N | unverifiable: N | permanently unverifiable: N | skipped (datetime wrong): N
- Category correct: N (X%) | wrong: N | missing: N | wrong_free: N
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
- **Occurrence errors** — `parseOccurrenceText()` in `apps/scraper/src/lib/occurrences/occurrence-text-parser.ts` (or the per-source caller) is the first place to look for `occurrence_missing` / `occurrence_wrong_time`. `attachPendingOccurrences()` (`apps/scraper/src/lib/occurrences/pending-occurrences.ts`) sets the flag and the sessions for the sources that call it (list in the report's "Suggested fixes"), and `applyOccurrenceAutoFix()` (`occurrence-backstop.ts` next to it) is the DeepSeek fallback. For `occurrence_empty`, look at the writes in `persist-occurrences.ts` next to them. The actual session generation lives in `generateOccurrences()` (`apps/scraper/src/lib/occurrences/occurrence-generator.ts`); persistence is `upsertOccurrences()` in `apps/scraper/src/lib/store/upsert.ts`. It replaces the whole set of an event whenever a run reads sessions, so for `occurrence_extra` look for dates the parser takes for sessions, or for a schedule the last runs could not read.
- **Category errors** — update keywords in `apps/scraper/src/lib/category/categorize.ts` per the report's "Suggested keyword updates" section.
- **Price errors** — extend the per-source price extraction in `apps/scraper/src/sources/{source}.ts` and/or add detail-page enrichment matching the patterns in `apps/scraper/src/lib/audit/price-verify.ts` (the page reading) and `price-verify-io.ts` (the fetching).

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
cd apps/scraper && pnpm run audit:diff 2026-05-01.md 2026-05-02.md
# or pass full paths if outside docs/audits/event/
```

It writes a markdown table to stdout — paste into the PR description / commit message to make the regression-vs-improvement story explicit.
