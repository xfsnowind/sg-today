#!/usr/bin/env bash
# Fails if next/link is imported anywhere user-facing (non-admin).
set -e
cd "$(dirname "$0")/.."
matches=$(grep -rn "from \"next/link\"" components app 2>/dev/null | grep -v "/admin/" || true)
if [ -n "$matches" ]; then
  echo "ERROR: site-internal next/link imports found (use @/i18n/navigation):"
  echo "$matches"
  exit 1
fi
