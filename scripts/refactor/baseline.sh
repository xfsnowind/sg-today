#!/usr/bin/env bash
# Refactor baseline: duplicated lines, unused code, test-only code, structure metrics, and the test inventory.
# Usage: scripts/refactor/baseline.sh [outDir]   (default: tmp/refactor-baseline, git-ignored)
# Rerun after each refactor phase and compare the summary lines with docs/modules/README.md.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
OUT="${1:-tmp/refactor-baseline}"
mkdir -p "$OUT/dup-src" "$OUT/dup-tests"

SRC=(apps/scraper/src apps/scraper/scripts apps/scraper/audit-sistic-verify.ts apps/web/app apps/web/components apps/web/lib apps/web/i18n apps/web/scripts apps/web/middleware.ts packages workers scripts)
TESTS=(apps/scraper/tests apps/scraper/src/social/__tests__ apps/web/tests apps/web/e2e packages/supabase-client/tests workers/image-proxy/tests workers/ig-publisher/tests workers/scraper-trigger/tests)
# scripts/refactor is this tooling. It stays out so that the numbers describe the product code.
SRC_IGNORE="**/__tests__/**,**/*.test.*,**/*.spec.*,**/tests/**,**/scripts/refactor/**"

# jscpd reads .gitignore but not its `!` negations, so it skips the tracked
# apps/scraper/scripts/agent-retry-comprehensive.ts. Copy the tracked files to a clean
# tree and scan that with --no-gitignore instead.
TREE="$(mktemp -d)"
trap 'rm -rf "$TREE"' EXIT
git ls-files -z -- "${SRC[@]}" "${TESTS[@]}" | rsync -a --from0 --files-from=- . "$TREE"
ABS_OUT="$(cd "$OUT" && pwd)"
dup() { # dup <outSubdir> <ignoreGlobs> <paths...>
  local sub="$1" ignore="$2"; shift 2
  (cd "$TREE" && pnpm dlx jscpd@4.3.0 "$@" --no-gitignore --format "typescript,tsx,javascript" --min-lines 8 --min-tokens 70 \
    --ignore "$ignore" --reporters json --silent --output "$ABS_OUT/$sub") | grep "Found"
}

echo "== duplicated code, production (jscpd, >=8 lines and >=70 tokens, tracked files only)"
dup dup-src "$SRC_IGNORE" "${SRC[@]}"
echo "== duplicated code, tests"
dup dup-tests "**/fixtures/**" "${TESTS[@]}"

echo "== unused files and exports (knip, default config; entry-point scripts show up as unused files)"
pnpm dlx knip@5.88.1 --no-progress --reporter json > "$OUT/knip.json" 2> /dev/null || true
node -e '
const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
const n = (k) => r.issues.reduce((s, i) => s + (i[k] ?? []).length, 0);
console.log(`unused files=${r.files.length} exports=${n("exports")} types=${n("types")} dependencies=${n("dependencies") + n("devDependencies")}`);
' "$OUT/knip.json"

echo "== scraper source files that only tests import"
node scripts/refactor/unreachable.mjs apps/scraper > "$OUT/unreachable.txt"

echo "== structure: large files, long functions, heavy components"
node scripts/refactor/structure.mjs "$OUT"

echo "== test inventory"
node scripts/refactor/test-inventory.mjs "$OUT/test-inventory.tsv"
echo "reports written to $OUT"
