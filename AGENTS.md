# Notes for contributors and coding agents

## Layout

- `plugin/`: the Custom UI plugin (id `unraid-custom-ui`). `plugin/build.sh` builds it.
- `themes/frosted-glass/`: the Frosted Glass theme (SCSS + JS). `npm run lint && npm run build`
  there, and commit `dist/` (CI fails when `dist/` differs from the sources).
- `tools/`: maintenance scripts. The scripts that talk to a server need `UNRAID_HOST` or a
  git-ignored `.unraid-host` file at the repo root.

## Pull requests

`main` is protected: every change goes through a pull request, the `check` workflow must pass,
and pull requests are merged with a merge commit (squash and rebase are off).

## Releases

Versions are **dates**, not SemVer: `YYYY.MM.DD`, with `a`, `b`, ... for another release the
same day (`2026.11.28`, `2026.11.28a`). Unraid decides whether a plugin update is newer with a
plain string compare (`strcmp` in `/usr/local/sbin/plugin` and the plugin manager), so SemVer
would order `1.10.0` before `1.9.0` and Unraid would neither offer nor install the update.

- **Plugin version** (the `.plg` and the `CHANGES.md` heading `### YYYY.MM.DD`): no `v`.
- **Git tag and GitHub release**: `vYYYY.MM.DD`, title = the tag, notes = that version's
  `CHANGES.md` section, written for the people who install the plugin.
- **No bump levels**: the next version is the release date (plus a letter when that date is
  already released). A change users must act on is stated at the top of the notes.

Order (the `.plg` points at the release's `.txz` by URL and SHA256):

1. Add `### YYYY.MM.DD` to `plugin/CHANGES.md` (pull request, merged).
2. `plugin/build.sh release YYYY.MM.DD`: writes `plugin/unraid-custom-ui.plg` and
   `plugin/dist/unraid-custom-ui-YYYY.MM.DD.txz`.
3. `gh release create vYYYY.MM.DD --target main --title vYYYY.MM.DD --notes-file <notes>
   plugin/dist/unraid-custom-ui-YYYY.MM.DD.txz`
4. Only then merge `plugin/unraid-custom-ui.plg` into `main` through a pull request: servers
   check its raw URL for updates.

Ask the owner before publishing a release; a published release notifies everyone watching.
