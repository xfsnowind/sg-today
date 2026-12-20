# Module guide

This directory describes what each part of the repo does and where each file lives. It was written on 2026-12-20 from a full read of the code at commit `72e81256`, as the first step of the refactor tracked in [issue #69](https://github.com/xfsnowind/sg-today/issues/69).

Each module doc has the same sections: entry points, how it works, a file map with every source file, data shapes, invariants, and known overlap. The existing docs under `docs/` stay the authority on behavior and history. The module docs link to them instead of repeating them.

## The modules

| Doc | Covers | Refactor findings |
| --- | --- | --- |
| [scraper-pipeline.md](scraper-pipeline.md) | `apps/scraper/src/index.ts`, `runner.ts`, `dedup.ts`, `audit.ts`, the 17 files in `src/sources/`, `src/scripts/`, and the run, fetch, upsert, health, and digest files in `src/lib/` | [PIPE-01 to PIPE-19](../refactor/findings/scraper-pipeline.md) |
| [scraper-dates-and-rules.md](scraper-dates-and-rules.md) | Date, time, and occurrence parsing, learned date rules, JSON-LD readers, and the per-source date handlers in `src/lib/handlers/` | [DATE-01 to DATE-13](../refactor/findings/scraper-dates-and-rules.md) |
| [scraper-price-category-deepseek.md](scraper-price-category-deepseek.md) | Price, category, and on-sale extraction, the three DeepSeek caches, and every DeepSeek call | [PCD-01 to PCD-16](../refactor/findings/scraper-price-category-deepseek.md) |
| [scraper-social.md](scraper-social.md) | `apps/scraper/src/social/`: selection, direct-design HTML gates, RedNote, Instagram, Facebook group posts, and the legacy SVG library | [SOC-01 to SOC-18](../refactor/findings/scraper-social.md) |
| [scripts-and-ci.md](scripts-and-ci.md) | `apps/scraper/scripts/`, root `scripts/`, the three GitHub workflows, husky hooks, and lint and format config | [OPS-01 to OPS-13](../refactor/findings/scripts-and-ci.md) |
| [packages-workers-database.md](packages-workers-database.md) | `packages/*`, the three Cloudflare workers, and the schema that the 23 migrations produce | [PWD-01 to PWD-15](../refactor/findings/packages-workers-database.md) |
| [web.md](web.md) | `apps/web`: public pages, admin panel, API routes, components, `lib/`, i18n, and middleware | [WEB-01 to WEB-25](../refactor/findings/web.md) |

Tests are covered separately in [the test audit and test plan](../test-plans/refactor-test-plan.md).

## How the modules connect

```mermaid
flowchart LR
  trigger[workers/scraper-trigger<br/>03:00 SGT] --> actions[GitHub Actions<br/>scraper.yml]
  actions --> run[lib/run-daily.ts]
  run --> sources[src/sources/*]
  sources --> extract[lib: dates, price,<br/>category, DeepSeek]
  extract --> upsert[lib/upsert.ts]
  upsert --> db[(Supabase)]
  run --> dedup[src/dedup.ts] --> db
  run --> digest[lib/email.ts digest]
  db --> client[packages/supabase-client<br/>getEvents]
  client --> web[apps/web on Cloudflare Pages]
  db --> social[src/social + scripts/social-*]
  web --> proxy[workers/image-proxy]
```

`packages/types` holds the shapes that the scraper, the web app, and the workers share. `packages/rule-safety` holds the static safety checks for rule code that DeepSeek writes.

## Baseline numbers

Measured on 2026-12-20 on branch `refactor/dedup-consolidation`. Regenerate every number with one command:

```
scripts/refactor/baseline.sh
```

| Measure | Value | What it counts |
| --- | --- | --- |
| Exact clones, production code | 163 clones, 4,135 lines, 4.68% of 88,296 scanned lines | jscpd 4.3.0, a clone is at least 8 lines and 70 tokens that match token for token. Tracked files only, tests excluded |
| Exact clones, test code | 130 clones, 2,166 lines, 2.7% | Same thresholds, over the six test directories |
| Unused files | 40 | knip 5.88.1 with default config. Includes entry-point scripts that a skill runs by path, and the four files under `scripts/refactor/` |
| Unused exports and types | 115 exports, 148 types | knip, same run |
| Scraper source files that only tests import | 36 files, 7,116 lines | `scripts/refactor/unreachable.mjs`. A lower bound: a dead script still counts as an entry point |
| Tests | 428 files, 6,169 tests, 99,387 lines | `scripts/refactor/test-inventory.mjs`, a static count of `it(` and `test(` declarations. A test that a loop generates counts once |
| Module mocks in tests | 491 `vi.mock` calls | Same script |

Read the clone percentage with its limits in mind. jscpd finds text that was copied. It cannot find one job that was written several times in different words, and that kind is most of what the findings list. The clone lines also sit in few places: `apps/scraper/scripts` holds 2,525 of the 4,135 lines and `apps/web/app` holds 1,173.

## What the analysis found

The seven findings files hold 119 entries. Each entry names every site, the evidence, a target shape, a size, a risk, and a verdict of do, maybe, or leave. Four kinds of problem account for almost all of them.

**Code that nothing runs.** This is the largest group by far. The estimates in the findings sum to about 15,500 source lines that can go now, and about 12,800 more that need an owner decision first. The main blocks are five superseded price-audit scripts (OPS-01), five retry agents that one newer script replaced (OPS-02), the old canvas and SVG social generators and their 17 layouts (SOC-01, SOC-02, SOC-03), the OnePA handlers that lost their caller on 2026-05-20 (DATE-01, PCD-07), and an admin page that no link reaches (WEB-01).

**One job written several times.** The repeats that cross module lines are these:

| Job | Copies | Findings |
| --- | --- | --- |
| Page through a Supabase table until the count is reached | 10 or more, three of them still stop on a short page | PWD-01, PIPE-05, PCD-06, WEB-06, OPS-07 |
| Convert between SGT and UTC, or get the SGT day | Scraper, social, web, and three workers each have hand-written copies | DATE-05, PIPE-11, PCD-13, SOC-07, WEB-13, PWD-04 |
| Build and send a DeepSeek request | Five call types in the scraper and two more in admin routes | PCD-02, PCD-04, PIPE-09, PWD-03, WEB-04 |
| Fetch a page and record the failure | Seven sources each carry a copy, seven more record nothing | PIPE-01, PIPE-07, PIPE-08 |
| Expand a recurring schedule into occurrences | Pasted into six to eight sources | PIPE-02, DATE-02 |
| Declare a row or report type | `extraction_report`, `category_keywords`, the category id list | PWD-02, PWD-06, PCD-11, PCD-12, WEB-14 |
| Select events for a social post | `social-phase-a.ts` and `social-select.ts` | SOC-04, OPS-04 |
| Render a learned-rule admin list | Three pages | WEB-03 |

**Defects.** Reading for duplication turned up bugs that are not refactoring work. The issue lists them as a separate track. The clearest one: `parseMultiSessionNotes` in `lib/schedule-parser.ts` computes "today" from the UTC date, so between 00:00 and 08:00 SGT it returns a session from yesterday. The daily scrape runs at 03:00 SGT.

**Docs that the code contradicts.** These statements in `CLAUDE.md` and `docs/` do not match the code:

- "Scrapers are thin (fetch only)". Four of 17 sources are thin. `sports-hub.ts`, `sistic.ts`, `eventbrite.ts`, and `stb.ts` hold most of their own parsing (PIPE-14).
- "`reportAbandonedRows`, wired at the end of each source's scrape". Only `sources/sports-hub.ts` calls it (PIPE-03).
- "Route non-OK statuses and network errors through `recordFetchFailure`". Ten of 17 source files never call it (PIPE-01).
- "Every call sets `max_tokens`". `callDeepSeekPrice` and the `ai-fix` and `session-audit` admin routes do not (PCD-01, PWD-03).
- "Web `lib/` 100%" and "55 Playwright tests". `lib/fetch-home-concerts.ts` and `lib/extract-logic.ts` have no test that imports them, and `pnpm exec playwright test --list` reports 71 tests in 20 files.
- "Internal `<Link>` ... enforced by `apps/web/scripts/check-link-imports.sh`". No `package.json` script, workflow, hook, or skill runs that script.
- `docs/web-architecture.md` says the three rule pages share `<Pager>`. `admin/price-patterns/page.tsx` does not use it (WEB-03).
- `docs/data-pipeline.md` §2 says `applyDateAutoFix` runs inside `upsertEvents`. Only `applyOccurrenceAutoFix` runs there.

## Keeping this guide true

Update the file map of a module doc in the same commit that adds, moves, or deletes a file in that module. Rerun `scripts/refactor/baseline.sh` after each refactor phase and update the baseline table.
