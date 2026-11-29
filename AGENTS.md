# Notes for contributors and coding agents

## Layout

- `plugin/`: the Custom UI plugin (id `unraid-custom-ui`). `plugin/build.sh` builds it.
- `themes/frosted-glass/`: the Frosted Glass theme (SCSS + JS). `npm run lint && npm run build`
  there, and commit `dist/` (CI fails when `dist/` differs from the sources).
- `tools/`: maintenance scripts. The scripts that talk to a server need `UNRAID_HOST` or a
  git-ignored `.unraid-host` file at the repo root.

## Pull requests

`main` is protected: every change goes through a pull request, the check "Check / Lint And
Build" must pass, and pull requests are merged with a merge commit (squash and rebase are off).
Workflow "PR: Ready for review" (`on-pull-request-ready.yml`) runs the checks
(`_check.yml`) when a pull request is opened, updated, reopened or marked ready; draft pull
requests are skipped until marked ready. A newer push cancels the run still going.

## Releases

Versions are **dates**, not SemVer: `YYYY.MM.DD`, with `a`, `b`, ... for another release the
same day (`2026.11.28`, `2026.11.28a`). Unraid decides whether a plugin update is newer with a
plain string compare (`strcmp` in `/usr/local/sbin/plugin` and the plugin manager), so SemVer
would order `1.10.0` before `1.9.0` and Unraid would neither offer nor install the update.

- **Plugin version** (in the `.plg`): no `v`. **Git tag and GitHub release**: `vYYYY.MM.DD`,
  title = the tag.
- **No bump levels**: the version is the date of the draft (plus a letter when that date is
  already released).

**A draft-release workflow does the work** (workflow "PR: Merged",
`.github/workflows/on-pull-request-close.yml`: after every merge into `main` it runs the checks
on the merge commit, then `tools/release-draft.sh`): it keeps one draft release with the next
version, GitHub's generated release notes (one line per merged pull request: write PR titles
for the people who install the plugin), and the `.plg` and `.txz` built for that version as
assets. **Publishing the draft is the release**; nobody makes a tag or a release by hand, and
nothing is committed for a release. Ask the owner before publishing: a published release
notifies everyone watching. No draft is kept while nothing shipped changed since the last
release (`plugin/src`, `plugin/build.sh`, `plugin/NOTICE`, `themes/*/dist`): docs or workflow
changes alone make no release. A change users must act on goes at the top of the draft's notes
(edit them on GitHub before publishing). Refresh the draft by running the workflow by hand.

Servers check `https://github.com/cristiandeschamps/unraid-custom-ui/releases/latest/download/unraid-custom-ui.plg`
(GitHub redirects it to the latest published release's `.plg`). `plugin/unraid-custom-ui.plg`
in the repository is only for installs made before v2026.11.29b, whose plugin URL is that raw
file: it is replaced once by the first release built by the workflow (its `.plg` carries the
new URL), then left alone. `plugin/CHANGES.md` is the history up to 2026.11.29a; later
history is the GitHub releases.
