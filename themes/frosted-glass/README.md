# Frosted Glass

A frosted glass theme for the Unraid 7.4 web UI: frosted glass panels, glass
controls, tables in rounded panels, and clear system colours for status, all over a
wallpaper. Written from scratch on top of Unraid's own CSS, with no third-party theme
code. It applies to Unraid's **black** theme only.

It covers every stock page (Dashboard, Main, Shares, Users, Settings, Plugins, Docker,
VMs, Apps, Stats, Tools, dialogs) and these plugins: Community Applications, Compose
Manager, Disk Location, Docker Networks, Network Stats, System Profiler,
System Stats, Top Processes, Unassigned Devices, ZFS Master, and Custom UI itself.

It is loaded by the **Custom UI** plugin (`../../plugin/`): `dist/style.css` as the theme CSS,
`dist/theme.js` as the theme JS.

## Known limitations

Designed and tested on desktop browsers. Phones and tablets are not fully tested: expect
some layout and usability issues on narrow screens (wide tables, some Dashboard tiles).

## Build and deploy

```
npm install
npm run build      # scss -> dist/style.css (Dart Sass, Biome format) + js -> dist/theme.js
npm run lint       # Biome lint and format check of scss/ and js/
npm run check      # lint + build + CSS analysis (syntax, overridden declarations)
npm run preview    # build + deploy to Custom UI's preview channel
npm run live       # check + deploy to the live channel (the previous version stays in history)
./deploy.sh sync   # Custom UI pulls the preview channel from GitHub (commit and push first)
```

Deploying uses SSH to `$UNRAID_HOST` or the host in `.unraid-host` (repo root). Only browsers with preview switched on
(**Settings > Custom UI**) see the preview channel.

The wallpaper comes from Custom UI: the plugin installs "Cosmic Cliffs" (James Webb Space
Telescope, NASA, ESA, CSA, STScI; CC BY 4.0) and its **Wallpaper** settings choose the image
(or one you copy to its flash assets folder) and the darkness of the veil over it. The theme reads them as
`--cui-wallpaper` / `--cui-wallpaper-dim`, with its own defaults (that image, 70%) when they
are not set (the `wallpaper` tokens in `scss/tokens/_index.scss`).

## Layout

```
scss/
  main.scss              entry point (order = cascade order)
  tokens/_index.scss     design tokens: radius, size, text, tint, glass, edge, table, page, motion
  tokens/_emit.scss      tokens -> CSS custom properties (--fg-<group>-<name>)
  lib/_mixins.scss       squircle, rim, glass-panel, glass-box, glass-control,
                         glass-hover/selected, glass-indicator, inset-box
  unraid/_variables.scss Unraid's own theme variables pointed at glass values
  global/                wallpaper
  shell/                 header, navigation, footer (every page)
  components/            shared pieces: forms, menus, meters, panels, status, switches,
                         tables, tabs, titles, tooltips, Unraid API web components
  pages/                 page-specific rules (Dashboard, Docker, VMs, Tools)
  plugins/               third-party plugin pages
js/                      small DOM helpers, concatenated into dist/theme.js
                         (page flags, nav scrolling, Disk Location trays, CA search, ...)
dist/                    built files (committed: Custom UI can pull them from GitHub)
tools/                   analysis and browser comparison tools
```

## Rules

- **Variables first.** If Unraid styles something through a variable
  (`webgui/dynamix/styles/themes/black.css`, `default-color-palette.css`), override the
  variable in `unraid/_variables.scss` instead of fighting its rules.
- **Tokens only.** Components use `t.v(group, name)`; a typo is a compile error. Corner
  radii come from the element's height (`t.corner(height)`, the 16/42 ratio).
- **Scope to the black theme** (`.Theme--black ...`), so switching Unraid's theme turns the
  glass off cleanly.
- **Selectors must exist upstream.** Every class and id must be in Unraid's markup or CSS
  for the targeted release; `../../tools/upstream-check.sh` reports dead ones. Classes built
  at runtime go in `../../tools/dynamic-tokens.txt`.
- **Performance.** No `html:has()` (JS sets classes on `<html>` instead,
  `js/page-flags.js`), no broad `:has()` on table cells, no `backdrop-filter` on glass
  nested in glass (it has no visible effect and costs GPU time on live tables).
- **`!important` only when measured necessary** (Unraid inline styles, plugin CSS loaded
  after the theme), with a comment saying why.
- Lessons built into the mixins: rims never extend outside a scroll container; nested glass
  boxes sit above their panel's rim so tooltips leaving them are not crossed by it; no
  scale on hover.

## Verify a page

`tools/cmp-in-page.js` (paste in an Unraid tab) swaps the stylesheet in place and diffs
every element's computed style between two versions. `tools/corner.js` measures corner
radii from screenshots.

## Credits

Unraid web UI by Lime Technology. Not affiliated with or endorsed by Lime Technology.
