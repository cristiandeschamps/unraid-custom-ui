# Custom UI for Unraid

**Custom UI**, an Unraid 7.4 plugin that loads themes and adds Docker and Networks views, and **Frosted Glass**, its frosted glass theme for the web UI.

| Folder | What it is |
| --- | --- |
| [`themes/frosted-glass/`](themes/frosted-glass/) | The theme: frosted glass panels, controls and tables for Unraid's black theme. SCSS plus a little JavaScript, built on top of Unraid's own CSS. |
| [`plugin/`](plugin/) | **Custom UI** (`unraid-custom-ui`), an Unraid plugin for the web UI: injects a theme (CSS + JS) and your own CSS/JS into every page (live and preview channels, version history and rollback, wallpaper with fit, alignment and darkness), and adds **Containers** and **Networks** views to the Docker page (stacks, live CPU / memory / disk / network, logs, compose editing, stack actions, optional Komodo and Pelican integration). Switch the Docker views off in **Settings > Custom UI > Docker** if you only want the theme. |
| [`tools/`](tools/) | Maintenance scripts: `release-draft.sh` keeps the next release ready as a draft (run by a workflow), `fetch-upstream.sh` builds a local reference copy of Unraid's web UI files, `upstream-check.sh` checks the theme against a new Unraid release. |

## Screenshots

[![Docker Containers view: host meters, search and source filters, containers grouped by stack with live CPU, memory and disk meters](docs/screenshots/containers.webp)](docs/screenshots/containers.webp)

| | |
| --- | --- |
| [![Container detail: status and live CPU, memory, disk and network graphs](docs/screenshots/container-detail.webp)](docs/screenshots/container-detail.webp)<br>**Container Detail** | [![Container network detail: network mode, ports, and per network driver, subnet, IP, MAC and traffic](docs/screenshots/container-network.webp)](docs/screenshots/container-network.webp)<br>**Container Network** |
| [![Container environment: variables with secrets masked on the server](docs/screenshots/container-environment.webp)](docs/screenshots/container-environment.webp)<br>**Container Environment** | [![Compose editor: the stack compose file and .env, saved in Komodo](docs/screenshots/container-compose.webp)](docs/screenshots/container-compose.webp)<br>**Container Compose** |
| [![Networks view: shared networks with subnets, traffic and members](docs/screenshots/networks.webp)](docs/screenshots/networks.webp)<br>**Networks** | [![Dashboard with Frosted Glass](docs/screenshots/dashboard.webp)](docs/screenshots/dashboard.webp)<br>**Dashboard** |
| [![Main page, array devices](docs/screenshots/main.webp)](docs/screenshots/main.webp)<br>**Main** | [![Settings, Custom UI theme channels](docs/screenshots/settings.webp)](docs/screenshots/settings.webp)<br>**Settings > Custom UI** |

## Install

1. In Unraid, **Plugins > Install Plugin**, paste
   `https://github.com/cristiandeschamps/unraid-custom-ui/releases/latest/download/unraid-custom-ui.plg`
   and click **Install**.
2. Set Unraid's display theme to **black** (**Settings > Display Settings**).
3. Open **Settings > Custom UI > Sources** and click **Sync Live**: the plugin downloads the
   Frosted Glass theme released with your plugin version from this repository (the
   repository, file paths and live ref are filled in already). Reload the page.

To try the newest theme before it is released, click **Sync Preview** (it follows `main`)
and switch preview on for your browser in **Settings > Custom UI**.

## Hiding Containers

Add the label `custom-ui.hide=true` to a container (Compose: under the service's `labels:`;
Unraid template: `--label custom-ui.hide=true` in **Extra Parameters**) and recreate it. The
Containers and Networks views then leave it out: its row, its stack's meters, the attention
bar, the network member lists, and a stack or shared network only hidden containers
use (Docker's own networks and host networks stay, without the hidden members). The eye
icon left of Collapse All shows them again (remembered per browser, one setting for both
views); it turns orange when a hidden container needs attention. The Running / Stopped totals
at the top still count hidden containers. Useful for helper
containers you rarely look at, and for screenshots. It only changes what is displayed: it is
not access control, and stack actions still apply to the whole stack.

Containers you already tag for other tools can be hidden too: **Settings > Custom UI >
Docker > Also Hide Containers With** takes one label per line, `key` (hidden when its value
is true / yes / 1 / on, e.g. `glance.hide`) or `key=value` (exact value, e.g. a Portainer
hide label such as `com.portainer.hide=true`).

## Build From Source

1. Tell the scripts which server to use: `echo tower > .unraid-host` (your server's SSH
   host; the file is git-ignored), or set `UNRAID_HOST`.
   Build and install the plugin: `plugin/build.sh install`.
   The built files are `plugin/dist/unraid-custom-ui.plg` and its `.txz` package. A release
   is installed from **Plugins > Install Plugin** with the plugin URL
   (the latest release's asset). Releases are drafted automatically on every merge to `main`
   and published by hand on GitHub (see [AGENTS.md](AGENTS.md)).
2. Build the theme: in `themes/frosted-glass/`, run `npm install`, then `npm run build`.
3. Load it: `npm run preview` sends the build to the preview channel (only browsers with
   preview switched on see it, from **Settings > Custom UI**). Then `npm run live` puts it
   live for everyone. The plugin can also pull the theme from a GitHub repository (settings
   **GitHub Repository**, **Preview Ref**, **Live Ref**).
4. Set Unraid's display theme to **black** (**Settings > Display Settings**). The glass
   applies only to the black theme, so switching themes turns it off.

Safe mode: add `?customui=off` to any web UI URL to load the page without the plugin.

Uninstall deletes the stored API keys (GitHub token, Komodo key, Pelican key). Themes,
history and settings stay in `/boot/config/plugins/unraid-custom-ui` so a reinstall restores
them; delete that folder to remove everything. Updates keep the keys.

## Known Limitations

- **Phones and tablets are not fully tested.** The theme and the Containers / Networks views
  are designed and tested on desktop browsers. On narrow screens the toolbars adapt, but
  expect some layout and usability issues elsewhere (wide tables, some Dashboard tiles).
  Unraid's own web UI is only partly responsive too.
- **No file uploads from the settings pages.** Unraid 7.4.1 never completes multipart form
  posts behind its login check (even its own upload endpoint hangs), so Custom UI offers
  none: install themes from GitHub (or the deploy script), add wallpapers by copying them to
  `config/plugins/unraid-custom-ui/assets` on the flash share, and use Dashboard Icons or an
  image URL for the Komodo / Pelican logos.
- Tested on Unraid 7.4.1 only (the plugin requires 7.4.1 or later). The glass theme applies
  to Unraid's **black** display theme only.

## Maintenance And Support

Custom UI is built for the author's own server and shared as is, in case it is useful to
someone else. It is maintained on a best-effort basis:

- It follows the Unraid release the author runs, and the author usually updates soon after
  a new Unraid release comes out, so fixes for it tend to follow quickly. There is no
  promised schedule, though.
- It is not listed in Community Apps, and there is no support thread. Issues and pull requests
  are welcome, but may get a late answer or none.
- Forks are welcome (MIT): take it, change it, publish your own.

Security reports are the exception: see [SECURITY.md](SECURITY.md).

## Keeping up with Unraid

The theme targets the markup and CSS of a specific Unraid release. After an Unraid or
plugin update, `tools/upstream-check.sh` fetches the server's web UI files and lists:

- the files that changed,
- the theme's classes and ids touched by those changes,
- the theme's selectors that no longer match anything on the server.

The reference copy of Unraid's files (`upstream/`) is kept locally and never committed
here: it is Lime Technology's and the plugin authors' code. Build your own from your
server (SSH host from `UNRAID_HOST` or `.unraid-host`):

```
tools/fetch-upstream.sh                      # creates upstream/ (its own local git repo)
cd upstream && git add -A && git commit -m "upstream: Unraid 7.4.0" && git tag unraid-7.4.0
```

That commit is the baseline: `tools/upstream-check.sh` compares the server against it.
Commit again (and tag each new Unraid release) once the theme is checked against the new
state, so the next check only shows what changed since.

## Security And Trust

- Custom UI injects the theme's JavaScript (and your own) into every web UI page, where it
  runs with your admin session, like any code in the web UI. Install themes only from a
  source you trust.
- **GitHub sync**: whoever can push to the configured repository and ref controls what runs
  on your server. Use a repository you own, and a tag or a commit (not a branch) for the
  Live ref. A sync resolves the ref to one commit and takes both files from it.
- API keys (GitHub token, Komodo, Pelican) are stored on the flash drive, readable by root
  only, and never sent to the browser. Uninstalling the plugin deletes them.
- To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Privacy

Custom UI collects nothing and loads no external fonts, analytics or scripts. The only
outbound requests:

- `api.github.com`, only when you sync a theme from GitHub;
- container icon URLs from Docker templates and labels, fetched by the server (as stock
  Unraid does) and cached on the flash drive;
- your own Komodo and Pelican servers, only when their API keys are set;
- `cdn.jsdelivr.net`, for the Komodo / Pelican logos from Dashboard Icons, or the logo URL you
  set: only when a Komodo or Pelican stack is shown on the Containers page (then cached, and
  refreshed weekly). Choose **Icon Only** in **Settings > Custom UI > Docker** to make none.
- `cdn.jsdelivr.net`, for icons of containers that have none: Dashboard Icons' index
  (`metadata.json`, once a week) and the matching icons (cached like other icons). Set **Find
  Missing Icons** to No in **Settings > Custom UI > Docker** to make none.

In the browser: one functional cookie (`customui-preview`, the preview channel switch) and
`localStorage` for view preferences (filters, collapsed stacks, Show Hidden). No consent banner is needed
for these.

## Credits

- Unraid web UI by Lime Technology. This project is not affiliated with or endorsed by
  Lime Technology.
- Custom UI's structure was inspired by WuSiYu's
  [Simple Custom WebUI CSS](https://github.com/WuSiYu/unraid-custom-css) plugin (MIT); see
  [`plugin/NOTICE`](plugin/NOTICE).
- No third-party logos are bundled. Komodo and Pelican stacks are marked with their icons
  from [Dashboard Icons](https://dashboardicons.com) by Homarr Labs (Apache 2.0 icon files;
  the logos belong to their owners, shown for identification only), downloaded at run time
  and cached; or an image URL you choose; or a Font Awesome icon.
- Wallpaper (`plugin/src/assets/cosmic-cliffs.jpg`, installed by Custom UI): "Cosmic Cliffs" in the Carina
  Nebula, James Webb Space Telescope. Credit: NASA, ESA, CSA, STScI
  ([source](https://esawebb.org/images/weic2205a)). Licensed
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), resized; not covered by this
  project's MIT license.

## License

[MIT](LICENSE), except the wallpaper (CC BY 4.0, see Credits).
