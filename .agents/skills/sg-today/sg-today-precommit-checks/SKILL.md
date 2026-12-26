---
name: sg-today-precommit-checks
description: Run the full SG Today pre-commit gate — TypeScript type check, oxlint, vitest unit tests, and Playwright E2E. Use this skill before committing, before opening or updating a PR, after non-trivial code changes, or whenever the user asks to "run checks", "verify everything", "run pre-commit checks", "lint + test + e2e", "check before commit", or similar gate-style phrasing. Runs all four steps and reports a green/red summary so the user can decide whether to commit.
---

# SG Today — Pre-commit Checks

The project's standing rule is: before every commit, run **tsc + lint + unit tests + E2E** and fix all failures before committing. This skill executes that gauntlet end-to-end.

## What runs

| Step | Command | Why |
|---|---|---|
| 1 | `pnpm typecheck` (root) | TypeScript correctness for every package (apps, packages, workers), `apps/scraper/scripts/` and `apps/scraper/tests/` — the command `ci.yml`'s Type check step runs. |
| 2 | `pnpm lint` (root) | oxlint in web, scraper and the workers `ig-publisher` and `scraper-trigger`, plus web's `scripts/check-link-imports.sh` (outside admin: no `next/link`, and no plain `<a>` for an internal link). Note: web's lint script needs `--ignore-path .oxlintignore` to skip Next.js's auto-generated `next-env.d.ts` — already wired in `apps/web/package.json`. |
| 3 | `pnpm test` (root) | vitest across web, scraper, `packages/supabase-client` and the three workers. |
| 4 | `pnpm test:e2e` (root alias) | Playwright, auto-starts a Turbopack dev server on `:3000`. The root `test:e2e` script forwards to `--filter @sg-today/web test:e2e`. It refuses to start when the env points at production Supabase, unless `E2E_ALLOW_PROD_SUPABASE=1` is set (`apps/web/lib/production-guard.ts`; ask the user before setting it). |

## How to run them — one sub-agent per check

Each check runs in its **own sub-agent**, dispatched via the Agent tool with **`model: "sonnet"`** (run-and-report work; don't burn the session's Opus-class budget on watching a compiler). Sub-agents RUN and REPORT only — they must NOT edit any file. Fixing stays in the main thread: fix, then re-dispatch only the failed check's sub-agent.

Steps 1–3 are independent — dispatch those three sub-agents in a **single message** so they run concurrently. Dispatch step 4 (E2E) only after 1–3 all report green: port `:3000` is exclusive, and E2E on top of a broken type check or failing unit test just cascades.

```
[single message, 3 parallel sub-agents]
  agent: tsc      ← pnpm typecheck, repo root
  agent: lint     ← pnpm lint, repo root
  agent: unit     ← pnpm test, repo root
        ↓ all green
[one sub-agent]
  agent: e2e      ← pnpm test:e2e, repo root (root alias → --filter @sg-today/web test:e2e)
```

### Sub-agent brief template

Adapt `{check}` / `{command}` / `{cwd}` / the FAIL-detail line per the table below:

```
You are the {check} runner for the SG Today pre-commit gate.
Repo root: <absolute repo path>. Run exactly: {command} (from {cwd}).
Do NOT edit, format, or fix anything — run and report only.
Return ≤150 words:
- VERDICT: PASS / FAIL (with exit code)
- If FAIL: {fail-detail} — enough detail that the orchestrator can fix
  without re-running the command.
- Wall-clock time.
```

| Sub-agent | Command | cwd | `{fail-detail}` to return on FAIL |
|---|---|---|---|
| tsc | `pnpm typecheck` | repo root | which package, then every error's `file:line` + one-line message (cap at 20) |
| lint | `pnpm lint` | repo root | rule + `file:line` per **error**; warnings as counts only |
| unit | `pnpm test` | repo root | failed test file + test name + the assertion diff |
| e2e | `pnpm test:e2e` | repo root | failed spec + step name + screenshot paths under `apps/web/test-results/` |

E2E sub-agent gets one extra instruction: *"If a failure looks like a Turbopack first-compile race (timeout on first navigation to a cold route), say so explicitly instead of reporting it as a regression — the canonical fix is to add the route to `ROUTES` in `apps/web/e2e/prewarm.setup.ts`. If the `gate` project failed, say so: the pages had no data, and the specs did not run."*

## Reporting

The main thread aggregates the four sub-agent verdicts into a one-table summary:

| Check | Result |
|---|---|
| `pnpm typecheck` | exit 0 / N errors |
| `pnpm lint` | 0 warnings / N warnings |
| `pnpm test` | N passed / M failed |
| `pnpm test:e2e` | N passed / M failed / K skipped (+ any flakies). `node scripts/e2e-skip-report.mjs apps/web/test-results/e2e-report.json` lists the skipped tests, as CI does |

Then a single sentence: "All green — safe to commit" OR "X step failed — see output".

## Failure handling

Sub-agents only report; the **main thread** applies fixes, then re-dispatches ONLY the failed check's sub-agent (the green ones don't need re-running — turbo caching makes re-dispatch cheap anyway).

- **tsc failure:** show the offending file:line, propose the minimal fix.
- **lint failure:** if it's a pre-existing warning the change didn't introduce, surface it but don't block (warnings ≠ errors). Real errors → fix.
- **test failure:** read the failed test, locate the assertion, fix the underlying behavior or update the test if the spec changed legitimately.
- **test timeout:** scraper vitest runs with `testTimeout: 20_000` / `hookTimeout: 60_000` (`apps/scraper/vitest.config.ts`), already sized for the slow social render warm-up. A timeout now means a real hang — investigate it; do not re-run until it goes green.
- **E2E failure:** check `apps/web/test-results/` for screenshots; consider Turbopack first-compile races (a missing route in `ROUTES` of `apps/web/e2e/prewarm.setup.ts` is the canonical fix for those) before assuming a real regression.

## Performance notes

- Step 3 runs about 6,900 tests (5,362 scraper, 1,414 web, 172 in a package and a worker; 2026-12-22); turbo caches per package, so a re-run after a single-file change only re-tests the touched package and the ones that depend on it.
- Step 4 is the slow link (226 tests, about 6 minutes on 2026-12-25). The dev server stays running between specs because of `webServer` config in `playwright.config.ts`.
- CI (`.github/workflows/ci.yml`) also runs gates this skill does not: `node scripts/audit-gate.mjs` (a high or critical advisory in a runtime dependency blocks, one in the Cloudflare build toolchain only warns), the `node --test` run of the CI scripts, and `pnpm --filter @sg-today/web exec next build`. A dependency change can pass here and still red CI — run `node scripts/audit-gate.mjs` locally when `package.json` / `pnpm-lock.yaml` changed.
- On CI, the serial 1-worker config in `playwright.config.ts` (`workers: process.env.CI ? 1 : undefined`) means E2E takes longer there than locally. CI runs E2E only for a push to `main` or a PR into `main`.

## When NOT to run this skill

- Just docs / comment-only changes → tsc + lint is enough; skip tests and E2E.
- Just scraper changes (no web/UI) → skip E2E.
- For a quick spot-check during active development → run only the relevant subset directly. This skill is for the **gate before committing or pushing**, not every save.
