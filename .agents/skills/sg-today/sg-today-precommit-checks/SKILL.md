---
name: sg-today-precommit-checks
description: Run the full SG Today pre-commit gate — TypeScript type check, oxlint, vitest unit tests, and Playwright E2E. Use this skill before committing, before opening or updating a PR, after non-trivial code changes, or whenever the user asks to "run checks", "verify everything", "run pre-commit checks", "lint + test + e2e", "check before commit", or similar gate-style phrasing. Runs all four steps and reports a green/red summary so the user can decide whether to commit.
---

# SG Today — Pre-commit Checks

The project's standing rule (per the user's memory `feedback_pre_commit_checks.md`) is: before every commit, run **tsc + lint + unit tests + E2E** and fix all failures before committing. This skill executes that gauntlet end-to-end.

## What runs

| Step | Command | Why |
|---|---|---|
| 1 | `npx tsc --noEmit` (from `apps/web`) | TypeScript correctness; web is the only app with strict checking that catches React/Next types. |
| 2 | `pnpm lint` (root) | oxlint across the monorepo (web, scraper, packages). Note: web's lint script needs `--ignore-path .oxlintignore` to skip Next.js's auto-generated `next-env.d.ts` — already wired in `apps/web/package.json`. |
| 3 | `pnpm test` (root) | vitest across web + scraper + packages (currently 1500+ tests). |
| 4 | `pnpm test:e2e` (root alias) | Playwright (~31 specs, ~40s on a warm dev server). Auto-starts a Turbopack dev server on `:3000`. The root `test:e2e` script forwards to `--filter @sg-today/web test:e2e`. |

## How to run them

Steps 1–3 are independent and can be **launched in parallel** in a single message with three Bash tool calls. Step 4 must run after the dev server is free (no other E2E running on `:3000`). Typical parallel layout:

```
[parallel] tsc      ← runs in apps/web
[parallel] lint     ← runs at repo root
[parallel] tests    ← runs at repo root
        ↓
[sequential] e2e    ← runs via root `test:e2e` script (filter wrapper)
```

If any of steps 1–3 fail, fix first and re-run only the failed step. Don't proceed to E2E with a broken type check or failing unit test — E2E will likely cascade.

### Concrete commands

```bash
# Step 1 — type check (from apps/web; tsc needs tsconfig.json in cwd)
cd apps/web && npx tsc --noEmit

# Step 2 — lint (from anywhere; turbo dispatches per package)
pnpm lint

# Step 3 — unit tests (from anywhere)
pnpm test

# Step 4 — E2E (root alias forwards to --filter @sg-today/web test:e2e)
pnpm test:e2e
```

## Reporting

After all four steps, give the user a one-table summary:

| Check | Result |
|---|---|
| `tsc --noEmit` | exit 0 / N errors |
| `pnpm lint` | 0 warnings / N warnings |
| `pnpm test` | N passed / M failed |
| `pnpm test:e2e` | N passed / M failed (+ any flakies) |

Then a single sentence: "All green — safe to commit" OR "X step failed — see output".

## Failure handling

- **tsc failure:** show the offending file:line, propose the minimal fix.
- **lint failure:** if it's a pre-existing warning the change didn't introduce, surface it but don't block (warnings ≠ errors). Real errors → fix.
- **test failure:** read the failed test, locate the assertion, fix the underlying behavior or update the test if the spec changed legitimately.
- **E2E failure:** check `apps/web/test-results/` for screenshots; consider Turbopack first-compile races (test6's `/contact` prewarm pattern is the canonical fix for those) before assuming a real regression.

## Performance notes

- Step 3 is fast (~5s) — turbo caches results, so re-runs after a single-file change are nearly instant.
- Step 4 is the slow link (~40s warm, longer cold). The dev server stays running between specs because of `webServer` config in `playwright.config.ts`.
- On CI, the serial 1-worker config in `playwright.config.ts` (`workers: process.env.CI ? 1 : undefined`) means E2E takes longer there than locally.

## When NOT to run this skill

- Just docs / comment-only changes → tsc + lint is enough; skip tests and E2E.
- Just scraper changes (no web/UI) → skip E2E.
- For a quick spot-check during active development → run only the relevant subset directly. This skill is for the **gate before committing or pushing**, not every save.
