#!/bin/sh
# Install (or reinstall) the launchd job that publishes armed Facebook group
# posts. Usage: sh apps/scraper/scripts/launchd/install-fb-publish.sh [--uninstall]
set -eu
LABEL=sg.sgtoday.fb-publish
DEST="$HOME/Library/LaunchAgents/$LABEL.plist"
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
if [ "${1:-}" = "--uninstall" ]; then
  rm -f "$DEST"
  echo "uninstalled $LABEL"
  exit 0
fi
HERE=$(cd "$(dirname "$0")" && pwd)
SCRAPER=$(cd "$HERE/../.." && pwd)
PNPM=$(command -v pnpm)
NODE_DIR=$(dirname "$(command -v node)")
LOG="$HOME/Library/Logs/sgtoday-fb-publish.log"
sed -e "s#__SCRAPER__#$SCRAPER#g" -e "s#__PNPM__#$PNPM#g" \
    -e "s#__PATH__#$NODE_DIR:$(dirname "$PNPM"):/usr/bin:/bin:/usr/sbin:/sbin#g" \
    -e "s#__LOG__#$LOG#g" "$HERE/$LABEL.plist" > "$DEST"
plutil -lint "$DEST"
launchctl bootstrap "gui/$(id -u)" "$DEST"
echo "installed $LABEL → $DEST (log: $LOG)"
