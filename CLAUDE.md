# CLAUDE.md

## Language

Always reply in Chinese (中文) when working in this project, regardless of the language of the user's message. Code, identifiers, file paths, commit messages, and shell commands stay in English — only the prose explanation around them is in Chinese.

## Project Overview

SG Today is a Singapore event discovery platform. It scrapes events from 15 sources and displays them via a Next.js web app. Monorepo managed by Turborepo + pnpm.

**Live:** https://sgtoday.sg

## Where the detail lives

This file is a summary and is loaded into context on every session — keep it short. Anything that needs more than a few lines belongs in one of these, and each one is the authority on its area:

| Doc | Covers |
| --- | --- |
| `docs/scraper-workflow.md` (+ `.zh-CN.md`) | End-to-end scraper pipeline, the self-healing rule-learning loop, per-source playbook (listing endpoint, date/price signals, known risk tags). **Read before adding a source or debugging a wrong date.** |
| `docs/data-pipeline.md` | Learned-rule safety & sandboxing, DeepSeek call accounting + cost model, date/price/category extraction internals, DB tables & cache invariants, env vars |
| `docs/web-architecture.md` | Admin pagination, `getEvents()` query layer, frontend features |
| `docs/deployment-and-ops.md` | CI gate, Cloudflare Pages build, scraper cron, local shadow-Supabase audit, social generator, E2E, i18n |
| `docs/data-quality-rules.md` | Data-quality rules |
| `docs/e2e-test-spec.md`, `apps/web/e2e/README.md` | E2E cases + conventions (required reading before writing E2E) |
| `docs/roadmap.md` | Roadmap |
| `docs/project-history.md` | Every feature, improvement, bug fix and refactor since 2026-04-04, grouped by type, with commit hashes |

**Bilingual rule:** editing `docs/scraper-workflow.md` REQUIRES updating `docs/scraper-workflow.zh-CN.md` in the same commit. Partial updates are forbidden.

## Commands

```bash
pnpm dev              # Start all apps (web + scraper watch)
pnpm build            # Build all apps
pnpm lint             # oxlint across all apps
pnpm typecheck        # tsc in every package and worker, plus apps/scraper/scripts and tests
pnpm test             # vitest across all apps

# Web app
cd apps/web && pnpm dev           # Next.js dev (Turbopack)
cd apps/web && pnpm build         # Next.js production build
cd apps/web && pnpm test:e2e      # Playwright E2E tests (auto-starts dev server)
cd apps/web && pnpm test:e2e:ui   # Playwright interactive UI mode

# Scraper
cd apps/scraper && pnpm test      # Run scraper tests
cd apps/scraper && pnpm test:coverage  # Run with coverage report
cd apps/scraper && pnpm tsx src/sources/eventbrite.ts  # Run single scraper

# Social media post generation — ALWAYS via skill, never the CLI.
#   /sg-today-rednote weekend essentials
#   /sg-today-instagram family
# See docs/deployment-and-ops.md §3. Do NOT call `pnpm generate:social`.
# Default = direct design (model writes HTML slides, social:render-html gates them).
# The P×S code-library pipeline is kept as /sg-today-{rednote,instagram,weekly-batch}-fixed.
```

**Pre-commit gate:** `/sg-today-precommit-checks` runs tsc + lint + unit + Playwright and reports a green/red summary.

## Layout

- `apps/web` — Next.js 15 App Router frontend, Tailwind v4, client-side Supabase
- `apps/web/app/admin/` — Admin panel (Supabase Auth): review flagged events, manage rules
- `apps/scraper` — TypeScript scrapers (tsx), one file per source in `src/sources/`
- `apps/scraper/src/lib/` — Shared code, one directory per duty: `run`, `store`, `dedup`, `health`, `digest`, `fetch`, `jsonld`, `dates`, `occurrences`, `rules`, `autofix`, `deepseek`, `category`, `price`, `onsale`, `audit`. A new file goes into one of them; nothing sits at the top level
- `apps/scraper/src/lib/handlers/` — Source-specific edge case handlers
- `apps/scraper/src/social/` — Social post generator (direct design: model-written HTML rendered by `social:render-html`; P×S SVG library in `src/social/legacy/`)
- `apps/web/e2e/` — Playwright E2E specs
- `packages/types` — Shared types: `Event`, `Venue`, `EventInsert`, `ScraperEvent`, `OccurrenceInsert`, `DateFormatRule`, `DeepSeekResponse`
- `packages/supabase-client` — `getEvents()` dual-path query, `getConcerts()` (see `docs/web-architecture.md`)
- `packages/analytics` — GA4 tracking abstraction (`trackEvent()`)
- `packages/rule-safety` — Static safety gates for DeepSeek-learned rule bodies and regexes
- `packages/integrations` — `sendResendEmail()`, used by the digest, the web mail routes and the worker alerts
- `supabase/migrations/` — DB migrations

## Code Conventions

- **Package manager:** pnpm only. Never use npm or npx.
- **Linting:** oxlint (not eslint). **Formatting:** oxfmt (not prettier).
- **Module type:** `apps/scraper` uses ESM (`"type": "module"`), imports need `.js` extension
- **Commit style:** Conventional commits (`feat:`, `fix:`, `docs:`, `refactor:`)
- **No AI attribution:** Never include Co-Authored-By or Claude/AI mentions in commits
- **TDD always:** Every change — bugfix, feature, refactor — follows test-driven development. Write a failing test first (unit for `lib/`/components/route handlers; e2e for UI-level), watch it fail for the right reason, then implement until green. Never ship code without a test that would have caught the bug. Update existing tests when the spec legitimately changes; don't update them just to make red turn green.
- **Language:** TypeScript throughout, strict mode
- **Internal `<Link>`:** import from `@/i18n/navigation`, NOT `next/link` (auto-prefixes locale; enforced by `apps/web/scripts/check-link-imports.sh`, which `pnpm lint` runs)
- **Never call the DeepSeek API without asking first.** When investigating or reproducing a bug, any live DeepSeek request — a replay script, running a scraper or `extractOnSale`/`applyDateAutoFix` with `DEEPSEEK_API_KEY` set, a variance test — needs explicit user permission beforehand. Say what you'll send, how many calls, and the rough token cost, then wait. Reading code, cached rows, fetched pages and digests is fine without asking.
- **Adding a category requires a migration** — `category_keywords.category` has a CHECK constraint and a violation fails the whole request, losing the event batch. Full checklist in `docs/data-pipeline.md` §3.

### Scraper logic changes — ADD-only by default, modify/remove with care

When changing scraper rules, parsers, allow-lists, regex/keyword tables, source-aware defaults, or handler dispatch in `apps/scraper/`:

- **ADD is safe by default.** New allow-list entries (e.g. `VENUE_PATTERNS` in `visitsg-venue.ts`, `CATEGORY_KEYWORDS` in `categorize.ts`), new source handlers, new fall-through branches typically widen coverage without disturbing existing rows. Add the entry, add a test, run the suite — green = ship.
- **MODIFY and REMOVE need a second look.** The current rule almost always exists because a real event tripped over the prior shape. Before touching one:
  1. `git blame` the line and read the introducing commit's body. If it references an audit event, check `docs/audits/event/*.md`.
  2. Search `apps/scraper/tests/` for tests that would fail. A regression test exists for most rules.
  3. Ask: "can I ADD a more specific rule that wins ahead of this one instead of editing it?" Per-source overrides, extra regex alternatives, or earlier-fallback handlers are usually cheaper.
  4. If you must modify/remove, write a test capturing the OLD behaviour you're deliberately changing, so a future reader sees it was intentional.
- **The failure mode is real.** "Made the date regex more permissive" landed twice and twice broke an NParks/SISTIC corner case the tight regex was guarding. "Removed the `is_free` short-circuit because it looked redundant" dropped 4 NParks free-admission events. The previous author already considered the obvious simplification and chose not to take it.

The bar is: ADD without ceremony; MODIFY/REMOVE only with the four-step audit documented in the PR description.

### Scraper failures must never be silent — a 200 is not a working scraper

**Never suppress, filter, or soften a scraper warning. Every failure signal goes in the digest email.** On 2026-08-24 six sources were found reporting zero events in byte-identical digests — sportshub dead 60 days, esplanade 56, heritage 41, mandai 39 — while every `scraper_runs` row said `status: "success"` with an empty `error_message`, and every CI run was green. Four rules follow from it — the fourth added 2026-09-03, when a failure shape turned out to be invisible to the first three:

1. **A zero from a substantial page body is a defect, not a quiet day.** Log at `error` level naming the markup you expected; where a zero is never legitimate, **throw** rather than return `{found: 0}`.
2. **Never swallow a fetch failure.** A bare `catch { return null }` made a CloudFront 403 identical to an empty listing — and a parse break and an access block need opposite fixes. Route non-OK statuses and network errors through `recordFetchFailure` (`lib/health/fetch-failure-stats.ts`).
3. **A warning needs a duration.** Day 1 and day 60 rendered the same line, so it read as background noise. `lib/health/zero-streaks.ts` counts consecutive dry SGT days from `scraper_runs`; past `ZERO_STREAK_ALERT_DAYS` the subject line escalates. Fetch failures and structure warnings get theirs from `lib/health/health-history.ts` (`scrape_health_snapshots`): each line says NEW or N days running, and what changed since the last run.
4. **A row can go stale while the source looks healthy.** The three rules above all detect "the source stopped working". They cannot see a source that works fine while SPECIFIC rows quietly stop tracking reality: `UNIQUE(source, source_id)` treats an upstream slug as a permanent identity, so when a CMS changes how it generates slugs the upsert creates NEW rows and never touches the old ones — which keep `status: "active"` and a future `start_time`, so they stay on the site, unmaintained. thekallang did this on 2026-08-24 and 9 rows were live 71 days later with no alert (BTS among them, start date a day off the live listing). `lib/store/abandoned-rows.ts` reports them (`reportAbandonedRows`, run after the upsert for the 8 of 15 sources that declare `listing: "complete"`, and skipped, with a digest line, when the run read only part of the listing; which and why in `docs/data-pipeline.md` §5) and `scripts/retire-abandoned-rows.ts` repairs them (sportshub only so far).

`KNOWN_EMPTY_SOURCES` narrows the alert **without hiding anything** (activesg is a deliberate stub, reported under "Expected empty"). Do NOT add a source there to quiet a real outage — a guard test pins the genuinely-broken ones out of the set. The same goes for `truncation: "upstream"` on a structure warning: a listing ceiling we chose not to pass (luma's ToS), reported every run under "Listing truncated" but kept out of the subject line. A guard test pins luma as its only caller; our own fetch caps are `"budget"` and still escalate, except the ones the owner chose (`"chosen"`, listed in `CHOSEN_LIMITS`): those are reported every run and never escalate. Full history and per-source diagnoses: `docs/data-pipeline.md` and `docs/scraper-workflow.md`.

## Architecture in one page

**Scraper.** GitHub Actions, `Asia/Singapore`: ONE daily job at `03:00`, **dispatched by the Cloudflare worker `workers/scraper-trigger`** — its 05:00 watchdog re-dispatches and emails when no run exists, and emails when only the Actions backup ran (a dead token) (Actions' own cron started it 5–20h late and dropped it twice in 2026-12, so scraper.yml keeps it only as a guarded backup; the worker does NOT auto-deploy) — scrape (all 15 sources, then the Eventbrite ToS purge, category-fix flush, and ONE digest email) → cross-source dedup, sequenced in-process by `lib/run/run-daily.ts`. dedup's own `04:00` slot merged in on 2026-08-28 after Actions delayed the scrape trigger 7h26m and then dropped the dedup trigger; dedup still runs when scrape throws, and the job exits 1 so a dead step never reads as green. Source inventory is `ALL_SOURCES` in `lib/run/orchestrator.ts`, pinned by a test to `SCHEDULES` in `lib/run/scraper-schedule.ts` — adding a source needs a row in both. A source that cannot be fetched at all (as heritage.sg was until its sources were deleted on 2026-12-25: it 403s datacenter IPs) is removed from `ALL_SOURCES` and marked `group: "disabled"` in `SCHEDULES` — NOT added to `KNOWN_EMPTY_SOURCES`, which is for sources we still request. Per-source flow: the source's `collect()` fetches and returns its events, and `defineSource` (`lib/run/source-run.ts`) ends every run the same way — `upsertEvents()`, occurrences, abandoned-row report; a source never calls these itself (guard test). All date/time parsing lives in `lib/`. `upsertEvents()` dedupes via `UNIQUE(source, source_id)`. DeepSeek runs **inline** during the scrape (`date-backstop.ts`, `price-backstop.ts`, `occurrence-backstop.ts` in `lib/`, plus per-source inline calls) — there is no post-scrape DeepSeek cron.

**Date/time.** Unified entry point `extractDateTime()` in `date-handler.ts`. Handler chain: DB rules (`date_format_rules`) → shared parsers → per-source handlers → scraper fallback → DeepSeek inline. SGT↔UTC arithmetic goes through the Luxon wrapper `lib/dates/sgt-time.ts` — never raw `new Date(string)`, manual `+8h`, or `Intl` for zone conversion.

**Web.** Next.js 15 App Router on Cloudflare Pages, auto-deploying from `main`. Every public page is PRERENDERED (`force-static`; Free-plan CPU cap, and edge SSR streams `<title>`/canonical into `<body>`, where Google ignores them) — so a query param is read in the client through `useRenderSearchParams()` / `useUrlState()` (`lib/url-state.ts`; the hydrating render sees the build's empty query), client components read the clock via `useNow()` (`lib/render-clock.tsx`), server next-intl calls name their locale, filter state is written with the native History API (`lib/url-state.ts`, never `router.replace`), and `build:cf` fails if a page falls back to SSR (`docs/deployment-and-ops.md` → "Prerendered pages"); markdown content negotiation on `Accept: text/markdown`; next-intl with English at `/` and Chinese at `/zh`. Admin list pages MUST page their reads (PostgREST clamps at 1000 rows).

**Database.** Supabase PostgreSQL + PostGIS. Main tables: `events`, `venues`, `categories`, `scraper_runs`, `scrape_health_snapshots`, `date_format_rules`, `event_occurrences`, `deepseek_date_cache`, `deepseek_category_cache`, `category_keywords`, `price_patterns`.

**DeepSeek output ceilings + thinking mode.** Every call sets `max_tokens` (absent once, and one event burned 10,750 tokens for nothing). But a ceiling calibrated against a REASONING trace cannot hold: category per-event output moved ~727 → ~1,274 → ~1,382 over three days with no prompt change, and `CATEGORY_MAX_TOKENS_PER_EVENT` truncated an 8-event batch a day after being sized. So the category batch sends **`thinking: {type: "disabled"}`** (measured −96%, quality held; `reasoning_effort: "low"` is NOT a substitute) and its ceilings are ~10× a bounded answer. **On the date path thinking is granted per TEXT SHAPE** (`lib/deepseek/date-thinking-policy.ts`): a single date or plain range answered 12/12 with reasoning off, a multi-date list 8/12 and a list-of-ranges 0/6 — at confidence 90-95, above the apply threshold, so a wrong answer gets written. Cheap mode is opt-in per shape and the policy **fails safe** for anything unrecognised; `occurrence` and `learn` always think. Two rules: **`usage.reasoning` is the first thing to read when a bill moves** — non-zero on a thinking-disabled call means thinking came back on, and the ceiling is a symptom, not the cause. And **moving `DATE_MAX_TOKENS` REQUIRES clearing the stale truncation negatives** (`confidence = 0 and start_time is null`), or the raise is a no-op for 60 days. Details: `docs/data-pipeline.md` §3.

**Two cache invariants worth knowing before you touch either cache** (details in `docs/data-pipeline.md` §3): `created_at` MUST be written explicitly on every upsert — the column default only fires on INSERT, so a conflicting upsert kept the original value and an expired row could never be revived. And **confirming answers must be cached**, not just corrections — caching only changes IS the bug that re-billed 89% of suspicious events every run.

## Environment

`.env` at project root (not committed). `apps/web` has no `.env` of its own — `next.config.ts` loads the root one via `lib/root-env.ts`, filling only variables the process lacks (a real env var always wins, so Cloudflare/CI are untouched). Without it every Supabase-backed page rendered its empty state and the E2E suite silently skipped 9 tests; see `docs/deployment-and-ops.md` §4.

- Required: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
- **`ADMIN_EMAILS`** (comma-separated) — mandatory for admin access; `requireAdmin` is **fail-closed**, so an unset list rejects every `/admin/api/*` request. Distinct from `ADMIN_EMAIL` (singular), which is only the Resend recipient.
- Optional: `EVENTBRITE_API_KEY`, `NEXT_PUBLIC_GA4_MEASUREMENT_ID`, `DEEPSEEK_API_KEY`, `RESEND_API_KEY`, `ADMIN_EMAIL`, `RESEND_FROM`

Full list incl. DeepSeek tuning: `docs/data-pipeline.md` §4.

## Test coverage

5,362 scraper unit tests (310 files), 1,414 web unit tests (123 files). Scraper 95.2% statements / 89.3% branches / 95.9% functions. Web `lib/` 94.4% statements, whole web app 77.3%. E2E: 83 Playwright tests in 22 files, the gate and prewarm setups included (desktop/mobile split via `testMatch`/`testIgnore`). Measured 2026-12-22 with `pnpm test:coverage` and `playwright test --list`. Date accuracy 94.6% verifiable (audit 2026-06-06), category 98.9%, price 94.4%, composite health 96.0%.
