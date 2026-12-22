# Module guide

This directory describes what each part of the repo does and where each file lives. It describes the code on `main` at commit `d5e0f666`, and it is the first step of the refactor tracked in [issue #69](https://github.com/xfsnowind/sg-today/issues/69).

Each module doc has the same sections: entry points, how it works, a file map with every source file, data shapes, invariants, and known overlap. The existing docs under `docs/` stay the authority on behavior and history. The module docs link to them instead of repeating them.

## The modules

| Doc | Covers | Duplication and dead-code findings | Structure findings |
| --- | --- | --- | --- |
| [scraper-pipeline.md](scraper-pipeline.md) | `apps/scraper/src/index.ts`, `runner.ts`, `dedup.ts`, `audit.ts`, the 17 files in `src/sources/`, `src/scripts/`, and the run, fetch, upsert, health, and digest files in `src/lib/` | [PIPE-01 to PIPE-21](../refactor/findings/scraper-pipeline.md) | [SSRC-01 to SSRC-13](../refactor/findings/structure-scraper-sources.md) for `src/sources/`, [SRUN-01 to SRUN-12](../refactor/findings/structure-scraper-run.md) for the rest |
| [scraper-dates-and-rules.md](scraper-dates-and-rules.md) | Date, time, and occurrence parsing, learned date rules, JSON-LD readers, and the per-source date handlers in `src/lib/handlers/` | [DATE-01 to DATE-14](../refactor/findings/scraper-dates-and-rules.md) | [SEXT-01 to SEXT-14](../refactor/findings/structure-scraper-extraction.md) |
| [scraper-price-category-deepseek.md](scraper-price-category-deepseek.md) | Price, category, and on-sale extraction, the three DeepSeek caches, and every DeepSeek call | [PCD-01 to PCD-16](../refactor/findings/scraper-price-category-deepseek.md) | [SEXT-01 to SEXT-14](../refactor/findings/structure-scraper-extraction.md) |
| [scraper-social.md](scraper-social.md) | `apps/scraper/src/social/`: selection, direct-design HTML gates, RedNote, Instagram, Facebook group posts, and the legacy SVG library | [SOC-01 to SOC-18](../refactor/findings/scraper-social.md) | [SSOC-01 to SSOC-14](../refactor/findings/structure-social-scripts.md) |
| [scripts-and-ci.md](scripts-and-ci.md) | `apps/scraper/scripts/`, root `scripts/`, the three GitHub workflows, husky hooks, and lint and format config | [OPS-01 to OPS-13](../refactor/findings/scripts-and-ci.md) | [SSOC-01 to SSOC-14](../refactor/findings/structure-social-scripts.md) |
| [packages-workers-database.md](packages-workers-database.md) | `packages/*`, the three Cloudflare workers, and the schema that the 23 migrations produce | [PWD-01 to PWD-15](../refactor/findings/packages-workers-database.md) | [SWL-01 to SWL-19](../refactor/findings/structure-web-lib-packages.md) |
| [web.md](web.md) | `apps/web`: public pages, admin panel, API routes, components, `lib/`, i18n, and middleware | [WEB-01 to WEB-25](../refactor/findings/web.md) | [SWC-01 to SWC-21](../refactor/findings/structure-web-components.md) for components, [SWL-01 to SWL-19](../refactor/findings/structure-web-lib-packages.md) for the rest |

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

Measured on 2026-12-22, on the branch `refactor/dedup-consolidation` at `8318bc97`. The numbers describe the product code on `main` at `d5e0f666`, which that commit carries unchanged. The scripts under `scripts/refactor/` leave themselves out, except in the knip row. Regenerate every number with one command:

```
scripts/refactor/baseline.sh
```

| Measure | Value | What it counts |
| --- | --- | --- |
| Exact clones, production code | 161 clones, 4,079 lines, 4.50% of 90,698 scanned lines | jscpd 4.3.0, a clone is at least 8 lines and 70 tokens that match token for token. Tracked files only, tests excluded |
| Exact clones, test code | 144 clones, 2,391 lines, 2.73% | Same thresholds, over the six test directories |
| Unused files | 39 | knip 5.88.1 with default config. Includes entry-point scripts that a skill runs by path. The run also lists the six files under `scripts/refactor/`, which are not counted here |
| Unused exports and types | 120 exports, 152 types | knip, same run |
| Scraper source files that only tests import | 36 files, 7,080 lines | `scripts/refactor/unreachable.mjs`. A lower bound: a dead script still counts as an entry point |
| Files over 500 lines | 48 of 451 | `scripts/refactor/structure.mjs`, production `.ts` and `.tsx` files |
| Functions over 80 lines | 188 of 2,245 | Same script. Named functions only. A nested function also counts inside its parent |
| Functions with more than 25 branches | 86 | Same script. A branch is an `if`, loop, `case`, `catch`, `?:`, `&&`, `||`, or `??` |
| Functions with more than 5 parameters | 28 | Same script |
| Components with 8 or more hooks | 19 | Same script. Counts calls to `use*` inside one component |
| Tests | 460 files, 6,613 tests, 109,901 lines, 29 skipped | `scripts/refactor/test-inventory.mjs`, a static count of `it(` and `test(` declarations. A test that a loop generates counts once |
| Module mocks in tests | 550 `vi.mock` calls | Same script |

Read the clone percentage with its limits in mind. jscpd finds text that was copied. It cannot find one job that was written several times in different words, and that kind is most of what the findings list. The clone lines also sit in few places: `apps/scraper/scripts` holds 2,525 of the 4,079 lines and `apps/web/app` holds 1,109.

## How the work is organised

Issue #69 is the overview. The work is split into 35 work units, one ticket and one branch target each, in eight phases: tests, layout, shared primitives, scraper, web, social and scripts, risky parser merges, dead code. Every one of the 215 findings has exactly one destination, and its detail is in the ticket of its work unit. Seven of them have nothing left to do, because a defect fix already did the work. The files under `docs/refactor/findings/` are the English originals.

| Rule | Where |
| --- | --- |
| Dead code is frozen until the last phase | [frozen-dead-code.md](../refactor/frozen-dead-code.md) |
| Tests assert behavior before a module is reshaped, and the E2E suite is completed | [refactor-test-plan.md](../test-plans/refactor-test-plan.md), [e2e-completion-plan.md](../test-plans/e2e-completion-plan.md) |
| A defect is fixed on its own branch, never inside a refactor PR | Issue #69, section 缺陷 |
| Each PR is green on its own and changes no behavior | Issue #69, section 原则与门槛 |
| Refactored web code follows the skills under `.agents/skills/frontend/` (react, next, design). Where a skill and a project rule disagree, the project rule wins | Issue #69, section 原则与门槛, and the 技能对照 section of each web ticket |

## What the analysis found

Two passes read the code. The first looked for dead code and duplication and wrote 122 entries in seven files, three of them added after the defect fixes were merged. The second looked at the shape of methods, components, utils, and module boundaries and wrote 93 entries in six files. Each entry names every site, the evidence, a target shape, a size, a risk, and a verdict of do, maybe, or leave. Five kinds of problem account for almost all of them.

**Code whose shape makes it hard to change.** The refactor exists mainly for this group. The recurring shapes are these:

| Shape | Examples | Findings |
| --- | --- | --- |
| One function does several jobs in sequence with shared mutable locals | `scrapeSportsHub` (718 lines, 128 branches), `scrapeEventbrite` (493), `upsertEvents` (382), `getEvents` (373), `processAutoFix` (288), `dedup` (217) | SSRC-03 to SSRC-08, SWL-01, SEXT-02, SRUN-04, SRUN-05 |
| One component holds URL state, derived values, effects, and markup | `HomeClientInner` (696 lines, 27 hooks), `DateRangePicker` (629, 26), `EventCard` (592, 21) | SWC-01 to SWC-11 |
| A rule every caller must remember and nothing enforces | The end of a scrape (upsert, occurrences, abandoned rows, failure record), a `max_tokens` on every DeepSeek call, a fetch cap that reports nothing | SSRC-01, SSRC-02, SEXT-01, SEXT-14 |
| State kept in module-level variables or in several booleans | Seven per-run stores with different reset points, four copies of the home URL filters, three booleans for one open panel | SRUN-03, SWC-01, SWC-10 |
| Output built by re-reading other output | The HTML digest re-parses the text digest | SRUN-01, SRUN-02 |
| Branch chains that are a table or a state machine | `readAvailability` (66 branches, one per source), the Facebook publish flow kept in two JSON files, the date handler chain | SSOC-02, SSOC-03, SEXT-06 |
| External data used without a parse step | DeepSeek answers, JSON-LD, upstream API JSON, admin request bodies | SEXT-04, SSRC-09, SWL-09 |
| Logic in the wrong layer | Parsing inside source files, decisions inside `main()` of scripts, session models inside admin page files | SSRC-03 to SSRC-10, SSOC-06, SSOC-09, SWL-04 to SWL-07 |
| A flat directory that hides which files belong together | `apps/scraper/src/lib/` (74 files), `apps/web/lib/` (51 files) | SRUN-10, SWL-13, SWL-17 |

**Code that nothing runs.** This is the largest group by line count. The estimates in the findings sum to about 28,800 source lines and about 5,400 test lines. None of it is removed during the refactor: some may be kept on purpose, so it is frozen and decided item by item in the last phase. The list and the rules are in [frozen-dead-code.md](../refactor/frozen-dead-code.md). The main blocks are five superseded price-audit scripts (OPS-01), five retry agents that one newer script replaced (OPS-02), the old canvas and SVG social generators and their 17 layouts (SOC-01, SOC-02, SOC-03), the OnePA handlers that lost their caller on 2026-05-20 (DATE-01, PCD-07), and an admin page that no link reaches (WEB-01).

**One job written several times.** The repeats that cross module lines are these:

| Job | Copies | Findings |
| --- | --- | --- |
| Page through a Supabase table until the count is reached | 10 or more. Three still stop on a short page, which is correct only while the page size equals the server cap of 1,000 | PWD-01, PIPE-05, PCD-06, WEB-06, OPS-07 |
| Convert between SGT and UTC, or get the SGT day | Scraper, social, web, and two workers (`ig-publisher`, `scraper-trigger`) each have hand-written copies | DATE-05, PIPE-11, PCD-13, SOC-07, WEB-13, PWD-04 |
| Build and send a DeepSeek request | Four request literals in the scraper (date, price, category, on-sale) and a fifth in `apps/web/lib/admin-deepseek.ts` for the two admin routes | PCD-02, PCD-04, PIPE-09, PWD-03, WEB-04 |
| Fetch a page and record the failure | Thirteen source files each carry a copy, and detail-page sweeps add `recordSweepFailures`. eventbrite and meetup throw instead | PIPE-01, PIPE-07, PIPE-08 |
| Expand a recurring schedule into occurrences | Pasted into six to eight sources | PIPE-02, DATE-02 |
| Declare a row or report type | `extraction_report`, `category_keywords`, the category id list | PWD-02, PWD-06, PCD-11, PCD-12, WEB-14 |
| Select events for a social post | `social-phase-a.ts` and `social-select.ts` | SOC-04, OPS-04 |
| Render a learned-rule admin list | Three pages | WEB-03 |

**Defects.** Both passes turned up bugs that are not refactoring work. Each one was verified by reproducing it with a failing test where the code can run offline, filed as its own GitHub issue, and gets its own fix branch. Issue #69 lists them. Twenty-four are open. Three wait for the owner: #124 (the unavailable path is fixed, and whether an AI answer may overwrite a `confirmed` row is undecided), #182 (`isEventOver` for an event that ends at midnight) and #183 (sportshub's UTC-midnight placeholder, PR #233 not merged). Twenty-one were found when the code was read again after the fixes, #259 to #279, and are not fixed yet: seven in date parsing (#265 to #271: sistic, eventbrite, nparks and the shared parsers), four in the visitsg and sportshub rows (#259, #261, #263, #264), four failures the digest does not report (#262 page caps, #273 to #275 dropped read errors), sistic and onepa writing `review_status` back to NULL (#272), the learned-rule sandbox (#276), the category keyword `class` (#260), the local audit (#277), and the `ig-publisher` worker and its queue view (#278, #279). Issue #69 lists what each one blocks. The module docs describe the code with every merged fix in place.

**Docs that the code contradicts.** These statements in `CLAUDE.md` and `docs/` do not match the code:

- "Scrapers are thin (fetch only)". Four of 17 sources are thin. `sports-hub.ts`, `sistic.ts`, and `eventbrite.ts` hold most of their own parsing (PIPE-14), and `stb.ts` is 815 lines.
- "Route non-OK statuses and network errors through `recordFetchFailure`". On a listing failure eventbrite and meetup throw instead, which the run does see (PIPE-01). Every other enabled source records it.
- "Web `lib/` 100%" and "55 Playwright tests". `lib/fetch-home-concerts.ts` and `lib/extract-logic.ts` have no test that imports them, and `pnpm exec playwright test --list` reports 82 tests in 21 files.
- "Internal `<Link>` ... enforced by `apps/web/scripts/check-link-imports.sh`". No `package.json` script, workflow, hook, or skill runs that script.
- `docs/web-architecture.md` says the three rule pages share `<Pager>`. `admin/price-patterns/page.tsx` does not use it (WEB-03).
- `docs/data-pipeline.md` §1 ("Generic date / price / occurrence backstops") says `applyDateAutoFix` and `applyPriceAutoFix` run inside `upsertEvents`. Only `applyOccurrenceAutoFix` runs there. §2 item 6 says correctly that four sources call `applyDateAutoFix`, and `applyPriceAutoFix` is called from `sources/stb.ts` and `sources/mandai.ts`.

## Keeping this guide true

Update the file map of a module doc in the same commit that adds, moves, or deletes a file in that module. Rerun `scripts/refactor/baseline.sh` after each refactor phase and update the baseline table.
