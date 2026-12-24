# Scripts, CI, and tooling

This module holds everything that runs the repo but is not app or library code. It has three CI workflows, two husky hooks, four dependency-free Node scripts under `scripts/`, and 56 tracked files under `apps/scraper/scripts/`. Those scripts are CLIs. They drive the social pipeline, the `/sg-today-event-audit` skill, one-off data repairs, and brand image generation. Most real logic lives in `apps/scraper/src/`. A script parses its arguments, calls `src/`, and writes files or rows. The exceptions are the event-audit scripts, which carry their own verification logic.

Regenerate the file counts with `git ls-files apps/scraper/scripts | wc -l` (56, of which 53 are `.ts`) and `git ls-files apps/scraper/scripts | xargs cat | wc -l` (18,944 lines).

## Entry points

| Trigger | What runs | Defined in |
| --- | --- | --- |
| Push to `main`, any pull request | `ci.yml` job `ci` | `.github/workflows/ci.yml` |
| CI completes green on `main`, or `workflow_dispatch` | `deploy.yml` job `deploy` | `.github/workflows/deploy.yml` |
| Cloudflare worker `workers/scraper-trigger` dispatch at 03:00 SGT, backup cron `41 19 * * *` UTC | `scraper.yml` jobs `guard` and `scrape` | `.github/workflows/scraper.yml` |
| `git commit` | `pnpm exec lint-staged` (runs `oxfmt --write` on staged files) | `.husky/pre-commit`, `lint-staged` in root `package.json` |
| `git push` | `node --test scripts/audit-gate.test.mjs`, then `node scripts/audit-gate.mjs` | `.husky/pre-push` |
| launchd every 10 minutes | `pnpm social:fb-publish -- --due` | `apps/scraper/scripts/launchd/sg.sgtoday.fb-publish.plist`, installed by `install-fb-publish.sh` |
| A skill or a human | `pnpm --filter @sg-today/scraper <script>` or `pnpm tsx scripts/<file>.ts` | `scripts` in `apps/scraper/package.json`, skills under `.agents/skills/sg-today/` |

Root `package.json` scripts are thin aliases: `dev`, `build`, `lint`, `typecheck`, and `test` call `turbo`. `test:e2e` and `ig:queue` filter into `@sg-today/web` and `@sg-today/ig-publisher`. `format` runs `oxfmt`. `prepare` installs husky.

`turbo.json` defines five tasks that do something: `build` (outputs `.next/**`, `dist/**`), `dev` (not cached, persistent), `lint`, `typecheck`, and `test`. `typecheck` depends on `^typecheck`, so a change in `packages/types` re-runs the type check of every package that imports it instead of replaying a cached pass. `test` gets the same through `transit`, a task without a script that only carries the packages' hashes. `apps/scraper/turbo.json` adds the files outside the package that its tests import or read: the workers, the root `scripts/*.mjs`, the migrations and the workflows. Every package's `typecheck` script is `tsc --noEmit`. The scraper's also runs `tsc -p tsconfig.scripts.json`, which covers `apps/scraper/tests/` and the tracked files under `apps/scraper/scripts/`. `test` passes `PLAYWRIGHT_BROWSERS_PATH` through: turbo hides any environment variable a task does not declare, and without it `tests/scripts/social-render-html.test.ts` looks for Chromium under `$HOME` instead of in the CI image's `/ms-playwright`.

## How it works

```mermaid
flowchart LR
	push[push or PR] --> ci[ci.yml]
	ci -- workflow_run success on main --> deploy[deploy.yml]
	worker[workers/scraper-trigger 03:00 SGT] -- workflow_dispatch --> scraper[scraper.yml]
	cron[backup cron 03:41 SGT] --> guard[guard job]
	guard -- skip=false --> scraper
	scraper -- gh workflow run deploy.yml --> deploy
	deploy -- scripts/deploy-scope.mjs --> pages[Cloudflare Pages]
```

### CI and deploy

1. `ci.yml` runs in the `mcr.microsoft.com/playwright:v1.59.1-noble` container. It installs with `pnpm install --frozen-lockfile`.
2. It runs the root script tests with `node --test` on the five `scripts/*.test.mjs` files and three in `scripts/refactor/`, then `node scripts/audit-gate.mjs`.
3. It runs `pnpm typecheck` (both apps, the four packages, the three workers, and `apps/scraper/scripts/` and `apps/scraper/tests/`). Then it runs `pnpm lint`, `pnpm test`, `next build`, and the Playwright suite, and `node scripts/e2e-skip-report.mjs` prints the skip count from the suite's JSON report. The job's `PROD_DATA` is true only for a push to `main` or a PR into `main`. In any other run `next build` gets an address that refuses, and the Playwright suite is skipped (`scripts/ci-prod-data.test.mjs`).
4. `deploy.yml` runs `scripts/deploy-scope.mjs <last deployed sha> HEAD`. `needsDeploy` returns false when every changed file matches `NOT_DEPLOYED` (`apps/scraper/`). A `workflow_dispatch` always deploys.
5. When `deploy=true`, it runs `pnpm --filter @sg-today/web build:cf` and `wrangler pages deploy`.
6. When a step fails or the job runs out of time, its last step mails the owner through Resend, with the step and the run (#591).

`scripts/audit-gate.mjs` runs `pnpm audit --prod --json` up to three times. `evaluateAudit` blocks a high or critical advisory that reaches the runtime. It only warns when every path runs through `@cloudflare/next-on-pages` (`isToolchainPath`, `classifyAdvisory`). The policy is in `docs/deployment-and-ops.md` §1.

### Daily scrape

1. On a `schedule` event, the `guard` job runs `scripts/scraper-run-guard.mjs` on a sparse checkout of `scripts/` with no install. `shouldSkip` returns true when another `scraper.yml` run was created since `slotStart` (the latest 19:00 UTC). It fails open.
2. The `scrape` job runs `pnpm --filter @sg-today/scraper start -- --mode <all|scrape|dedup>` with `continue-on-error`.
3. It dispatches `deploy.yml` unless the mode is `dedup`. Then it fails the job if the scrape step failed.

### Social CLIs

Each `social-*.ts` script is a CLI over `apps/scraper/src/social/`. The weekly flow is `social:phase-a` (select every post), `social:prep` (download images into `_persist.json`), `social:render-html` (screenshot model-written HTML), and then the lints `social:caption-lint`, `social:image-lint`, and `social:variety-lint`. `social:select` is the single-post version of Phase A. The Facebook flow is `social:fb-pool`, `social:fb-cards`, `social:fb-photos`, `social:fb-lint`, and `social:fb-publish`. `social:r2-push` and `social:r2-pull` move binaries to R2 through `social-r2-shared.ts`. The pipeline is described in `docs/deployment-and-ops.md` §3.

### Event audit

`audit-local.sh` runs Phase 1 of `/sg-today-event-audit` against a local Supabase. It runs `audit:seed-rules`, `start:audit`, `audit:local`, `audit:dump-sidecars-local`, and `audit:dump-rules-local`, then `supabase stop --no-backup`. Later phases are run by the skill with `pnpm tsx scripts/<file>.ts`. `split-sistic.ts` slices Phase 2. `merge-audit-results.ts` merges agent results. `list-retry-candidates.ts` and `agent-retry-comprehensive.ts` run Phase 4. `merge-retry.ts` folds the retry back. `generate-audit-report.ts` writes the report and `diff-audit-reports.ts` compares two reports. Every artifact path comes from `PATHS` in `audit-paths.ts` and sits under `<repo-root>/tmp/`. The procedure is in `docs/deployment-and-ops.md` §2 and the skill's `SKILL.md`.

## File map

Status meanings: **live** means a named runner exists. **on demand** means only a `package.json` script names the file. **one-off** means it ran once for a dated job. **dead** means nothing runs it and its job is gone. The proof for each status is the runner column, found with `rg -l <name> package.json apps/*/package.json workers/*/package.json .agents .claude .github docs CLAUDE.md`. The date is `git log -1 --format=%cs -- <file>`.

### Social CLIs (`apps/scraper/scripts/`)

| File | Responsibility | Status and runner | Exports | Lines | Last touched |
| --- | --- | --- | --- | ---: | --- |
| `social-phase-a.ts` | Weekly batch selection, serial per job, writes `/tmp/{platform}-{theme}.json` and placeholder `post.json` | live, `social:phase-a`, `sg-today-weekly-batch` | none | 241 | 2026-12-24 |
| `social-select.ts` | Same selection (`selectPost`) for one post | live, `social:select`, `sg-today-rednote` | none | 90 | 2026-12-24 |
| `social-prep.ts` | Download Phase A images, write `_persist.json` | live, `social:prep`, `sg-today-weekly-batch`, `sg-today-rednote` | none | 114 | 2026-12-24 |
| `social-render-html.ts` | Screenshot `slides/*.html`, run `lintHtmlSlide`, write `_render.json` | live, `social:render-html`, `sg-today-slide-designer` agent | none | 174 | 2026-12-24 |
| `social-caption-lint.ts` | Gate `caption.md` files with `lintCaption`, passing each file's publish-date folder | live, `social:caption-lint`, `sg-today-slide-auditor` agent | none | 37 | 2026-12-21 |
| `social-image-lint.ts` | Gate slide geometry | live, `social:image-lint`, `sg-today-slide-auditor` agent | none | 174 | 2026-12-24 |
| `social-variety-lint.ts` | Gate cross-post variety with `checkVariety` | live, `social:variety-lint`, `sg-today-weekly-batch` | none | 54 | 2026-10-19 |
| `social-repost.ts` | Scaffold a repeat post from its source post | live, `social:repost`, `sg-today-weekly-batch` (Instagram only, paused) | none | 150 | 2026-11-14 |
| `social-reel.ts` | Compose `reel-{date}.mp4` with `generateReel` | live, `social:reel`, `sg-today-instagram` (paused) | none | 87 | 2026-10-01 |
| `social-run-stats.ts` | Measure a batch run's token cost from sub-agent transcripts | on demand, `social:run-stats` | none | 129 | 2026-12-24 |
| `social-fb-pool.ts` | Weekend and week candidate pools for Facebook groups, dropping rows whose sign-up closes before the pool's first post date | live, `social:fb-pool`, `sg-today-fb-groups` | none | 164 | 2026-12-20 |
| `social-fb-cards.ts` | Render and gate `cards.json` | live, `social:fb-cards`, `sg-today-fb-groups` | none | 55 | 2026-11-03 |
| `social-fb-photos.ts` | Download post photos from `photos.json` | live, `social:fb-photos`, `sg-today-fb-groups` | none | 79 | 2026-12-23 |
| `social-fb-lint.ts` | Gate one week of group posts | live, `social:fb-lint`, `sg-today-fb-groups` | none | 71 | 2026-12-23 |
| `social-fb-publish.ts` | `--arm`, `--due`, `--status`, `--disarm` over CDP at `localhost:3456`. `--due` records a post for a dropped or unknown group as `skipped` and goes on. The decisions are in `src/social/fb-publish.ts` | live, `social:fb-publish`, launchd job | none | 723 | 2026-12-23 |
| `social-r2-push.ts` | Upload assets to R2 | live, `social:r2-push`, `sg-today-social-sync` | `pushToR2`, `PushOpts`, `PushResult` | 150 | 2026-11-28 |
| `social-r2-pull.ts` | Download assets from R2 | live, `social:r2-pull`, `sg-today-social-sync` | `pullFromR2`, `PullOpts`, `PullResult` | 187 | 2026-11-28 |
| `social-r2-shared.ts` | Bucket, key mapping, walk, client | live, imported by push and pull | `R2_BUCKET`, `SOCIAL_ROOT`, `walkSocialAssets`, `scopePrefix`, `toR2Key`, `keyToLocalPath`, `createR2Client` | 175 | 2026-11-28 |
| `launchd/sg.sgtoday.fb-publish.plist` | launchd template with `__SCRAPER__`, `__PNPM__` placeholders | live, `sg-today-fb-groups` | n/a | 36 | 2026-11-03 |
| `launchd/install-fb-publish.sh` | Fill the template, `launchctl bootstrap`, `--uninstall` | live, `sg-today-fb-groups` | n/a | 23 | 2026-11-03 |

### Event audit (`apps/scraper/scripts/`)

| File | Responsibility | Status and runner | Exports | Lines | Last touched |
| --- | --- | --- | --- | ---: | --- |
| `audit-local.sh` | Phase 1 wrapper over a local Supabase | live, `sg-today-event-audit`, `docs/deployment-and-ops.md` §2 | n/a | 138 | 2026-06-21 |
| `audit-paths.ts` | `REPO_ROOT`, `TMP_DIR`, `tmp()`, `PATHS` | live, imported by 13 audit scripts | `PATHS`, `REPO_ROOT`, `TMP_DIR`, `tmp` | 29 | 2026-06-21 |
| `audit-seed-rules.ts` | Copy `date_format_rules` from prod to local | live, `audit:seed-rules`, `audit-local.sh` | none | 87 | 2026-05-02 |
| `audit-dump-rules.ts` | Dump local `date_format_rules` and `category_keywords` to `tmp/` | live, `audit:dump-rules-local`, `audit-local.sh` | none | 66 | 2026-06-21 |
| `dump-audit-sidecars.ts` | Dump `is_recurring` and `event_occurrences` to `tmp/` | live, `audit:dump-sidecars-local`, `audit-local.sh` | none | 78 | 2026-05-01 |
| `split-sistic.ts` | Split SISTIC ids into two Phase 2 slices | live, `sg-today-event-audit` | none | 20 | 2026-05-01 |
| `merge-audit-results.ts` | Merge Phase 2 agent results into `PATHS.merged` | live, `sg-today-event-audit` | none | 73 | 2026-05-01 |
| `list-retry-candidates.ts` | Write Phase 4 retry candidates | live, `sg-today-event-audit` | none | 54 | 2026-12-24 |
| `agent-retry-comprehensive.ts` | Phase 4 single-round retry (CDP, SISTIC and Eventbrite APIs). The date checks and the verdict are in `src/lib/audit/audit-retry.ts` | live, `sg-today-event-audit` default | none | 506 | 2026-12-24 |
| `merge-retry.ts` | Fold `PATHS.retryResult` into `PATHS.merged` | live, `sg-today-event-audit` | none | 56 | 2026-05-01 |
| `triage-unverified.ts` | Classify unverified rows into `tmp/audit-triage.md` | live, `sg-today-event-audit` | none | 214 | 2026-05-02 |
| `generate-audit-report.ts` | Write `docs/audits/event/<date>.md`, with a Permanently Unverifiable occurrence column | live, `sg-today-event-audit` | none | 697 | 2026-12-20 |
| `diff-audit-reports.ts` | Per-source accuracy delta of two reports | live, `audit:diff`, `docs/scraper-workflow.md` | none | 195 | 2026-05-02 |
| `audit-prices.ts` | Price audit: samples rows, writes `docs/audits/prices-<date>.md`. The page reading, the verdict and the report are in `src/lib/audit/price-*.ts`, which the per-audit `agent-N.ts` import | run by path, `tests/scripts/audit-prices.test.ts` | none | 155 | 2026-12-24 |
| `agent-retry.ts`, `agent-retry-cdp.ts`, `agent-retry-cdp-deep.ts`, `agent-retry-cdp-natgallery-visitsg.ts`, `agent-sistic-recheck.ts` | Phase 4 to 4f retry rounds of the 2026-05-04 audit, subsumed by `agent-retry-comprehensive.ts` | one-off, kept as "reference implementations" by `sg-today-event-audit` | none | 1,585, 892, 569, 948, 715 | 2026-05-05 |
| `audit-prices-api.ts`, `audit-prices-html-a.ts`, `-html-b.ts`, `-html-c.ts`, `-html-d.ts` | Per-slice price audits, superseded by `audit-prices.ts` | one-off 2026-04-29, results in `docs/audits/prices-2026-04-29-*.md` | none | 677, 721, 701, 646, 554 | 2026-04-29 |
| `probe-sistic-wrong.ts` | Print SISTIC API and CDP dates for `wrong_date` rows | one-off 2026-05-03, commit `fcc1f1e0`, `docs/audits/event/2026-05-03.md` | none | 143 | 2026-05-03 |
| `audit-natgallery.ts` | Count NatGallery placeholder rows before and after a fix | one-off 2026-04-28, reports deleted in `40fdf213` | none | 193 | 2026-04-28 |
| `../audit-sistic-verify.ts` | Pre-skill SISTIC verifier, reads `./audit.db`, writes `./audit-result-1.json` | dead, cited by `docs/audits/event/2026-05-01-rootcause-C.md` | none | 661 | 2026-04-19 |

### Data repair and probes (`apps/scraper/scripts/`)

| File | Responsibility | Status and runner | Exports | Lines | Last touched |
| --- | --- | --- | --- | ---: | --- |
| `retire-abandoned-rows.ts` | Report or retire rows the listing dropped | live, `retire:abandoned`, `CLAUDE.md`, `docs/data-pipeline.md` §5 | none | 161 | 2026-11-06 |
| `retire-non-sg-eventbrite.ts` | Cancel overseas Eventbrite rows, dry run by default | one-off 2026-10-02, `retire:non-sg-eventbrite`, `docs/scraper-workflow.md` | none | 99 | 2026-10-02 |
| `backfill-category.ts` | Add-only category recompute, dry run by default | on demand, `backfill:category` | none | 143 | 2026-08-17 |
| `seed-tech-keywords.ts` | Seed `tech` and repair rows into `category_keywords` | one-off 2026-08-17, `seed:tech-keywords` | none | 160 | 2026-08-17 |
| `migrate-residual-flags.ts` | Drain three deprecated `review_status` values, calls DeepSeek | one-off 2026-05-03, `docs/superpowers/plans/2026-05-03-inline-autofix-removal.md` | `migrateResidualFlags` | 103 | 2026-05-03 |
| `smoke-glm.ts` | Probe the GLM endpoint | one-off 2026-05-05, kept as a re-test tool per its header | none | 183 | 2026-05-05 |

### Brand generators (`apps/scraper/scripts/`)

| File | Responsibility | Status and runner | Exports | Lines | Last touched |
| --- | --- | --- | --- | ---: | --- |
| `generate-brand-images.ts` | Logo icons, profile pictures, banners into `apps/web/public/brand/` | on demand, `generate:brand` | none | 595 | 2026-04-28 |
| `generate-ig-final.ts` | 7-slide English launch carousel into `public/brand/instagram/` | dead, `generate:carousel`, no other caller | none | 978 | 2026-04-28 |
| `generate-rednote-carousel.ts` | Chinese copy of the same carousel into `public/brand/rednote/` | dead, `generate:rednote`, no other caller | none | 990 | 2026-04-28 |
| `generate-exhibitions-launch.ts` | `/exhibitions` launch carousels from `/tmp/exh-raw-*.png` | dead, header says one-off | none | 442 | 2026-05-01 |

### Root scripts, workflows, and config

| File | Responsibility | Exports or key fields | Lines |
| --- | --- | --- | ---: |
| `scripts/audit-gate.mjs` | Production dependency audit gate | `isToolchainPath`, `classifyAdvisory`, `evaluateAudit` | 133 |
| `scripts/deploy-scope.mjs` | Decide whether a main commit needs a site deploy | `needsDeploy`, `NOT_DEPLOYED` | 52 |
| `scripts/scraper-run-guard.mjs` | Skip a backup scrape when the slot already ran | `slotStart`, `shouldSkip`, `runGuard` | 120 |
| `scripts/e2e-skip-report.mjs` | E2E skip count, list and reasons into the job summary. Fails only on a missing report | `summarizeSkips` | 90 |
| `.github/workflows/ci.yml` | Audit gate, `pnpm typecheck`, lint, unit, `next build`, E2E, E2E skip count | `paths-ignore: apps/scraper/output/social/**`, `PROD_DATA` | 148 |
| `.github/workflows/deploy.yml` | Scope check, `build:cf`, `wrangler pages deploy`, a mail when one of them fails | five steps gated on `steps.scope.outputs.deploy` | 141 |
| `.github/workflows/scraper.yml` | Guard job, scrape job, deploy dispatch | `step` input `all`, `scrape`, `dedup` | 147 |
| `.husky/pre-commit` | `pnpm exec lint-staged` | n/a | 1 |
| `.husky/pre-push` | Audit gate tests and audit gate | n/a | 14 |
| `turbo.json` | `build`, `dev`, `lint`, `typecheck`, `test` tasks | n/a | 19 |
| `apps/scraper/turbo.json` | files outside the package that the scraper's tests depend on | n/a | 19 |
| `apps/scraper/tsconfig.scripts.json` | Type check of `apps/scraper/scripts/` and `apps/scraper/tests/`: the tracked agents in `files`, gitignored scratch and three frozen files that do not compile in `exclude` | n/a | 29 |
| `.oxlintrc.json` | `no-unused-vars: error` | n/a | 5 |
| `.oxfmtrc.json` | Ignore `docs` | n/a | 4 |
| `.gitignore` | Ignores, including `apps/scraper/scripts/agent-*.ts` with six negations and `apps/scraper/scripts/_*` scratch files | n/a | 103 |

Tests for this module: `scripts/*.test.mjs` (`node --test`, behavior of the root scripts), `apps/scraper/tests/ci-*.test.ts` (vitest, wiring of the workflow text), `apps/scraper/tests/scraper-trigger/config-parity.test.ts`, and `apps/scraper/tests/scripts/*.test.ts` (R2 scripts, `social-fb-publish.ts`, `social-fb-lint.ts`, `social-run-stats.ts`, `audit-prices.ts`, `agent-retry-comprehensive.ts`, `migrate-residual-flags.ts`).

## Data shapes

| Shape | Written by | Read by |
| --- | --- | --- |
| `events` rows | `retire-*`, `backfill-category.ts`, `migrate-residual-flags.ts` | `audit-prices.ts`, `social-fb-pool.ts`, dump scripts |
| `category_keywords` rows | `seed-tech-keywords.ts` (upsert on `keyword,category,source,match_scope`) | `audit-dump-rules.ts` |
| `date_format_rules` rows | `audit-seed-rules.ts` (local only, after a delete-all) | `audit-dump-rules.ts` |
| `/tmp/{platform}-{theme}.json` `{events, dateRange, releaseDate, cover_template, variety}` | `social-phase-a.ts`, `social-select.ts` | `social-prep.ts` |
| `output/social/{date}/{platform}/{theme}/post.json`, `_persist.json`, `_render.json`, `caption.md` | phase-a, select, prep, render-html, the designer | lints, `social-repost.ts`, R2 scripts |
| `output/social/fb-groups/{monday}/` `_pool.json`, `cards.json`, `photos.json`, `_schedule.json`, `_published.json`, and `.fb-publish-clicks.txt` beside the weeks | `social-fb-pool.ts`, the skill, `social-fb-publish.ts` | fb cards, photos, lint, publish |
| `tmp/` audit artifacts named in `PATHS` (`audit.db`, `audit-merged.json`, `audit-result-retry.json`, and others) | audit scripts and Phase 2 agents | audit scripts |
| GitHub `workflow_runs` API objects (`id`, `event`, `status`, `created_at`) | GitHub | `scraper-run-guard.mjs` |
| `pnpm audit --prod --json` advisories | pnpm | `audit-gate.mjs` |

## Invariants and traps

- `apps/scraper/tsconfig.json` has `include: ["src"]`, so `apps/scraper/scripts/` and `apps/scraper/tests/` are checked by `tsconfig.scripts.json` instead, in one run. It allows JavaScript, because a test imports `scripts/scraper-run-guard.mjs`. Its `exclude` holds three frozen files that do not compile (`audit-prices-html-b.ts`, `generate-ig-final.ts`, `generate-rednote-carousel.ts`), and they leave the list when P8 decides their fate. A new tracked `agent-*.ts` needs a line in its `files` as well as the `.gitignore` negation. `apps/scraper/audit-sistic-verify.ts` is still not type-checked.
- A `_`-prefixed file under `apps/scraper/scripts/` is gitignored scratch. A new committed helper must not start with `_`. Run `ls apps/scraper/scripts/_* | wc -l` to see the local scratch count.
- `apps/scraper/scripts/agent-*.ts` is gitignored except six names listed in `.gitignore`. A new tracked agent needs a new negation line.
- `social-phase-a.ts` runs its jobs serially. Each job's placeholder `post.json` must exist before the next job's `queryEvents` runs, or cross-post dedup misses it.
- `social-phase-a.ts` never overwrites a finished `post.json` with a placeholder.
- The schedule lives in `scraper.yml`, `workers/scraper-trigger/wrangler.toml`, and `scripts/scraper-run-guard.mjs` (`SLOT_UTC_HOUR`). `config-parity.test.ts` pins them. See `docs/deployment-and-ops.md` §1.
- `apps/scraper/tests/ci-deploy-scope.test.ts` matches workflow text with regexes, including the exact `if:` line under each deploy step. A reformat of `deploy.yml` fails that test. `deploy-failure-mail.test.ts` beside it runs the script of the last step as it stands in the file.
- Secrets in `ci.yml` are scoped to the steps that need them. Moving them to job level exposes them to `pnpm install` scripts.
- `migrate-residual-flags.ts` calls `processAutoFix`, which calls DeepSeek. Ask before running it (`CLAUDE.md`).
- The R2 scripts never sync `_schedule.json` or `_published.json` (`isLocalOnly` in `social-r2-shared.ts`).

## Overlap and duplication

- Five per-slice price audits repeat `audit-prices.ts`. jscpd reports 1,964 clone lines that touch this module. The price-audit family holds 1,522 of them, the carousel pair 426, and the R2 scripts 16. See OPS-01.
- Five Phase 4 retry agents are subsumed by `agent-retry-comprehensive.ts`. `agent-retry-cdp.ts` and `agent-retry-cdp-natgallery-visitsg.ts` share 427 lines. See OPS-02.
- `generate-ig-final.ts` and `generate-rednote-carousel.ts` share 426 lines and have no caller. See OPS-03.
- Four dead one-offs hold 1,439 lines. See OPS-05.
- The Supabase paging loop is written again in four scripts. See OPS-07.
