#!/usr/bin/env bash
# Build or refresh upstream/ (repo root) from a running Unraid server: the stock web UI and
# installed plugins, as a reference for the theme's selectors.
#   tools/fetch-upstream.sh [ssh-host]      (default: $UNRAID_HOST, else .unraid-host)
# upstream/ is a local-only git repo (ignored by this repo, never pushed: it is Lime
# Technology's and the plugin authors' code). The first run creates it; afterwards review
# `git -C upstream diff --stat`, commit, and tag `unraid-<version>`.
# Kept: *.css, *.page templates and the page-layout PHP (where the markup lives).
# Skipped: custom.css, custom.ui and unraid-custom-ui (the theme and its loader), images, fonts, JS bundles.
set -euo pipefail
source "$(dirname "$0")/host.sh"
host="${1:-$(unraid_host)}"
mkdir -p "$(dirname "$0")/../upstream"
cd "$(dirname "$0")/../upstream"
[[ -d .git ]] || git init -q -b main

rm -rf webgui plugins
mkdir -p webgui plugins

rsync -a --prune-empty-dirs \
  --exclude='custom.css/' --exclude='custom.ui/' --exclude='unraid-custom-ui/' \
  --include='*/' \
  --include='*.css' --include='*.page' \
  --include='dynamix/include/DefaultPageLayout*' --include='dynamix/include/DefaultPageLayout/**' \
  --exclude='*' \
  "$host:/usr/local/emhttp/plugins/" plugins/

# Unraid core (dynamix + Unraid API web components) lives in webgui/, third-party plugins stay in plugins/
for core in dynamix dynamix.docker.manager dynamix.vm.manager dynamix.plugin.manager dynamix.my.servers \
            dynamix.apcupsd dynamix.gui.search unRAIDServer; do
  [[ -d "plugins/$core" ]] && mv "plugins/$core" webgui/
done

# The web components' CSS files carry a build hash (ui.BXyfTSus.css): drop it so diffs line up
find webgui/dynamix.my.servers -name '*.css' | while read -r f; do
  n="$(sed -E 's/[.-][A-Za-z0-9_]{8}\.css$/.css/' <<<"$f")"
  [[ "$f" != "$n" ]] && mv "$f" "$n"
done

ssh "$host" 'cat /etc/unraid-version' | sed -E 's/version="(.*)"/\1/' > UNRAID_VERSION
ssh "$host" 'for p in /boot/config/plugins/*.plg; do printf "%s %s\n" "$(basename "$p" .plg)" "$(plugin version "$p" 2>/dev/null)"; done' > PLUGIN_VERSIONS

echo "Unraid $(cat UNRAID_VERSION): $(find webgui plugins -type f | wc -l) files"
echo "Next: cd upstream && git add -A && git commit -m 'upstream: Unraid $(cat UNRAID_VERSION)' && git tag unraid-$(cat UNRAID_VERSION)"
