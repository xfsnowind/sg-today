# Findings: scripts, CI, and tooling

Slice: `apps/scraper/scripts/**`, `apps/scraper/audit-sistic-verify.ts`, root `scripts/*.mjs`, `.github/workflows/*.yml`, `.husky/*`, `turbo.json`, package `scripts` blocks, `.oxlintrc.json`, `.oxfmtrc.json`, `.gitignore`.

Measured inputs. jscpd (`tmp/refactor-baseline/dup-src/jscpd-report.json`, written by `scripts/refactor/baseline.sh`, filtered to this slice) reports 85 clones and 1,964 lines. knip lists 15 files under `apps/scraper/scripts/` plus `audit-sistic-verify.ts` as unimported. jscpd and knip both skip the gitignored `agent-*.ts` pattern, so the six tracked agents were measured with a line-window clone finder (a throwaway script, 8 normalised lines). `scripts/refactor/baseline.sh` has since been fixed to scan them with jscpd. That tool reproduces jscpd's 426-line carousel clone (it reports 425). A throwaway tsconfig type-checked `apps/scraper/scripts/**` once. It found 17 errors, all in three files: `generate-ig-final.ts` (8), `generate-rednote-carousel.ts` (8), and `audit-prices-html-b.ts` (1).

If P8 deletes OPS-01, OPS-02, OPS-03, and OPS-05, that removes 11,415 of the 19,408 lines in `apps/scraper/scripts/` plus `audit-sistic-verify.ts` and leaves 16 jscpd clone lines.

### OPS-01 Delete the five per-slice price audits that `audit-prices.ts` replaced
- kind: exact-clone
- where: apps/scraper/scripts/audit-prices-api.ts:1-677, apps/scraper/scripts/audit-prices-html-a.ts:1-721, apps/scraper/scripts/audit-prices-html-b.ts:1-701, apps/scraper/scripts/audit-prices-html-c.ts:1-646, apps/scraper/scripts/audit-prices-html-d.ts:1-554
- evidence: jscpd puts 1,522 clone lines in this family. The largest pairs are html-b with audit-prices (259), api with audit-prices (227), html-c with audit-prices (187), and html-a with audit-prices (178). All six files arrived in one commit, `7a00e52f` (2026-04-29), whose body calls them "Five one-shot scripts (one per source slice)". `audit-prices.ts:33-47` lists the union of the 13 slice sources. html-b and html-d hard-code `TODAY = "2026-04-29"`, and html-c hard-codes the output path `prices-2026-04-29-html-c.md`. knip lists all five as unimported. `rg` finds no `package.json`, skill, workflow, or CLAUDE.md reference. The only doc hit is the dated report `docs/audits/prices-2026-04-29-html-c.md`. `audit-prices-html-b.ts:556` uses an undeclared name `denom` (TS2304), so that line throws a ReferenceError if it runs. Each slice re-declares `FREE_KEYWORDS_RE`, `stripHtml`, `findJsonLdOffers`, and `classify`. `audit-prices.ts:55-66` already imports the shared vocabulary from `src/lib/handlers/_price-base.ts`.
- target shape: Delete the five files. `audit-prices.ts` stays as the one price verifier. The 2026-04-29 reports under `docs/audits/` stay as history.
- size: 3,299 lines removed / 5 files
- risk: low. No test imports them (`tests/scripts/audit-prices-*.test.ts` import `audit-prices.ts` only). They are audit tooling, not scraper rules, so the four-step audit does not apply.
- verdict: P8 decides. Nothing runs these files, and they are the biggest block of exact clones in the module.

### OPS-02 Delete the five Phase 4 retry agents that `agent-retry-comprehensive.ts` subsumes
- kind: dead-code
- where: apps/scraper/scripts/agent-retry.ts:1-1585, apps/scraper/scripts/agent-retry-cdp.ts:1-892, apps/scraper/scripts/agent-retry-cdp-deep.ts:1-569, apps/scraper/scripts/agent-retry-cdp-natgallery-visitsg.ts:1-948, apps/scraper/scripts/agent-sistic-recheck.ts:1-715, .gitignore:23-27, .agents/skills/sg-today/sg-today-event-audit/SKILL.md:977-985, .agents/skills/sg-today/sg-today-event-audit/SKILL.md:1041, .agents/skills/sg-today/sg-today-event-audit/SKILL.md:1103, .agents/skills/sg-today/sg-today-event-audit/SKILL.md:1153, .agents/skills/sg-today/sg-today-event-audit/SKILL.md:1173
- evidence: `agent-retry-comprehensive.ts:5-11` says it "Subsumes the five specialized Phase-4 agents" and that "Future audits should run THIS script". The commit that added it says the same. The skill names it the default (SKILL.md:914). The skill keeps the five only "as reference implementations" (SKILL.md:978-980). It calls two of them "gitignored" (SKILL.md:1103, 1173), which is false because `.gitignore:23-27` un-ignores them. The line-window finder reports that `agent-retry-cdp.ts` and `agent-retry-cdp-natgallery-visitsg.ts` share 427 lines, and that both share 43 with `agent-retry-cdp-deep.ts`. Comprehensive shares only 24 lines with any of them, so its logic is a rewrite and not a copy. Each of the five re-implements the CDP `/new`, `/eval`, and `/close` calls, `stripUtmParams`, and SGT date helpers. The last code change to the five was on 2026-05-05.
- target shape: Delete the five files and their five `.gitignore` negations. Cut the skill's "Specialized agents kept as fallbacks" paragraph and the legacy multi-round section's file pointers. Tell the skill to read the old strategies with `git show <deletion-commit>^:<path>`.
- size: 4,709 lines removed, about 60 skill lines edited / 7 files
- risk: low. Nothing imports them. The skill's "copy the logic into comprehensive" instruction keeps working from git history. The edit to the skill text is the only part that needs care.
- verdict: P8 decides. The event-audit skill says it keeps them as reference implementations, so the owner decides.

### OPS-03 Delete the two April launch-carousel generators
- kind: dead-code
- where: apps/scraper/scripts/generate-ig-final.ts:1-978, apps/scraper/scripts/generate-rednote-carousel.ts:1-990, apps/scraper/package.json:25-26
- evidence: jscpd reports a 426-line clone between the two files. `generate-rednote-carousel.ts:4` says "Same layouts as generate-ig-final.ts, with Chinese copy". Both were last touched on 2026-04-28. The only callers are the `generate:carousel` and `generate:rednote` scripts in `apps/scraper/package.json`. `rg` finds neither script name in any skill, doc, or workflow. The outputs are committed under `apps/web/public/brand/instagram/` and `apps/web/public/brand/rednote/` (7 files each), and `rg "/brand/"` over `apps/web/app`, `components`, `lib`, and `public` finds no reference to them. The social pipeline moved to model-written HTML on 2026-09-30 (`docs/deployment-and-ops.md` §3). The scratch type check reports 8 errors in each file (`toBuffer` does not exist on `SvgCanvas`), so they no longer match the installed `@napi-rs/canvas` types.
- target shape: Delete both files and both `package.json` entries. Keep the committed JPGs. A future launch carousel goes through `social:render-html`. Folding the two into one script with a `--lang` flag is the wrong fix because nothing needs to regenerate these images.
- size: 1,968 lines removed / 3 files
- risk: low. No test or import touches them.
- verdict: P8 decides. No skill, doc, or workflow names the two scripts.

### OPS-04 `social-select.ts` repeats the per-post selection in `social-phase-a.ts`
- kind: parallel-implementation
- where: apps/scraper/scripts/social-select.ts:57-149, apps/scraper/scripts/social-phase-a.ts:160-326, apps/scraper/scripts/social-prep.ts:33
- evidence: Both scripts run the same nine steps in the same order: `queryEvents` at 3 times the target, `liveMusicPool`, `availablePool` with `availabilityOpts`, `slotCutoff` and `dropStartedBeforeSlot`, `narrowCandidates`, the `toSelectedEvent` map that adds `price_fact` and `venue_zh`, `planVariety`, the write of `/tmp/{platform}-{theme}.json`, and a placeholder `post.json` (select.ts:59-147, phase-a.ts:164-320). Eight of the nine commits to `social-select.ts` also change `social-phase-a.ts`, and the ninth created it. One of the eight fixes a drift bug. `8a4a3402` (2026-12-12) says social:select "called availablePool with { childAudience } only", so backfill picks included a closed hackathon and a children's Storytime that Phase A drops. The copies still differ. The select placeholder carries only `source_url` and `title` (select.ts:141), and the Phase A placeholder carries eight fields (phase-a.ts:312-321). The `/tmp/{platform}-{theme}.json` path is spelled out in three places (select.ts:110, phase-a.ts:267, prep.ts:33).
- target shape: Move the nine steps into one function in `src/social/` next to the other `*-io.ts` files, for example `selectPost({ theme, platform, publishDate, max, audience, log })`. It returns `{ candidates, picked, events, dateRange, variety }` and writes the `/tmp` file through one `phaseAListPath(platform, theme)` helper. Both CLIs keep their own argument parsing, reporting, and placeholder rules.
- size: about 110 lines removed / 4 files (two scripts, one new `src/social` file, one test)
- risk: medium. This is the live weekly path. The serial-job invariant (each placeholder lands before the next `queryEvents`) must survive, and `src/social/__tests__/phase-a.test.ts` pins only the pure helpers. Add a test that both CLIs build the same `/tmp` payload for one fixture.
- verdict: do. The duplication has already shipped one wrong selection. This is the same work as SOC-04, and SOC-04 is the reference (target file `src/social/phase-a.ts`). This finding adds only: the `phaseAListPath(platform, theme)` helper for the three hand-written `/tmp` paths, and the test that both CLIs write the same `/tmp` payload for one fixture.

### OPS-05 Delete four dead one-off audit and launch scripts
- kind: dead-code
- where: apps/scraper/audit-sistic-verify.ts:1-661, apps/scraper/scripts/audit-natgallery.ts:1-193, apps/scraper/scripts/probe-sistic-wrong.ts:1-143, apps/scraper/scripts/generate-exhibitions-launch.ts:1-442
- evidence: knip lists all four as unimported. `rg` finds no `package.json`, skill, or workflow caller for any of them. `audit-sistic-verify.ts` predates the skill. It reads `new Database("audit.db")` from the working directory (line 563) and writes `./audit-result-1.json` (line 627). It is the last writer the `.gitignore:28-44` "legacy" block guards against. `docs/audits/event/2026-05-01-rootcause-C.md` cites its logic, which git history keeps. `audit-natgallery.ts` wrote `docs/audits/natgallery-2026-04-28-{before,after}.md` in `d29f6250`, and `40fdf213` deleted those reports the same day. `probe-sistic-wrong.ts` came in with the SISTIC fix `fcc1f1e0` (2026-05-03) as a print-only diagnostic. `generate-exhibitions-launch.ts:2` calls itself a "One-off composer" and reads `/tmp/exh-raw-*.png`, which no longer exist.
- target shape: Delete all four files.
- size: 1,439 lines removed / 4 files
- risk: low. No imports and no tests.
- verdict: P8 decides. Nothing imports or runs the four files.

### OPS-06 `scripts/` is never type-checked, and type checking is spelled three ways
- kind: repeated-config
- where: apps/scraper/tsconfig.json:10-12, .github/workflows/ci.yml:90-93, turbo.json:3-8, workers/ig-publisher/package.json (`typecheck`), workers/image-proxy/package.json (`typecheck`), workers/scraper-trigger/package.json (`typecheck`), packages/types/package.json (`lint`), packages/rule-safety/package.json (`lint`), .agents/skills/sg-today/sg-today-precommit-checks/SKILL.md:14, .agents/skills/sg-today/sg-today-precommit-checks/SKILL.md:52
- evidence: `apps/scraper/tsconfig.json` sets `"include": ["src"]` and `"rootDir": "src"`, so `tsc --noEmit` skips 18,747 lines under `apps/scraper/scripts/`. That includes `social-fb-publish.ts`, which publishes unattended from launchd. The scratch type check of `scripts/**` found 17 errors, all in the frozen OPS-01 and OPS-03 files. With those three files excluded the folder checks clean (measured). Type checking has three spellings. `ci.yml` and the precommit skill hand-list `pnpm --filter @sg-today/web exec tsc --noEmit` and the same for scraper. The three workers name it `typecheck`, which no CI step or turbo task runs. `packages/types` and `packages/rule-safety` name it `lint`. A one-time run measured `tsc --noEmit` exit 0 in all three workers and both packages.
- target shape: Add `"typecheck": {}` to `turbo.json` and a `typecheck` script to every package (`tsc --noEmit`). The scraper's script also covers `scripts/` through a `tsconfig.scripts.json` or a widened `include`. `ci.yml` and the precommit skill call `pnpm typecheck`. The `lint` alias in the two packages goes back to oxlint or goes away.
- size: about 10 lines changed / 9 files
- risk: low. The frozen scripts stay until P8, so the scripts check ships with an exclude list for the frozen files and drops the list after the P8 decisions. The list lives in the tsconfig and does not edit the frozen files. `apps/scraper/tests/ci-build-gate.test.ts` does not pin the type-check step text.
- verdict: do.

### OPS-07 `backfill-category.ts` writes its own copy of the `fetchAllPages` paging loop
- kind: parallel-implementation
- where: apps/scraper/scripts/backfill-category.ts:51-68, apps/scraper/scripts/seed-tech-keywords.ts:52-70 (frozen, not edited), apps/scraper/scripts/social-fb-pool.ts:57-69 (not edited), apps/scraper/scripts/dump-audit-sidecars.ts:13-24 (not edited), apps/scraper/scripts/dump-audit-sidecars.ts:42-60 (not edited)
- evidence: `packages/supabase-client/src/events.ts:140` has `fetchAllPages(fetchPage, pageSize, maxPages)`, which advances by rows collected and stops on the exact `count`. `src/lib/category/category-keyword-cache.ts:32-40` explains why. A clamped full page looks like a short last page, and the old loop "silently dropped 445 of 1,445 active rules". `social-fb-pool.ts:57` and both loops in `dump-audit-sidecars.ts` use the pattern that comment warns against: a `from += 1000` stride and a stop when a page returns fewer than 1000 rows. `backfill-category.ts:51-68` and `seed-tech-keywords.ts:52-70` are a near-clone of each other. They differ only in one column and the `PAST` flag. Both stop on `count`, stop after the first page when `count` is missing, and have no page cap. The scraper copies the loop five more times in `src/lib/` (`ended-rows.ts:99`, `on-sale-state.ts:97`, `category-keyword-cache.ts:53`, `abandoned-rows.ts:169`, `zero-streaks.ts:122`), and once more in `src/audit.ts:103`. The fixes added the last two, from #85 (PR #175) and #125 (PR #225). `fetchAllPages` is not exported from `packages/supabase-client/src/index.ts`, and `@sg-today/scraper` does not depend on that package.
- target shape: Per PWD-01, export `fetchAllPages` from `@sg-today/supabase-client`, add that package to the scraper's dependencies, and call it from the loop in `backfill-category.ts`. The callback returns `count ?? 0` as `total` and `maxPages` is `Infinity`, so a missing `count` still stops after one page, there is still no page cap, and the output does not change. The three loops in `social-fb-pool.ts` and `dump-audit-sidecars.ts` stay as they are. The `src` copies belong to the scraper-lib slice and should move in the same change. `seed-tech-keywords.ts` is frozen under OPS-10 and keeps its own loop until P8.
- size: about 12 lines removed in scripts, about 85 more in `src` / 3 to 9 files
- risk: low for the scripts. The `src` copies feed the digest's abandoned-row and on-sale checks and its dry-day streaks, and the audit's validation read, so they need their existing tests (`tests/lib/abandoned-rows.test.ts`, `ended-rows.test.ts`, `category-keyword-cache-pagination.test.ts`, `zero-streaks-pagination.test.ts`, `tests/audit-validation-paging.test.ts`) to stay green.
- verdict: maybe. Where the helper lives follows PWD-01. PWD-01 is the reference for the shared helper and the `src` copies. This finding adds only: the loop in `backfill-category.ts`. Changing the three loops in `social-fb-pool.ts` and `dump-audit-sidecars.ts`, which stop on a short page, to stop on `count` would change existing output and is not done (D10 in #69). They run against a 1000-row clamp, so the stride is correct, and they would truncate only under a smaller clamp.

### OPS-08 The verifier and the STB scraper each write their own price-noise regex, and the common part is not shared
- kind: parallel-implementation
- where: apps/scraper/scripts/audit-prices.ts:65-66, apps/scraper/src/sources/stb.ts:694-695
- evidence: `stb.ts:677-685` says its body-price fallback "Mirrors the audit's `audit-prices.ts:extractGenericFromHtml` patterns" and skips noise "the same way `audit-prices.ts:PRICE_NOISE_PHRASES_RE` does". The two regexes differ. The verifier has `prize\s+pool|prize\s+purse` and an unanchored `US\$`. The scraper lacks both prize phrases and anchors `\bUS\$`. `audit-prices.ts:55-59` says the free-admission and fee-context vocabulary "MUST" come from `_price-base.ts` so that the scraper and verifier stay in step, but the noise phrases never moved there.
- target shape: Put the phrases the two share (minimum spending, min order, gift card, from/over/above/under/below plus `$`, `usd\s*\$`, `s\$\d{4,}`) in `src/lib/handlers/_price-base.ts`, and build today's two regexes from them: the verifier adds `prize\s+pool|prize\s+purse|US\$`, the scraper adds `\bUS\$`. Both call only `.test()` (stb.ts:802, audit-prices.ts:583), so a new order of alternatives changes nothing, and each regex accepts exactly what it accepts today. Add a test that lists the difference between the two.
- size: about 4 lines removed / 3 files
- risk: low. Neither regex accepts anything new, so this is not a MODIFY of a scraper rule. Making both places use one regex would change the scraper's or the verifier's output and is not done (D10 in #69). `tests/sources/mandai-price-fallback.test.ts` (its visitsg half, merged from `stb-price-fallback.test.ts`), `tests/scripts/audit-prices-generic.test.ts`, and `tests/lib/handlers/_price-base.test.ts` pin the behavior. The scraper-sources slice owns `stb.ts`.
- verdict: maybe. The common part is written once and a test states the difference. A verifier that disagrees with the scraper still reports false price errors, and this finding does not change that.

### OPS-09 Delete `migrate-residual-flags.ts` and its test once prod has no residual rows
- kind: dead-code
- where: apps/scraper/scripts/migrate-residual-flags.ts:1-103, apps/scraper/tests/scripts/migrate-residual-flags.test.ts:1-325
- evidence: The header calls it a "One-shot migration script" to "Run by an operator once after PR 2 merges" (2026-05-03). No `package.json` script names it. Only `docs/superpowers/plans/2026-05-03-inline-autofix-removal.md` does. `rg` finds no code that still writes `extraction_fallback`, `occurrence_picked`, or `audit_flagged`. The only hits outside the script and its test are two comments (`src/sources/sistic.ts:975`, `src/sources/eventbrite.ts:539`). The script calls `processAutoFix`, which bills DeepSeek.
- target shape: Run `select count(*) from events where review_status in ('extraction_fallback','occurrence_picked','audit_flagged')` against prod. If it returns 0, delete both files.
- size: 428 lines removed / 2 files
- risk: low after the count. Without the count, a stale row would keep its flag with no tool left to drain it.
- verdict: P8 decides. It needs one read-only production query first, see decision D3 in #69.

### OPS-10 Retire `smoke-glm.ts` and `seed-tech-keywords.ts`, which keep dead `src` code alive
- kind: dead-code
- where: apps/scraper/scripts/smoke-glm.ts:1-183, apps/scraper/scripts/seed-tech-keywords.ts:1-157, apps/scraper/package.json:23
- evidence: `smoke-glm.ts` is the only importer of `GLM_API_URL` and `GLM_MODEL` (`packages/types/src/llm-config.ts:34-35`, checked with `rg`). Its header says the GLM swap "was reverted to DeepSeek" on 2026-05-05 and that the file is kept as a re-test tool. `seed-tech-keywords.ts` seeded the `tech` category on 2026-08-17 (`e8dc22d4`). It is the only caller of `buildTechSeedRules` and `buildRepairRules` in `src/lib/seed-tech-keywords.ts` (listed in `docs/modules/scraper-price-category-deepseek.md:116`). Its upsert is idempotent and its rows are already in prod.
- target shape: Delete `seed-tech-keywords.ts`, its `package.json` line, and the `src/lib` builder and its test. Delete `smoke-glm.ts` and the two GLM constants only if the owner no longer plans to re-test GLM.
- size: about 340 lines in scripts plus the `src/lib` file and test / 4 to 6 files
- risk: low. Neither runs in any pipeline.
- verdict: P8 decides. Both file headers record a deliberate choice to keep them.

### OPS-11 Two `apps/scraper` package scripts point the local-audit tools at production with no caller
- kind: repeated-config
- where: apps/scraper/package.json:15, apps/scraper/package.json:18
- evidence: `audit` and `audit:dump-sidecars` are the production-`.env` twins of `audit:local` and `audit:dump-sidecars-local`. `rg` finds every caller (`audit-local.sh:113-122`, `sg-today-event-audit` SKILL.md:309, `docs/deployment-and-ops.md:72`) using the `-local` names. No caller uses the production twins. `audit` also collides with pnpm's built-in `pnpm audit`, so only `pnpm run audit` reaches it.
- target shape: Delete the two production twins. Rename `audit:local` to `audit` only if the owner wants the shorter name.
- size: 2 lines removed / 1 file
- risk: low.
- verdict: maybe. The saving is small, but it removes a script that runs the audit snapshot against production by accident.

### OPS-12 `.gitignore` carries duplicate and stale entries
- kind: repeated-config
- where: .gitignore:2, .gitignore:12, .gitignore:13, .gitignore:108, .gitignore:55-59, .gitignore:28-44
- evidence: `.next/` appears at lines 2 and 12. `.wrangler/` appears at lines 13 and 108. Lines 56-59 ignore four `generate-ig-*-samples*.ts` files that do not exist on disk (`ls` finds none), and line 74 (`apps/scraper/scripts/_*`) covers that kind of scratch file. Lines 28-44 guard against "legacy code still writing to apps/scraper/". `audit-sistic-verify.ts` is the last such writer, and it is frozen under OPS-05.
- target shape: Drop the second `.next/` and `.wrangler/`, and drop lines 55-59. Lines 28-44 guard against `audit-sistic-verify.ts`, which is frozen under OPS-05, so they stay until P8 decides OPS-05.
- size: about 7 lines removed now, 17 more after the P8 decision on OPS-05 / 1 file
- risk: low. Run `git status --ignored` before and after the change to confirm that no tracked or wanted file changes state.
- verdict: do. Lines 28-44 wait for the P8 decision on OPS-05.

### OPS-13 The setup steps repeat across the three workflows
- kind: repeated-config
- where: .github/workflows/ci.yml:57-67, .github/workflows/deploy.yml:50-61, .github/workflows/scraper.yml:84-93
- evidence: Each workflow repeats `actions/checkout@v4`, `pnpm/action-setup@v6.1.0`, `actions/setup-node@v4` with `node-version: 24` and `cache: pnpm`, and `pnpm install --frozen-lockfile`. `deploy.yml` repeats `if: steps.scope.outputs.deploy == 'true'` on five steps. `git log -G "pnpm/action-setup@|node-version:"` shows two version bumps in eight months (`0f0d8f6c`, `374b641a`), and each bump touched every file in one commit.
- target shape: None. A composite action saves about 15 lines and adds a file and a level of indirection. Splitting `deploy.yml` into a scope job and a deploy job would drop the five `if:` lines, but `apps/scraper/tests/ci-deploy-scope.test.ts:44-50` pins that exact text.
- size: about 15 lines / 4 files
- risk: low
- verdict: leave. The steps change rarely and change together, so the repetition is cheap.

## Not duplication

- `.husky/pre-push` and `ci.yml` both run `scripts/audit-gate.mjs`. That is one script used at two gates on purpose, so a push fails locally before it reddens `main`.
- `scripts/scraper-run-guard.mjs` `slotStart` and `workers/scraper-trigger/src/plan.ts:62` `slotStart` run in different runtimes. The guard must run on a sparse checkout with no install, and `tests/scraper-trigger/config-parity.test.ts:11` imports the guard's copy to pin both.
- `apps/scraper/tests/ci-*.test.ts` (vitest) and `scripts/*.test.mjs` (`node --test`) test different things. The first set checks workflow wiring, and the second checks script behavior.
- `parseArgs` in `social-r2-push.ts:109` and `social-r2-pull.ts:146` (the 16-line jscpd clone) have two callers with different flags (`--dry-run` against `--force`).
- The 4-line `arg()` helper in `social-phase-a.ts:48`, `social-select.ts:32`, `social-reel.ts:22`, and `retire-abandoned-rows.ts:56` is too small to share.
- `stripHtml` in `audit-prices.ts:196` and `src/lib/fetch/html-utils.ts:2` `stripHtmlTags` behave differently. The script version drops `<script>`, `<style>`, and `<noscript>` blocks and decodes four entities.
- `generate-audit-report.ts` writes the report format and `diff-audit-reports.ts` parses it. The skill tells you to change both together. They are coupled, not duplicated.
- The secrets `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` repeat on two `ci.yml` steps (lines 111-112, 119-120). Step scope keeps them away from `pnpm install` scripts.
- knip flags the `audit-prices.ts` exports as unused. They are imported by the per-audit `agent-N.ts` scripts, which are gitignored, and by `tests/scripts/audit-prices-*.test.ts`.
- Apart from the frozen OPS-02 and OPS-05 scripts, only `agent-retry-comprehensive.ts` and `social-fb-publish.ts` call the CDP proxy. Their call shapes differ (one-shot probe against a long-lived posting session), so a shared client would not pay for itself.

## Could not check

- The 167 untracked `apps/scraper/scripts/_*` scratch files on this machine. They are gitignored and were not opened.
- Whether prod still has rows with the three deprecated `review_status` values (OPS-09). This needs a database read.
- Whether the owner still uses the committed `apps/web/public/brand/{instagram,rednote}/` images outside the repo (OPS-03 keeps them either way).
- Whether the root `.oxlintrc.json` applies when `apps/scraper` runs `oxlint .` from its own folder. The oxlint config lookup rules were not checked.
- `apps/web/scripts/*.mjs` and `apps/web/scripts/check-link-imports.sh`. They belong to the web slice.
- Whether local `category_keywords` can pass 1000 rows during an audit. `audit-dump-rules.ts:45-48` reads it without paging under `max_rows = 1000` (`supabase/config.toml:18`).
- The `src/scripts/` and `src/social/legacy/scripts/` folders. They form a second and third script home inside `apps/scraper` and belong to other slices. Merging them into `apps/scraper/scripts/` is worth a look once OPS-06 type-checks that folder.
