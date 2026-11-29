# Changes

From v2026.11.29b on, the changes are in the release notes on GitHub:
https://github.com/cristiandeschamps/unraid-custom-ui/releases (one line per merged pull
request). This file keeps the history before that.

### 2026.11.29a
- Hide containers: label `custom-ui.hide=true` keeps a container out of the Containers and
  Networks views; the eye icon in the toolbar shows hidden containers (remembered per browser)
  and turns orange when one of them needs attention.
- Labels other tools use (e.g. `glance.hide`, a Portainer hide label) can hide containers too:
  Settings > Custom UI > Docker > Also Hide Containers With.
- Collapse All is an icon now (its state in the tooltip).
- Containers without an icon get one from Dashboard Icons (matched by image, service, name or
  project), else a fitting symbol; icons from Dashboard Icons use their variant made for dark
  backgrounds (Settings > Custom UI > Docker > Find Missing Icons).
- Source buttons: Unraid first, then Compose, Komodo, Pelican, and plain Docker last.
- Update buttons are compact (cloud icon on a container, cloud + count on a stack; the word is in
  the tooltip), react clearly on hover and show a spinner while the update runs.
- Theme: Auto Update Applications settings page tidied (two boxes, aligned controls).

### 2026.11.29
- First public release of Custom UI (plugin id unraid-custom-ui), with the Frosted Glass theme
  for Unraid's black display theme. After installing: set Display to black, then
  Settings > Custom UI > Sources > Sync Live (the theme source is preset to this release).
- Themes: live and per-browser preview channels, version history with restore, GitHub sync
  (both files from one commit), your own CSS / JS with an editor.
- Wallpaper: default image (NASA, ESA, CSA, STScI; CC BY 4.0), your own images (copied to
  the flash assets folder), Fit (Fill Screen,
  Fit Whole Image, Stretch, Original Size, Tile), Alignment, Darkness.
- Docker page: Containers view (stacks, live CPU / memory / disk / network, health,
  logs with search, compose editing, stack actions) and Networks view, optional Komodo
  and Pelican integration. Komodo / Pelican logos from Dashboard Icons by default
  (fetched and cached), or a URL, or an icon only.
- Security: stored API keys are root-only and deleted on uninstall; values from containers
  are escaped; caches live in a private folder.
- No file uploads from the settings pages: Unraid 7.4.1 never completes multipart posts
  behind its login check. Themes come from GitHub (or the deploy script), wallpapers from
  the flash assets folder, logos from Dashboard Icons or a URL.
