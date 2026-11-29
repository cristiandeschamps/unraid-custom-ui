#!/usr/bin/env bash
# Deploy dist/style.css to the Unraid server (Custom UI plugin).
#   ./deploy.sh preview   -> Custom UI preview channel, from the local build (quick iteration)
#   ./deploy.sh live      -> Custom UI live channel, from the local build (previous kept in history)
#   ./deploy.sh sync      -> Custom UI plugin pulls the preview channel from GitHub
#                            (requires dist/style.css committed and pushed)
# Host: $UNRAID_HOST, else .unraid-host at the repo root (see tools/host.sh)
set -euo pipefail
cd "$(dirname "$0")"
source ../../tools/host.sh
host="$(unraid_host)"
case "${1:-}" in
  preview|live)
           # where this build comes from, shown in Custom UI's History (Source column)
           label="Local Build @ $(git rev-parse --short=7 HEAD)"
           git diff --quiet HEAD -- . 2>/dev/null || label="$label (uncommitted)"
           for f in dist/style.css dist/theme.js; do
             [[ -f "$f" ]] || continue
             ext="${f##*.}"
             scp -q "$f" "$host:/tmp/unraid-custom-ui-theme.$ext"
             ssh "$host" "php /usr/local/emhttp/plugins/unraid-custom-ui/scripts/deploy.php $1 /tmp/unraid-custom-ui-theme.$ext '$label' && rm /tmp/unraid-custom-ui-theme.$ext"
           done;;
  sync)    git diff --quiet -- dist && git diff --cached --quiet -- dist \
             || { echo "dist/ has uncommitted changes: commit and push first" >&2; exit 1; }
           git fetch -q && [[ -z "$(git log @{u}..HEAD --oneline)" ]] \
             || { echo "local commits not pushed: push first" >&2; exit 1; }
           ssh "$host" "php /usr/local/emhttp/plugins/unraid-custom-ui/scripts/deploy.php sync preview";;
  *) echo "usage: $0 preview|live|sync" >&2; exit 1;;
esac
