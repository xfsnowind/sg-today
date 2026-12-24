# Code that is kept on purpose

The last phase of the refactor deleted the code that nothing runs (#171, part of [issue #69](https://github.com/xfsnowind/sg-today/issues/69)). The owner decided item by item (#705). This file lists only what looks dead, or like a copy, and stays on purpose. Until that phase it was the list of frozen dead code, which is where the file name comes from.

| Rule | Detail |
| --- | --- |
| Do not delete these as dead code | Ask the owner first. The reason is in the table, and for the first two tables in the header of the file too. |
| A new item needs a reason | If the owner keeps something that nothing runs, it gets a header comment that says why and who uses it, and a row here. |
| Other code that nothing runs | Not kept by this list. If it goes, it goes one item per commit, with the tests that only test it. |

## Kept by the owner's decision

Nothing runs the first two. The `-fixed` skills run SOC-12, and there only the three entry scripts carry the header.

| Path | Finding | Why it stays | Who would use it | Stays with it |
| --- | --- | --- | --- | --- |
| `apps/scraper/scripts/smoke-glm.ts` | OPS-10 | The cheapest check of whether GLM has become usable since the attempt of 2026-05-05 | Whoever next considers moving the scraper from DeepSeek to GLM | `GLM_API_URL`, `GLM_MODEL` and their comment in `packages/types/src/llm-config.ts` |
| `apps/scraper/src/scripts/audit-rules.ts` | PIPE-13 | It compares every stored date with what the rule chain reads now. Do not run it with write access before it knows that a confirmed event keeps its time (PR #808) | Whoever changes the date rules or a date handler | its entry in `apps/scraper/tests/paged-reads-unique-order.guard.test.ts` |
| `apps/scraper/src/social/legacy/scripts/`: `social-render-ps.ts`, `social-check-combos.ts`, `social-verify-doc-claims.ts` | SOC-12 | The P×S SVG renderer is the fallback for direct design (owner, 2026-09-30). Last local use 2026-09-30 | `/sg-today-rednote-fixed`, `/sg-today-instagram-fixed` and `/sg-today-weekly-batch-fixed`, through `social:render-ps`, `social:check-combos` and `social:verify-docs`, and through the imports in their snippets (`legacy/ps/index.ts`, `text-metrics.ts`, `render-harness.ts`) | in `apps/scraper/src/social/`: the rest of `legacy/`, `ps/`, `render-harness.ts`, `render-kit.ts`, `slide-lint.ts`, `placement.ts`, `text-metrics.ts`, `glyph-raster.ts`, `contrast.ts`, `layouts/` (four files), and their tests in `__tests__/` and `legacy/__tests__/` |
| the database table `categories` and its seed rows (no file, so no header) | PWD-07 | The owner keeps it. Dropping it deletes data and needs a migration | Nobody today: no code reads it | `supabase/migrations/20260403000000_initial_schema.sql`, which creates it |

## Kept because it is in use

| Path | Finding | Why it stays | Before it can go |
| --- | --- | --- | --- |
| `apps/web/app/twitter-image.tsx` | WEB-09 | A copy of `opengraph-image.tsx`, but the only share image the pages have. Each page under `[locale]` sets `openGraph` without an image, and Next then drops the inherited one, so the built pages have a `twitter:image` and no `og:image` (read in the output of `build:cf`, 2026-12-25) | Give the pages an `og:image`. Next then fills `twitter:image` from it |

## Unreachable because a source is switched off

These files have no production caller because a source is switched off on purpose. Their tests stay live. `node scripts/refactor/unreachable.mjs apps/scraper` lists exactly these three.

| Path | Reason | Tests |
| --- | --- | --- |
| `apps/scraper/src/sources/heritage.ts`, `apps/scraper/src/lib/handlers/heritage-fest-date.ts` | heritage.sg CloudFront 403s datacenter IPs. `heritage-museum` and `heritage-fest` are `group: "disabled"` in `lib/run/scraper-schedule.ts`, which says to keep the source and its tests until an SG egress path exists. | `tests/sources/heritage.test.ts`, `tests/sources/heritage-fest-fixture.test.ts`, `tests/lib/handlers/heritage-fest-date.test.ts` (42 tests) |
| `apps/scraper/src/sources/reddit.ts` | `reddit` is `group: "disabled"` in `lib/run/scraper-schedule.ts` ("Temporarily disabled, low content quality"), and its line in `lib/run/orchestrator.ts` is commented out. | `tests/sources/reddit.test.ts` (8 tests) |
