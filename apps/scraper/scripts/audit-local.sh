#!/usr/bin/env bash
# Local audit driver — runs the full pipeline against an isolated supabase
# instance so prod data stays untouched.
#
# Sequence:
#   1. supabase start                         (idempotent, waits for healthy)
#   2. pnpm scraper audit:seed-rules          (copy date_format_rules from prod)
#   3. pnpm scraper start:audit               (scrape into local DB)
#   4. pnpm scraper audit:local               (snapshot + verify)
#   5. supabase stop --no-backup              (wipe local data)
#
# Run from repo root or any subdir. Reads $REPO_ROOT/.env.audit
# (template: .env.audit.example). By default DeepSeek is short-circuited
# via SKIP_DEEPSEEK=1 (set in .env.audit) so the audit measures the
# current code + rules, not a moving target. Pass --with-deepseek to
# override and run the FULL pipeline (incl. DeepSeek learning); use this
# only when you want to test that the rule-learning loop closes — the
# accuracy reading becomes non-deterministic between runs.

set -euo pipefail

# Find repo root
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../../.." && pwd)"
cd "$REPO_ROOT"

# Pre-flight checks
command -v supabase >/dev/null || { echo "[audit-local] supabase CLI missing. brew install supabase/tap/supabase"; exit 1; }
command -v docker >/dev/null   || { echo "[audit-local] docker missing"; exit 1; }
docker info >/dev/null 2>&1    || { echo "[audit-local] docker daemon not running"; exit 1; }

if [[ ! -f .env.audit ]]; then
  echo "[audit-local] .env.audit missing — copy .env.audit.example and fill in keys"
  echo "  cp .env.audit.example .env.audit"
  exit 1
fi

KEEP=0
SKIP_SEED=0
SOURCES=""
WITH_DEEPSEEK=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --keep)           KEEP=1; shift ;;
    --skip-seed)      SKIP_SEED=1; shift ;;
    --with-deepseek)  WITH_DEEPSEEK=1; shift ;;
    --source)         SOURCES="$2"; shift 2 ;;
    --source=*)       SOURCES="${1#*=}"; shift ;;
    -h|--help)
      sed -n '2,17p' "$0"
      echo
      echo "Flags:"
      echo "  --keep                    leave supabase running after audit (skip teardown)"
      echo "  --skip-seed               don't copy date_format_rules from prod"
      echo "  --with-deepseek           run the FULL pipeline including DeepSeek learning."
      echo "                            Default is to short-circuit DeepSeek (SKIP_DEEPSEEK=1)"
      echo "                            so accuracy is reproducible. Pass --with-deepseek when"
      echo "                            you want to test rule-learning close — accuracy will"
      echo "                            then vary between runs."
      echo "  --source <name1,name2>    scrape only the named sources (skips cross-source dedup)."
      echo "                            Valid: visitsg, gbtb, natgallery, sentosa, nparks,"
      echo "                            sportshub, esplanade, nlb, mandai, activesg,"
      echo "                            eventbrite, meetup, sistic, onepa, luma"
      exit 0
      ;;
    *)                echo "[audit-local] unknown flag: $1" >&2; exit 1 ;;
  esac
done

# When --with-deepseek is passed, override the SKIP_DEEPSEEK=1 from .env.audit
# by exporting SKIP_DEEPSEEK=0 in the shell. tsx's --env-file does NOT override
# existing process.env vars (Node's --env-file behavior), so the export wins.
if [[ "$WITH_DEEPSEEK" -eq 1 ]]; then
  export SKIP_DEEPSEEK=0
  # Sanity check: --with-deepseek without DEEPSEEK_API_KEY in .env.audit is a
  # no-op (every callsite skips). Surface this before the long scrape rather
  # than after, so the user can fix .env.audit and re-run instead of getting
  # 25min into a baseline-equivalent audit.
  if ! grep -qE '^DEEPSEEK_API_KEY=.+' .env.audit 2>/dev/null; then
    echo "[audit-local] ⚠ --with-deepseek requested but DEEPSEEK_API_KEY is not set in .env.audit"
    echo "[audit-local] ⚠ All three learning loops (date/category/price) will skip."
    echo "[audit-local] ⚠ Add DEEPSEEK_API_KEY=sk-... to .env.audit, or drop --with-deepseek for the deterministic baseline."
    echo "[audit-local] ⚠ Continuing in 5s — Ctrl-C to abort."
    sleep 5
  else
    echo "[audit-local] --with-deepseek: DeepSeek ENABLED (rule-learning will run; accuracy non-deterministic)"
  fi
fi

cleanup() {
  if [[ "$KEEP" -eq 0 ]]; then
    echo "[audit-local] tearing down local supabase..."
    supabase stop --no-backup || true
  else
    echo "[audit-local] keeping local supabase running (--keep). Stop with: supabase stop --no-backup"
  fi
}
trap cleanup EXIT

# 1. start
echo "[audit-local] starting local supabase..."
supabase start

# 2. seed rules
if [[ "$SKIP_SEED" -eq 0 ]]; then
  echo "[audit-local] seeding date_format_rules from prod..."
  pnpm --filter @sg-today/scraper run audit:seed-rules
fi

# 3. audit pipeline (scrape + dedup + validate + snapshot)
if [[ -n "$SOURCES" ]]; then
  echo "[audit-local] running audit pipeline (scrape + snapshot) for sources: $SOURCES"
  pnpm --filter @sg-today/scraper run audit:local -- --source "$SOURCES"
else
  echo "[audit-local] running audit pipeline (scrape + snapshot, all sources)..."
  pnpm --filter @sg-today/scraper run audit:local
fi

# 4. dump is_recurring + occurrences sidecars from local DB BEFORE teardown
# (these are needed by Phase 2 subagents but local DB will be wiped on stop).
echo "[audit-local] dumping is_recurring + occurrences sidecars..."
pnpm --filter @sg-today/scraper run audit:dump-sidecars-local

# 4b. dump date_format_rules + category_keywords from the local DB so the
# audit reviewer can inspect rule state AFTER the Docker volume is wiped.
# Used when a fix requires understanding what rules were in effect at scrape
# time (e.g. P0c nparks midnight: suspected rule poisoning).
echo "[audit-local] dumping date_format_rules + category_keywords..."
pnpm --filter @sg-today/scraper run audit:dump-rules-local || \
  echo "[audit-local] ⚠ rules dump failed — continuing (not critical for accuracy run)"

echo "[audit-local] ✓ Phase 1 done. Artifacts in <repo-root>/tmp/:"
echo "  - audit.db                          events snapshot"
echo "  - audit-is-recurring.json           {[event_id]: boolean}"
echo "  - audit-occurrences.json            {[event_id]: [{date,start_time,end_time}]}"
echo "  - audit-date-format-rules.json      seeded rules from prod (for debugging)"
echo "  - audit-category-keywords.json      local keywords, from the migrations (for debugging)"
echo "[audit-local] next: spawn /sg-today-event-audit Phase 2 verifier agents to compute accuracy"
