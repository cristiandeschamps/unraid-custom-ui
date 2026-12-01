#!/usr/bin/env bash
# Build the Custom UI plugin (id unraid-custom-ui): a small .plg plus a .txz package with
# the web files, referenced by URL and SHA256 (the .plg stays a few KB on the flash drive).
#
#   ./build.sh                    dev build, version YYYY.MM.DD.HHMMSS (always newer)
#   ./build.sh install            dev build + install on the server ($UNRAID_HOST or
#                                 .unraid-host): the .txz is copied to where the .plg
#                                 expects it, so nothing is downloaded
#   ./build.sh release VERSION    VERSION = YYYY.MM.DD, or YYYY.MM.DDa, b ... for another
#                                 release the same day (never SemVer: Unraid compares plugin
#                                 versions with strcmp, see AGENTS.md). Writes
#                                 dist/unraid-custom-ui.plg and dist/unraid-custom-ui-VERSION.txz,
#                                 both assets of the GitHub release tagged vVERSION. Normally run
#                                 by tools/release-draft.sh (workflow "PR: Merged"), not by hand.
#
# Servers check the plugin URL https://github.com/<repo>/releases/latest/download/<name>.plg,
# which GitHub redirects to the .plg of the latest published release (Unraid's wget follows
# it). The .plg points at that release's .txz by URL and SHA256.
#
# CUI_REPO overrides the public repository (owner/name) the URLs point to.
# CUI_NOTES: a file with the release notes for the .plg's <CHANGES> (default: a link to the
# release on GitHub).
set -euo pipefail
cd "$(dirname "$0")"

name="unraid-custom-ui"
repo="${CUI_REPO:-cristiandeschamps/unraid-custom-ui}"
mode="${1:-dev}"
case "$mode" in
  dev | install) version="$(date +%Y.%m.%d.%H%M%S)" ;;
  release)
    version="${2:-}"
    if [[ ! "$version" =~ ^[0-9]{4}\.[0-9]{2}\.[0-9]{2}[a-z]?$ ]]; then
      echo "usage: build.sh release YYYY.MM.DD[a-z]" >&2
      exit 1
    fi
    ;;
  *)
    echo "usage: build.sh [install | release YYYY.MM.DD[a-z]]" >&2
    exit 1
    ;;
esac

emhttp="/usr/local/emhttp/plugins/$name"
txz="$name-$version.txz"
latest="https://github.com/$repo/releases/latest/download"
mkdir -p dist # not in git: a fresh clone has no dist/
rm -f dist/"$name"-*.txz # earlier builds

# ---- package: the web files as they sit on the server --------------------------------------
stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT
root="$stage$emhttp"
mkdir -p "$root/defaults"
tar -C src --exclude=./assets -cf - . | tar -C "$root" -xf -
cp src/assets/cosmic-cliffs.jpg "$root/defaults/" # copied to the flash drive when missing
cp NOTICE "$root/NOTICE"
# defaults that name this build: the repository the theme syncs from, and in a release the
# version (a fresh install's live ref becomes its tag, see CUI_RELEASE in lib.php)
lib="$root/include/lib.php"
grep -q "^const CUI_RELEASE = '';" "$lib" && grep -q "'cristiandeschamps/unraid-custom-ui'" "$lib" \
  || { echo "error: lib.php defaults not found (CUI_RELEASE / GH_REPO)" >&2; exit 1; }
sed -i "s#'cristiandeschamps/unraid-custom-ui'#'$repo'#" "$lib"
[[ "$mode" == release ]] && sed -i "s#^const CUI_RELEASE = '';#const CUI_RELEASE = '$version';#" "$lib"
chmod 755 "$root/scripts/deploy.php"
# reproducible: fixed owner, order, dates and modes, so the same sources give the same SHA256
# only the plugin folder (extracting usr/ at / would reset system folders' permissions)
tar --sort=name --owner=0 --group=0 --numeric-owner --mtime='2026-01-01 00:00Z' --mode='u+rwX,go+rX,go-w' \
  -C "$stage/usr/local/emhttp/plugins" -cJf "dist/$txz" "$name"
sha="$(sha256sum "dist/$txz" | cut -d' ' -f1)"

# ---- plugin file ----------------------------------------------------------------------------
plg="dist/$name.plg"
{
  cat <<EOF
<?xml version='1.0' standalone='yes'?>
<!DOCTYPE PLUGIN [
<!ENTITY name      "$name">
<!ENTITY author    "cristiandeschamps">
<!ENTITY version   "$version">
<!ENTITY launch    "Settings/CustomUI">
<!ENTITY gitURL    "https://github.com/$repo">
<!ENTITY pluginURL "$latest/$name.plg">
<!ENTITY pluginLOC "/boot/config/plugins/&name;">
<!ENTITY emhttpLOC "$emhttp">
]>
<PLUGIN name="&name;" author="&author;" version="&version;" launch="&launch;"
        pluginURL="&pluginURL;" support="&gitURL;/issues" project="&gitURL;"
        min="7.4.1" icon="paint-brush">

<CHANGES>
EOF
  # this version's notes (Unraid shows them on the Plugins page when the update is offered)
  {
    echo "### $version"
    if [[ -n "${CUI_NOTES:-}" && -s "${CUI_NOTES}" ]]; then cat "$CUI_NOTES"; else echo "- https://github.com/$repo/releases/tag/v$version"; fi
  } | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' # XML text
  cat <<EOF
</CHANGES>

<!-- The package: downloaded from the GitHub release unless already on the flash drive. -->
<FILE Name="&pluginLOC;/$txz">
<URL>&gitURL;/releases/download/v&version;/$txz</URL>
<SHA256>$sha</SHA256>
</FILE>

<!-- Fresh code on every install / update (user data on the flash is kept), older
     packages removed, default wallpaper copied when missing, files published. -->
<FILE Run="/bin/bash">
<INLINE>
rm -rf &emhttpLOC;
# -m: files get the install time (the package's dates are fixed for a reproducible SHA256;
# the pages use file dates as cache-busters, which must change with every version)
tar -xmJf &pluginLOC;/$txz -C /usr/local/emhttp/plugins || { echo "Custom UI: could not unpack &pluginLOC;/$txz"; exit 1; }
find &pluginLOC; -maxdepth 1 -name '&name;-*.txz' ! -name '$txz' -delete
mkdir -p &pluginLOC;/assets
[ -f &pluginLOC;/assets/cosmic-cliffs.jpg ] || cp &emhttpLOC;/defaults/cosmic-cliffs.jpg &pluginLOC;/assets/
php -r 'require "&emhttpLOC;/include/lib.php"; cui_sync_all();' || true
echo "Custom UI $version installed. Settings > Utilities > Custom UI"
exit 0
</INLINE>
</FILE>

<!-- Uninstall (not run on update): remove the code, the caches and the stored API keys
     (GitHub token, Komodo key, Pelican key). Themes, history and settings stay on the
     flash drive (&pluginLOC;) so a reinstall restores them; delete that folder by hand
     to remove everything. -->
<FILE Run="/bin/bash" Method="remove">
<INLINE>
rm -rf &emhttpLOC; /tmp/&name;
rm -f &pluginLOC;/github.token &pluginLOC;/komodo.key &pluginLOC;/pelican.key &pluginLOC;/&name;-*.txz
echo "Custom UI removed: API keys deleted; themes, history and settings kept in &pluginLOC;"
exit 0
</INLINE>
</FILE>

</PLUGIN>
EOF
} >"$plg"

echo "built $plg + dist/$txz ($version, $(du -h "dist/$txz" | cut -f1), sha256 ${sha:0:12}...)"

if [[ "$mode" == install ]]; then
  source ../tools/host.sh
  host="$(unraid_host)"
  # the package goes where the .plg expects it, so nothing is downloaded
  ssh "$host" "mkdir -p /boot/config/plugins/$name"
  scp -q "dist/$txz" "$host:/boot/config/plugins/$name/$txz"
  scp -q "$plg" "$host:/tmp/$name.plg"
  # forced: a dev version (YYYY.MM.DD.HHMMSS) sorts below a lettered release of the same day
  # (strcmp: "." < "a"), and plugin would skip it quietly
  ssh "$host" "plugin install /tmp/$name.plg forced 2>&1 | tail -6"
fi
