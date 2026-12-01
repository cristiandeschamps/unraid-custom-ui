#!/usr/bin/env bash
# Keep the next release ready as a GitHub draft. Run after every merge to main by the workflow
# .github/workflows/on-pull-request-close.yml (or by hand: DRY_RUN=1 tools/release-draft.sh shows what
# it would do without touching the releases). Publishing the draft on GitHub is the release.
#
# - version: today's date (America/Toronto), YYYY.MM.DD, with a, b, ... when that date is
#   already tagged (never SemVer: Unraid compares plugin versions with strcmp, see AGENTS.md)
# - notes:   GitHub's generated release notes (the PRs merged since the latest published
#            release), with a short "how to update" header
# - assets:  the .txz and the .plg built for that version (plugin/build.sh release)
# - one draft: updated in place on every run (tag name, notes, target commit, assets replaced);
#   none when nothing shipped (plugin package files, built theme) changed since the release
#
# Needs: gh (authenticated: GH_TOKEN in the workflow), git history (fetch-depth 0), xz.
set -euo pipefail
cd "$(dirname "$0")/.."

repo="${GITHUB_REPOSITORY:-cristiandeschamps/unraid-custom-ui}"
sha="${RELEASE_SHA:-${GITHUB_SHA:-$(git rev-parse HEAD)}}" # the merge commit (RELEASE_SHA from the workflow)
name="unraid-custom-ui"
dry="${DRY_RUN:-}"

last="$(gh api "repos/$repo/releases/latest" --jq .tag_name 2>/dev/null || true)"
# what a release ships: the plugin package's files, and the built theme servers sync by tag.
# Nothing of it changed since the latest release (docs, workflows, the raw .plg on main...):
# no draft, and an open one is deleted (publishing it would re-ship the same code).
shipped=(plugin/src plugin/build.sh plugin/NOTICE ':(glob)themes/*/dist/**')
if [[ -n "$last" ]] && git diff --quiet "$last" "$sha" -- "${shipped[@]}"; then
  echo "nothing shipped changed since $last: no draft"
  if [[ -z "$dry" ]]; then
    for d in $(gh api "repos/$repo/releases?per_page=50" --jq '.[] | select(.draft) | .id'); do
      gh api -X DELETE "repos/$repo/releases/$d" >/dev/null
      echo "draft $d deleted"
    done
  fi
  exit 0
fi

# version: the first of YYYY.MM.DD, YYYY.MM.DDa, b ... that is not a tag yet
day="$(TZ=America/Toronto date +%Y.%m.%d)"
tags="$(gh api "repos/$repo/tags?per_page=100" --paginate --jq '.[].name')"
version=""
for s in "" {a..z}; do
  if ! grep -qx "v$day$s" <<<"$tags"; then
    version="$day$s"
    break
  fi
done
[[ -n "$version" ]] || { echo "error: no free version left for $day" >&2; exit 1; }
tag="v$version"

# notes: GitHub's generated release notes since the latest published release
args=(-f "tag_name=$tag" -f "target_commitish=$sha")
[[ -n "$last" ]] && args+=(-f "previous_tag_name=$last")
generated="$(gh api -X POST "repos/$repo/releases/generate-notes" "${args[@]}" --jq .body)"
body="$(cat <<EOF
**Update:** from **Plugins** in Unraid. New install: **Plugins > Install Plugin** with
\`https://github.com/$repo/releases/latest/download/$name.plg\`.
Theme: **Settings > Custom UI > Sources**, **Sync Live** (Live Ref \`latest\` follows every release; or \`$tag\` to pin this one).

$generated
EOF
)"

# the .plg's <CHANGES>: one line per pull request ("- Title (#12)")
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
sed -nE 's/^\* (.+) by @[^ ]+ in https:\/\/github\.com\/[^ ]+\/pull\/([0-9]+)$/- \1 (#\2)/p' <<<"$generated" >"$work/notes"
[[ -s "$work/notes" ]] || echo "- See https://github.com/$repo/releases/tag/$tag" >"$work/notes"

CUI_REPO="$repo" CUI_NOTES="$work/notes" plugin/build.sh release "$version"
assets=("plugin/dist/$name.plg" "plugin/dist/$name-$version.txz")

echo "version $tag at ${sha:0:7}, previous ${last:-none}"
if [[ -n "$dry" ]]; then
  echo "--- notes"
  echo "$body"
  echo "--- .plg <CHANGES>"
  cat "$work/notes"
  echo "--- assets: ${assets[*]}"
  exit 0
fi

# one draft: update the first one, delete any other
drafts="$(gh api "repos/$repo/releases?per_page=50" --jq '.[] | select(.draft) | .id')"
id="$(head -n1 <<<"$drafts")"
for other in $(tail -n +2 <<<"$drafts"); do
  gh api -X DELETE "repos/$repo/releases/$other" >/dev/null
done
fields=(-f "tag_name=$tag" -f "target_commitish=$sha" -f "name=$tag" -f "body=$body" -F "draft=true")
if [[ -n "$id" ]]; then
  gh api -X PATCH "repos/$repo/releases/$id" "${fields[@]}" >/dev/null
  for a in $(gh api "repos/$repo/releases/$id/assets" --jq '.[].id'); do
    gh api -X DELETE "repos/$repo/releases/assets/$a" >/dev/null
  done
  echo "draft $id updated"
else
  id="$(gh api -X POST "repos/$repo/releases" "${fields[@]}" --jq .id)"
  echo "draft $id created"
fi
for f in "${assets[@]}"; do
  gh api -X POST "https://uploads.github.com/repos/$repo/releases/$id/assets?name=$(basename "$f")" \
    -H "Content-Type: application/octet-stream" --input "$f" --jq .name
done
echo "draft ready: https://github.com/$repo/releases (publish it to release $tag)"
