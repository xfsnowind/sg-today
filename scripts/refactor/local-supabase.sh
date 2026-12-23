#!/usr/bin/env bash
# A local Supabase for the whole #69 refactor, so refactor work reads no
# production data.
#
# Why: E2E and the dev server read LIVE production data. On 2026-12-22 the
# parallel refactor runs read 3.71 GB in one day, and the Free plan allows
# 5 GB a month. The owner's rule for the refactor: use as few production
# requests as possible. Production is copied here ONCE
# (copy-prod-to-local.mjs) and every refactor worktree points at this copy.
#
# It is its own Supabase project ("sg-today-refactor", ports 553xx), apart
# from apps/scraper/scripts/audit-local.sh's "sg-today" (543xx). The audit
# ends with `supabase stop --no-backup`, which would wipe a shared database.
#
#   scripts/refactor/local-supabase.sh up      start it; first run applies the migrations
#   scripts/refactor/local-supabase.sh down    stop it and keep the data
#   scripts/refactor/local-supabase.sh status  print its URLs and keys
#   scripts/refactor/local-supabase.sh env     its URL and keys as dotenv lines
#
# Needs Docker (colima start) and the supabase CLI.
set -euo pipefail

REPO="$(cd "$(dirname "$0")/../.." && pwd)"
DIR="${REFACTOR_SUPABASE_DIR:-$HOME/.local/share/sg-today/refactor-supabase}"

prepare() {
  mkdir -p "$DIR/supabase/migrations"
  # Same config as the repo's, under another project id and ports 543xx → 553xx.
  # [inbucket] is dropped: it is disabled in the repo's config, and supabase
  # CLI 3.x refuses the section (renamed local_smtp).
  awk '/^\[/{skip = ($0 == "[inbucket]")} !skip' "$REPO/supabase/config.toml" |
    sed -e 's/^project_id = "sg-today"/project_id = "sg-today-refactor"/' \
        -e 's/= 5432\([0-9]\)$/= 5532\1/' \
        -e 's/^inspector_port = 8083$/inspector_port = 8183/' \
        > "$DIR/supabase/config.toml"
  cp "$REPO"/supabase/migrations/*.sql "$DIR/supabase/migrations/"
}

case "${1:-}" in
  up)
    prepare
    (cd "$DIR" && supabase start)
    # A migration added on the branch after the first start.
    (cd "$DIR" && supabase migration up --local)
    ;;
  down)
    (cd "$DIR" && supabase stop)
    ;;
  status)
    (cd "$DIR" && supabase status)
    ;;
  env)
    (cd "$DIR" && supabase status -o env) | awk -F= '
      $1=="API_URL"          { gsub(/"/,"",$2); print "NEXT_PUBLIC_SUPABASE_URL=" $2 }
      $1=="ANON_KEY"         { sub(/^[^=]*=/,""); gsub(/"/,""); print "NEXT_PUBLIC_SUPABASE_ANON_KEY=" $0 }
      $1=="SERVICE_ROLE_KEY" { sub(/^[^=]*=/,""); gsub(/"/,""); print "SUPABASE_SERVICE_ROLE_KEY=" $0 }
      $1=="DB_URL"           { sub(/^[^=]*=/,""); gsub(/"/,""); print "REFACTOR_SUPABASE_DB_URL=" $0 }'
    ;;
  *)
    echo "usage: $0 up|down|status|env" >&2
    exit 2
    ;;
esac
