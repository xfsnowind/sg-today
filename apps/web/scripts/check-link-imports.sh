#!/usr/bin/env bash
# Fails if a user-facing (non-admin) internal link can drop the /zh prefix:
# 1. an import of next/link (use @/i18n/navigation);
# 2. a plain <a> that is not external (target="_blank", mailto:, http(s)://)
#    and does not build its href with localizedPath(). An internal link is a
#    <Link> from @/i18n/navigation, or a bare <a> whose href goes through
#    localizedPath(href, locale) (#352, #353). check-prerender rule 6 checks the
#    same thing in the built /zh pages.
set -e
cd "$(dirname "$0")/.."
matches=$(grep -rn "from \"next/link\"" components app 2>/dev/null | grep -v "/admin/" || true)
if [ -n "$matches" ]; then
  echo "ERROR: site-internal next/link imports found (use @/i18n/navigation):"
  echo "$matches"
  exit 1
fi

# The opening tag may span lines and hold arrow functions, so `=>` does not end it.
anchors=$(find components app -name '*.tsx' -not -path '*/admin/*' -print0 | xargs -0 perl -0777 -ne '
  while (/<a\b((?:[^>]|(?<==)>)*)>/g) {
    my ($attrs, $pos) = ($1, $-[0]);
    next if $attrs =~ /target="_blank"|href="(?:mailto:|https?:\/\/)|localizedPath\(/;
    printf "%s:%d\n", $ARGV, 1 + (substr($_, 0, $pos) =~ tr/\n//);
  }')
if [ -n "$anchors" ]; then
  echo "ERROR: plain <a> internal links found (use <Link> from @/i18n/navigation, or build the href with localizedPath(href, locale)):"
  echo "$anchors"
  exit 1
fi
