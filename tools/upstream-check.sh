#!/usr/bin/env bash
# After an Unraid (or plugin) update: what changed upstream, and does it touch the theme?
#   tools/upstream-check.sh [theme-dir] [ssh-host]
#     theme-dir  default: themes/frosted-glass
#     ssh-host   default: $UNRAID_HOST, else .unraid-host
# Steps:
#   1. refreshes upstream/ from the server (working tree only, nothing committed),
#   2. lists changed upstream files vs the last commit,
#   3. lists the theme's class/id tokens that appear in changed upstream lines,
#   4. lists theme tokens that no longer exist anywhere on the server (dead selectors).
# upstream/ is a local-only git repo (ignored here, never pushed): diffs are against its last
# commit. When happy: commit upstream/ in that repo, tag unraid-<version>, adapt the theme,
# rebuild.
set -euo pipefail
cd "$(dirname "$0")/.."
theme="${1:-themes/frosted-glass}"
source tools/host.sh
host="${2:-$(unraid_host)}"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT

up=(git -C upstream)
prev="$("${up[@]}" show HEAD:UNRAID_VERSION 2>/dev/null || echo '?')"
tools/fetch-upstream.sh "$host" >/dev/null
echo "== Unraid $prev -> $(cat upstream/UNRAID_VERSION)"
"${up[@]}" --no-pager diff --no-color HEAD -- PLUGIN_VERSIONS | grep -E '^[-+][^-+]' || echo "(no plugin version changes)"

echo; echo "== changed upstream files"
"${up[@]}" add -N .
"${up[@]}" --no-pager diff --stat=120 HEAD -- webgui plugins | tail -n 40

( cd "$theme/tools" && [[ -d node_modules ]] || npm i -s >/dev/null 2>&1 )
node "$theme/tools/tokens.js" "$theme/dist" | sort -u > "$tmp/tokens"

echo; echo "== theme tokens in changed upstream lines (review these rules)"
"${up[@]}" --no-pager diff --no-color -U0 HEAD -- webgui plugins | grep -E '^[-+][^-+]' \
  | grep -ohE '[A-Za-z0-9_-]+' | sort -u > "$tmp/changed-words" || true
comm -12 "$tmp/tokens" "$tmp/changed-words" | tr '\n' ' '; echo

echo; echo "== theme tokens no longer found anywhere on $host (dead selectors)"
ssh "$host" 'find /usr/local/emhttp -path /usr/local/emhttp/plugins/custom.css -prune -o -type f \( -name "*.page" -o -name "*.php" -o -name "*.css" -o -name "*.js" -o -name "*.mjs" -o -name "*.html" \) -print0 | xargs -0 grep -ohE "[A-Za-z0-9_-]+" 2>/dev/null | sort -u' > "$tmp/words"
grep -vE '^\s*(#|$)' tools/dynamic-tokens.txt | awk '{print $1}' >> "$tmp/words"
sort -u -o "$tmp/words" "$tmp/words"
dead="$(comm -23 "$tmp/tokens" "$tmp/words")"
if [[ -n "$dead" ]]; then
  echo "$dead" | tr '\n' ' '; echo
  echo "Check in the browser first: classes built in JS show up here (add them to tools/dynamic-tokens.txt)."
  echo "Remove with: node $theme/tools/prune3.js $theme/dist <file-with-those-tokens> --write"
else
  echo "(none)"
fi
