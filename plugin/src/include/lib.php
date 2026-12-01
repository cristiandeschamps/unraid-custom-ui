<?php
/*
 * Custom UI (unraid-custom-ui) - shared library.
 * Injects a theme (CSS + JS) and the user's own CSS/JS into every Unraid WebGUI page,
 * with a per-browser preview channel, load-last ordering, history and rollback.
 *
 * Inspired by WuSiYu's "Simple Custom WebUI CSS" plugin
 * (https://github.com/WuSiYu/unraid-custom-css, MIT).
 *
 * Every global name is prefixed (cui_ / CUI_ / customui-) so it cannot collide with
 * Unraid or another plugin.
 */

const CUI_NAME  = 'unraid-custom-ui';
const CUI_FLASH = '/boot/config/plugins/unraid-custom-ui';      // persistent (flash)
const CUI_WEB   = '/usr/local/emhttp/plugins/unraid-custom-ui'; // served (RAM), rebuilt at boot
const CUI_URL   = '/plugins/unraid-custom-ui';
const CUI_PREVIEW_COOKIE = 'customui-preview';

// managed files, relative to CUI_FLASH and CUI_WEB
const CUI_FILES = [
    'live/theme.css', 'live/theme.js',
    'preview/theme.css', 'preview/theme.js',
    'user.css', 'user.js',
];

const CUI_DEFAULTS = [
    'CSS'      => 'yes', // inject CSS
    'JS'       => 'yes', // inject JS
    'LOADLAST' => 'yes', // move the stylesheets to the end of <head> once the page is parsed
    'TAKEOVER' => 'no',  // disable the custom.css plugin's stylesheets on every page
    'HISTORY'  => '10',  // live versions kept for rollback
    // Docker view (Docker > Containers tab)
    'DOCKER_VIEW'        => 'yes', // show the Containers tab
    'DOCKER_HIDE_UNRAID' => 'no',  // hide Unraid's own "Docker Containers" tab
    'DOCKER_HIDE_COMPOSE' => 'no', // hide the Compose Manager plugin's "Compose" tab
    'DOCKER_HIDE_NETWORKS' => 'no', // hide the Docker Networks plugin's "Networks" tab
    'DOCKER_AUTO_ICONS'  => 'yes', // containers without an icon get one from Dashboard Icons
    // Data folder (icons, logos, Dashboard Icons index, theme history) on the array / a pool,
    // never the flash drive; empty = Unraid's default appdata location + unraid-custom-ui
    'DATA_DIR'           => '',
    // GitHub source: theme files pulled from a repository at a ref per channel. Defaults =
    // the Frosted Glass theme in this plugin's repository (build.sh writes the repository)
    'GH_REPO'        => 'cristiandeschamps/unraid-custom-ui', // owner/repo
    'GH_CSS'         => 'themes/frosted-glass/dist/style.css', // path of the CSS file in the repo
    'GH_JS'          => 'themes/frosted-glass/dist/theme.js', // path of the JS file (optional)
    'GH_PREVIEW_REF' => 'main', // branch / tag / commit for the preview channel
    'GH_LIVE_REF'    => 'latest', // live channel: "latest" = the newest published release
    // Komodo (optional): Core API URL; empty = found from the komodo-core container
    'KOMODO_URL'     => '',
    // Pelican (optional): panel URL; empty = found from the pelican panel container
    'PELICAN_URL'    => '',
    // Wallpaper: an image file in assets/ ("none" = no image) and the black veil over it
    // (0-90 %); the theme reads them as --cui-wallpaper / --cui-wallpaper-dim
    'WALLPAPER'      => 'cosmic-cliffs.jpg',
    'WALLPAPER_DIM'  => '70',
    // how the image covers the screen and where it is anchored (CUI_WALLPAPER_FITS /
    // CUI_WALLPAPER_POSITIONS); the theme reads --cui-wallpaper-size / -repeat / -position
    'WALLPAPER_FIT'  => 'fill',
    'WALLPAPER_POS'  => 'bottom-right', // Cosmic Cliffs: keeps the bright star's glow low in view, by the footer
    // Komodo / Pelican logo on the Containers page: dashboard, url or icon (cui_logo_source)
    'LOGO_KOMODO'    => 'dashboard',
    'LOGO_PELICAN'   => 'dashboard',
];

// the wallpaper the plugin installs (James Webb Space Telescope, NASA/ESA/CSA/STScI, CC BY 4.0)
const CUI_WALLPAPER_DEFAULT = 'cosmic-cliffs.jpg';
const CUI_WALLPAPER_EXT = ['jpg', 'jpeg', 'png', 'webp'];
const CUI_WALLPAPER_MAX = 5 * 1024 * 1024;
// fit => [label, background-size, background-repeat]
const CUI_WALLPAPER_FITS = [
    'fill'     => ['Fill Screen', 'cover', 'no-repeat'],
    'fit'      => ['Fit Whole Image', 'contain', 'no-repeat'],
    'stretch'  => ['Stretch', '100% 100%', 'no-repeat'],
    'original' => ['Original Size', 'auto', 'no-repeat'],
    'tile'     => ['Tile', 'auto', 'repeat'],
];
// alignment => [label, background-position], in reading order (the 3 x 3 picker)
const CUI_WALLPAPER_POSITIONS = [
    'top-left'    => ['Top Left', 'left top'],
    'top'         => ['Top', 'center top'],
    'top-right'   => ['Top Right', 'right top'],
    'left'        => ['Left', 'left center'],
    'center'      => ['Center', 'center center'],
    'right'       => ['Right', 'right center'],
    'bottom-left' => ['Bottom Left', 'left bottom'],
    'bottom'      => ['Bottom', 'center bottom'],
    'bottom-right' => ['Bottom Right', 'right bottom'],
];

// GitHub token: root-only file on the flash, never sent to the browser
const CUI_TOKEN_FILE = CUI_FLASH . '/github.token';
// Komodo API key + secret (JSON): root-only file on the flash, never sent to the browser
const CUI_KOMODO_FILE = CUI_FLASH . '/komodo.key';
// Pelican client API key: root-only file on the flash, never sent to the browser
const CUI_PELICAN_FILE = CUI_FLASH . '/pelican.key';

// Extra labels that hide a container on the Containers / Networks views, besides the built-in
// custom-ui.hide=true (labels other tools already use: glance.hide=true, a Portainer hide
// label...). One rule per line: `key` (the value must be true / yes / 1 / on) or `key=value`
// (exact value). Kept in its own file: the .cfg cannot hold "=" or separators.
const CUI_HIDE_LABELS_FILE = CUI_FLASH . '/hide-labels.txt';
const CUI_HIDE_RULE = '~^([A-Za-z0-9][A-Za-z0-9._/-]{0,127})(?:=([A-Za-z0-9._:/@+-]{0,128}))?$~';
const CUI_HIDE_MAX = 20;

// [[key, value|null], ...] from the file (invalid lines skipped)
function cui_hide_rules(): array {
    static $rules = null;
    if ($rules !== null) return $rules;
    $rules = [];
    foreach (preg_split('/\R/', (string)@file_get_contents(CUI_HIDE_LABELS_FILE)) as $line) {
        if (preg_match(CUI_HIDE_RULE, trim($line), $m)) $rules[] = [$m[1], isset($m[2]) ? $m[2] : null];
        if (count($rules) >= CUI_HIDE_MAX) break;
    }
    return $rules;
}

// save the rules typed in the settings (one per line); returns '' or an error, nothing saved on error
function cui_hide_rules_save(string $text): string {
    $lines = array_values(array_filter(array_map('trim', preg_split('/\R/', $text)), fn($l) => $l !== ''));
    if (count($lines) > CUI_HIDE_MAX) return 'At most ' . CUI_HIDE_MAX . ' labels.';
    foreach ($lines as $l) {
        if (!preg_match(CUI_HIDE_RULE, $l)) return "Not a label rule: '" . substr($l, 0, 60) . "' (use key or key=value: letters, digits and . _ / -)";
    }
    if (!$lines) {
        @unlink(CUI_HIDE_LABELS_FILE);
        return '';
    }
    file_put_contents(CUI_HIDE_LABELS_FILE, implode("\n", $lines) . "\n");
    return '';
}

function cui_cfg(): array {
    $cfg = CUI_DEFAULTS;
    $file = CUI_FLASH . '/unraid-custom-ui.cfg';
    if (is_file($file)) {
        $read = @parse_ini_file($file);
        if (is_array($read)) {
            $cfg = array_merge($cfg, array_intersect_key($read, CUI_DEFAULTS));
        }
    }
    return $cfg;
}

// characters a setting can hold (cui_save_cfg drops anything else): forms check with
// this first and show an error, so nothing is saved as something other than typed
const CUI_CFG_CHARS = 'A-Za-z0-9._/:-';
function cui_cfg_value_ok(string $v): bool {
    return preg_match('#^[' . CUI_CFG_CHARS . ']*$#', $v) === 1;
}

function cui_save_cfg(array $cfg): void {
    $out = '';
    foreach (array_intersect_key($cfg, CUI_DEFAULTS) as $key => $value) {
        // values: letters, digits and . _ / - : only (repo names, paths, refs, yes/no,
        // numbers, URLs); nothing that could break out of the quoted ini value
        $out .= $key . '="' . preg_replace('#[^A-Za-z0-9._/:-]#', '', (string)$value) . "\"\n";
    }
    file_put_contents(CUI_FLASH . '/unraid-custom-ui.cfg', $out);
}

function cui_on(array $cfg, string $key): bool {
    return ($cfg[$key] ?? 'no') === 'yes';
}

// WuSiYu's custom.css plugin installed? (Unraid's installed-plugin marker, or its web folder)
function cui_customcss_installed(): bool {
    return is_file('/var/log/plugins/custom.css.plg') || is_dir('/usr/local/emhttp/plugins/custom.css');
}

// ---- scratch / cache files ----------------------------------------------------

// Private folder in RAM for caches and scratch files, root-only. Some caches hold Docker
// or Komodo data, others decide where API keys are sent: not world-readable in /tmp.
const CUI_TMP = '/tmp/unraid-custom-ui';

// path of $name inside CUI_TMP (the folder itself with no name); creates the folder and
// refuses to use it when it is a symlink or owned by another user
function cui_tmp(string $name = ''): string {
    static $ready = false;
    if (!$ready) {
        if (!is_link(CUI_TMP) && !is_dir(CUI_TMP)) @mkdir(CUI_TMP, 0700);
        clearstatcache(true, CUI_TMP);
        $st = @lstat(CUI_TMP);
        $me = function_exists('posix_geteuid') ? posix_geteuid() : 0;
        if (!$st || is_link(CUI_TMP) || !is_dir(CUI_TMP) || $st['uid'] !== $me) {
            throw new RuntimeException(CUI_TMP . ' is not a folder owned by this user');
        }
        if (($st['mode'] & 0777) !== 0700) @chmod(CUI_TMP, 0700);
        $ready = true;
    }
    $name = preg_replace('/[^\w.-]/', '_', $name);
    return $name === '' ? CUI_TMP : CUI_TMP . '/' . $name;
}

// [status, body] of a connection check, cached 60 s in cui_tmp(): Unraid renders every
// Settings tab in one request, so without it each visit to Custom UI waited on Komodo and
// Pelican (4 s each when unreachable). Saving those settings clears it (cui_status_clear).
function cui_status_cached(string $name, callable $check): array {
    $f = cui_tmp("status-$name.json");
    if (is_file($f) && time() - filemtime($f) < 60) {
        $r = json_decode((string)file_get_contents($f), true);
        if (is_array($r) && count($r) === 2) return $r;
    }
    $r = $check();
    @file_put_contents($f, json_encode($r));
    return $r;
}

function cui_status_clear(string $name): void {
    @unlink(cui_tmp("status-$name.json"));
}

// ---- files ------------------------------------------------------------------

function cui_ensure_dirs(): void {
    foreach ([CUI_FLASH, CUI_FLASH . '/live', CUI_FLASH . '/preview',
              CUI_FLASH . '/assets', CUI_WEB, CUI_WEB . '/live', CUI_WEB . '/preview'] as $dir) {
        if (!is_dir($dir)) {
            mkdir($dir, 0755, true);
        }
    }
}

// ---- data folder (off the flash drive) -------------------------------------------
// What the plugin writes on its own or that grows (container icons, the Dashboard Icons
// index, Komodo / Pelican logos, theme history) lives in the data folder, on the array or a
// pool: the flash drive is only written when the admin saves settings or syncs a theme.
// Setting DATA_DIR; empty = Unraid's default appdata location (Settings > Docker) +
// unraid-custom-ui. While the folder cannot be used (array stopped, pool not mounted) the
// icons show as defaults and nothing is written anywhere else.
function cui_data_default(): string {
    $docker = @parse_ini_file('/boot/config/docker.cfg') ?: [];
    $app = rtrim(trim((string)($docker['DOCKER_APP_CONFIG_PATH'] ?? '')), '/');
    return $app !== '' ? "$app/unraid-custom-ui" : '';
}
function cui_data_setting(): string {
    $d = rtrim(trim((string)(cui_cfg()['DATA_DIR'] ?? '')), '/');
    return $d !== '' ? $d : cui_data_default();
}
// a usable data folder path: under /mnt/<disk or pool>/, no "..", and that disk / pool mounted
function cui_data_valid(string $d): bool {
    if (!preg_match('~^/mnt/([^/]+)/[^\0]+$~', $d, $m) || preg_match('~(^|/)\.\.?(/|$)~', $d)) return false;
    static $mounts = null;
    $mounts ??= array_map(fn($l) => explode(' ', $l)[1] ?? '', file('/proc/mounts', FILE_IGNORE_NEW_LINES) ?: []);
    return in_array("/mnt/{$m[1]}", $mounts, true);
}
// the data folder, or its $sub folder (created when needed); '' while it cannot be used
function cui_data_dir(string $sub = ''): string {
    $d = cui_data_setting();
    if (!cui_data_valid($d)) return '';
    $dir = $sub === '' ? $d : "$d/$sub";
    if (!is_dir($dir) && !@mkdir($dir, 0755, true)) return '';
    return $dir;
}

// copy one managed file flash -> web (or remove it from web when gone from flash)
function cui_publish(string $rel): void {
    $src = CUI_FLASH . '/' . $rel;
    $dst = CUI_WEB . '/' . $rel;
    if (is_file($src)) {
        copy($src, $dst);
        touch($dst, filemtime($src)); // keeps ?v= stable across reboots
    } elseif (is_file($dst)) {
        unlink($dst);
    }
}

// flash -> web for everything (install, boot, "Sync assets")
function cui_sync_all(): void {
    cui_ensure_dirs();
    foreach (CUI_FILES as $rel) {
        cui_publish($rel);
    }
    exec('rm -rf ' . escapeshellarg(CUI_WEB . '/assets'));
    exec('cp -r ' . escapeshellarg(CUI_FLASH . '/assets') . ' ' . escapeshellarg(CUI_WEB . '/assets'));
}

// ---- integration logos ----------------------------------------------------------

// Logos for the Komodo / Pelican marks on the Containers page. None is bundled (that
// artwork belongs to those projects). Per integration, a source (setting LOGO_<WHICH>):
//   dashboard  the project's icon from Dashboard Icons (homarr-labs/dashboard-icons, Apache
//              2.0 files, through jsDelivr as the project recommends), fetched once and
//              kept in the data folder (a newer one only with Refresh Icons); the default
//   url        an image URL the admin enters (logos/<which>.url), fetched and cached the same way
//   icon       no logo: the Font Awesome glyph
// When the logo cannot be had (fetch failed and nothing cached), the page shows the glyph.
// Logos are served by api.php?action=logo (cui_logo_serve), never as static files.
const CUI_LOGOS = ['komodo', 'pelican'];
const CUI_LOGO_SOURCES = ['dashboard' => 'Dashboard Icons', 'url' => 'From A URL', 'icon' => 'Icon Only'];
// (no upload: Unraid 7.4.1 never completes multipart posts behind its login check)
const CUI_LOGO_DASHBOARD = 'https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/svg/';
const CUI_LOGO_DASHBOARD_NAMES = ['komodo' => 'komodo', 'pelican' => 'pelican-panel'];
const CUI_LOGO_EXT = ['svg', 'png', 'webp', 'jpg'];
const CUI_LOGO_MAX = 256 << 10;
const CUI_LOGO_RETRY = 3600;        // after a failed fetch, wait an hour before trying again

function cui_logo_source(string $which): string {
    $src = (string)(cui_cfg()['LOGO_' . strtoupper($which)] ?? 'dashboard');
    return isset(CUI_LOGO_SOURCES[$src]) ? $src : 'dashboard';
}

// the cached (fetched) image for $which: <data folder>/logos/<which>.*
function cui_logo_file(string $which): ?string {
    $dir = cui_data_dir('logos');
    if ($dir === '') return null;
    foreach (glob("$dir/$which.*") ?: [] as $f) {
        if (in_array(strtolower(pathinfo($f, PATHINFO_EXTENSION)), CUI_LOGO_EXT, true)) return $f;
    }
    return null;
}

function cui_logo_url_setting(string $which): string {
    return trim((string)@file_get_contents(CUI_FLASH . "/logos/$which.url"));
}

// ---- images from the internet: header only, public addresses only ---------------------

// Format and size of an image from its header, read in plain PHP: nothing is decoded, so a
// crafted file can at worst be misread, never exploit a decoder. ['type', 'w', 'h'] for
// png / gif / jpg / webp / ico, ['type' => 'svg'] for an SVG (text, no size), else null.
function cui_img_head(string $raw): ?array {
    $n = strlen($raw);
    $u16 = fn(int $o, bool $be = true) => $o + 2 <= $n ? unpack($be ? 'n' : 'v', $raw, $o)[1] : 0;
    $u32 = fn(int $o) => $o + 4 <= $n ? unpack('N', $raw, $o)[1] : 0;
    if (str_starts_with($raw, "\x89PNG\r\n\x1a\n") && substr($raw, 12, 4) === 'IHDR') {
        return ['type' => 'png', 'w' => $u32(16), 'h' => $u32(20)];
    }
    if (str_starts_with($raw, 'GIF87a') || str_starts_with($raw, 'GIF89a')) {
        return ['type' => 'gif', 'w' => $u16(6, false), 'h' => $u16(8, false)];
    }
    if (str_starts_with($raw, "\xFF\xD8")) { // JPEG: walk the segments up to a frame header (SOFn)
        for ($i = 2, $steps = 0; $i + 9 < $n && $steps < 512; $steps++) {
            if ($raw[$i] !== "\xFF") return null;
            $m = ord($raw[$i + 1]);
            if ($m === 0xFF) { $i++; continue; } // fill byte
            if ($m >= 0xC0 && $m <= 0xCF && !in_array($m, [0xC4, 0xC8, 0xCC], true)) {
                return ['type' => 'jpg', 'w' => $u16($i + 7), 'h' => $u16($i + 5)];
            }
            if ($m === 0x01 || ($m >= 0xD0 && $m <= 0xD8)) { $i += 2; continue; } // no length
            $len = $u16($i + 2);
            if ($len < 2) return null;
            $i += 2 + $len;
        }
        return null;
    }
    if (str_starts_with($raw, 'RIFF') && substr($raw, 8, 4) === 'WEBP' && $n >= 30) {
        $b = fn(int $o) => ord($raw[$o]);
        switch (substr($raw, 12, 4)) {
            case 'VP8 ':
                return ['type' => 'webp', 'w' => $u16(26, false) & 0x3FFF, 'h' => $u16(28, false) & 0x3FFF];
            case 'VP8L':
                if ($b(20) !== 0x2F) return null;
                return ['type' => 'webp', 'w' => 1 + ($b(21) | (($b(22) & 0x3F) << 8)),
                        'h' => 1 + (($b(22) >> 6) | ($b(23) << 2) | (($b(24) & 0x0F) << 10))];
            case 'VP8X':
                return ['type' => 'webp', 'w' => 1 + ($b(24) | $b(25) << 8 | $b(26) << 16),
                        'h' => 1 + ($b(27) | $b(28) << 8 | $b(29) << 16)];
        }
        return null;
    }
    if (str_starts_with($raw, "\0\0\1\0") && $n >= 22 && $u16(4, false) >= 1) { // ICO: first entry
        return ['type' => 'ico', 'w' => ord($raw[6]) ?: 256, 'h' => ord($raw[7]) ?: 256];
    }
    if (preg_match('~^\s*(<\?xml[^>]*>\s*)?(<!--.*?-->\s*)*(<!DOCTYPE[^>]*>\s*)?<svg[\s>]~is', substr($raw, 0, 4096))) {
        return ['type' => 'svg'];
    }
    return null;
}
const CUI_IMG_TYPES = ['png' => 'image/png', 'gif' => 'image/gif', 'jpg' => 'image/jpeg', 'webp' => 'image/webp',
                       'ico' => 'image/x-icon', 'svg' => 'image/svg+xml'];

// true when every address of $host is a public one (not the LAN, loopback, link-local,
// CGNAT / Tailscale, ...); $ip gets the one to connect to
function cui_host_public(string $host, ?string &$ip): bool {
    $flags = defined('FILTER_FLAG_GLOBAL_RANGE') ? FILTER_FLAG_GLOBAL_RANGE : FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE;
    $host = trim($host, '[]');
    if (filter_var($host, FILTER_VALIDATE_IP)) {
        $ips = [$host];
    } else {
        $ips = @gethostbynamel($host) ?: [];
        foreach (@dns_get_record($host, DNS_AAAA) ?: [] as $r) if (!empty($r['ipv6'])) $ips[] = $r['ipv6'];
    }
    if (!$ips) return false;
    foreach ($ips as $a) if (!filter_var($a, FILTER_VALIDATE_IP, $flags)) return false;
    $ip = $ips[0];
    return true;
}

// GET $url for a file from the internet: public addresses only (each redirect checked again,
// the checked address pinned so DNS cannot change it in between), at most $max bytes.
// [bytes, error, size]: bytes null with error 'too-big' (size = Content-Length when sent, else
// null), 'private' (error text names the host) or another reason.
function cui_public_get(string $url, int $max, int $timeout = 10): array {
    for ($hop = 0; $hop <= 4; $hop++) {
        $p = parse_url($url);
        $scheme = strtolower($p['scheme'] ?? '');
        $host = $p['host'] ?? '';
        if (!in_array($scheme, ['http', 'https'], true) || $host === '') return [null, 'bad-url', null];
        if (!cui_host_public($host, $ip)) return [null, "private:$host", null];
        $port = $p['port'] ?? ($scheme === 'https' ? 443 : 80);
        $len = null;
        $loc = null;
        $ch = curl_init($url);
        curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS,
            CURLOPT_RESOLVE => [trim($host, '[]') . ":$port:" . (str_contains($ip, ':') ? "[$ip]" : $ip)],
            CURLOPT_CONNECTTIMEOUT => 4, CURLOPT_TIMEOUT => $timeout, CURLOPT_USERAGENT => 'Mozilla/5.0 (Unraid Custom UI)',
            CURLOPT_HEADERFUNCTION => function ($c, $h) use (&$len, &$loc) {
                if (preg_match('~^content-length:\s*(\d+)~i', $h, $m)) $len = (int)$m[1];
                if (preg_match('~^location:\s*(\S+)~i', $h, $m)) $loc = $m[1];
                return strlen($h);
            },
            CURLOPT_NOPROGRESS => false,
            CURLOPT_PROGRESSFUNCTION => fn($c, $dl, $got) => $got > $max ? 1 : 0]);
        $raw = curl_exec($ch);
        $code = curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        $aborted = curl_errno($ch) === CURLE_ABORTED_BY_CALLBACK;
        curl_close($ch);
        if ($aborted || ($len !== null && $len > $max) || (is_string($raw) && strlen($raw) > $max)) {
            return [null, 'too-big', $len];
        }
        if (in_array($code, [301, 302, 303, 307, 308], true) && $loc) { // follow, checked again
            $url = cui_url_join($url, $loc);
            continue;
        }
        return $code === 200 && is_string($raw) && $raw !== '' ? [$raw, '', strlen($raw)] : [null, "http-$code", null];
    }
    return [null, 'redirects', null];
}

// a Location header against the URL it came from (absolute, //host, /path or relative)
function cui_url_join(string $base, string $rel): string {
    if (preg_match('~^https?://~i', $rel)) return $rel;
    $b = parse_url($base);
    $origin = $b['scheme'] . '://' . (str_contains($b['host'], ':') ? "[{$b['host']}]" : $b['host']) . (isset($b['port']) ? ":{$b['port']}" : '');
    if (str_starts_with($rel, '//')) return $b['scheme'] . ':' . $rel;
    if (str_starts_with($rel, '/')) return $origin . $rel;
    return $origin . preg_replace('~/[^/]*$~', '/', $b['path'] ?? '/') . $rel;
}

// '' when $raw is an acceptable logo, else why not; $ext gets svg / png / webp / jpg.
// SVGs with scripts, event handlers or embedded HTML are refused (served from the web UI's
// own origin); raster images up to 1024 px a side.
function cui_logo_check(string $raw, ?string &$ext): string {
    if (strlen($raw) > CUI_LOGO_MAX) return 'The logo is larger than ' . round(CUI_LOGO_MAX / 1024) . ' KB.';
    if (preg_match('/<svg[\s>]/i', $raw)) {
        if (preg_match('/<script|<foreignobject|\bon[a-z]+\s*=|javascript:/i', $raw)) {
            return 'This SVG is not accepted (no scripts, event handlers or embedded HTML).';
        }
        $ext = 'svg';
        return '';
    }
    $sz = cui_img_head($raw); // header only: the logo is never decoded here
    $ext = in_array($sz['type'] ?? '', ['png', 'webp', 'jpg'], true) ? $sz['type'] : null;
    if (!$ext || $sz['w'] < 1 || $sz['h'] < 1 || $sz['w'] > 1024 || $sz['h'] > 1024) return 'Not an .svg, .png, .webp or .jpg image of at most 1024 x 1024 px.';
    return '';
}

// GET an image over http(s): [bytes, error]; at most CUI_LOGO_MAX, 3 redirects, 6 s
function cui_logo_download(string $url): array {
    if (!preg_match('~^https?://~i', $url)) return [null, 'Use an http:// or https:// URL.'];
    $ch = curl_init($url);
    curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_FOLLOWLOCATION => true, CURLOPT_MAXREDIRS => 3,
        CURLOPT_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS, CURLOPT_REDIR_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS,
        CURLOPT_CONNECTTIMEOUT => 4, CURLOPT_TIMEOUT => 6, CURLOPT_USERAGENT => 'Unraid Custom UI (logo cache)',
        CURLOPT_NOPROGRESS => false, CURLOPT_PROGRESSFUNCTION => fn($c, $dl, $got) => $got > CUI_LOGO_MAX ? 1 : 0]);
    $raw = curl_exec($ch);
    $st = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    $err = curl_error($ch);
    curl_close($ch);
    if (!is_string($raw) || $raw === '' || $st !== 200) return [null, $st ? "HTTP $st" : ($err ?: 'no answer')];
    return [$raw, ''];
}

// fetch the remote logo for $which into <data folder>/logos; '' or the error. Keeps the old
// copy when the new one cannot be had, and writes nothing when it did not change.
function cui_logo_fetch(string $which): string {
    $src = cui_logo_source($which);
    $url = $src === 'dashboard' ? CUI_LOGO_DASHBOARD . CUI_LOGO_DASHBOARD_NAMES[$which] . '.svg'
         : ($src === 'url' ? cui_logo_url_setting($which) : '');
    if ($url === '') return 'No URL set.';
    [$raw, $err] = cui_logo_download($url);
    if ($raw !== null) $err = cui_logo_check($raw, $ext);
    if ($err !== '') {
        @touch(cui_tmp("logo-failed-$which")); // back off for CUI_LOGO_RETRY
        return $err;
    }
    $dir = cui_data_dir('logos');
    if ($dir === '') return 'The data folder is not available.';
    @unlink(cui_tmp("logo-failed-$which"));
    if (@file_get_contents("$dir/$which.$ext") === $raw) return ''; // same logo: nothing written
    foreach (glob("$dir/$which.*") ?: [] as $f) @unlink($f);
    file_put_contents("$dir/$which.$ext", $raw);
    return '';
}

// which => URL of the logo endpoint (api.php?action=logo, with ?v= the cached copy's date so a
// new copy is not served from the browser cache), or null for the Font Awesome glyph (Icon
// Only). Never fetches: rendering a page must not wait on the network, and a server without
// Komodo / Pelican rows never asks for the image at all. The endpoint fetches on request.
function cui_logo_urls(): array {
    $out = [];
    foreach (CUI_LOGOS as $which) {
        if (cui_logo_source($which) === 'icon') {
            $out[$which] = null;
            continue;
        }
        $f = cui_logo_file($which);
        $out[$which] = CUI_URL . "/docker/api.php?action=logo&which=$which&v=" . ($f ? filemtime($f) : 0);
    }
    return $out;
}

// GET api.php?action=logo&which=: the cached logo, fetched first when missing (not again for
// an hour after a failure; a newer one only through Refresh Icons). Served like the container icons: an SVG gets a
// sandbox Content-Security-Policy, so opening it directly runs nothing (the content comes
// from outside: Dashboard Icons or an admin URL; cui_logo_check is only a second layer).
// 404 when there is none: the page then shows the Font Awesome glyph.
function cui_logo_serve(string $which): void {
    header_remove('Content-Type');
    $f = null;
    if (in_array($which, CUI_LOGOS, true) && cui_logo_source($which) !== 'icon') {
        $f = cui_logo_file($which);
        $failed = cui_tmp("logo-failed-$which");
        $stale = !$f; // fetched when missing; afterwards only by Refresh Icons (Settings > Docker)
        if ($stale && !(is_file($failed) && time() - filemtime($failed) < CUI_LOGO_RETRY)) {
            cui_logo_fetch($which);
            $f = cui_logo_file($which);
        }
    }
    header('X-Content-Type-Options: nosniff');
    if (!$f) {
        http_response_code(404);
        header('Cache-Control: no-store');
        return;
    }
    $ext = strtolower(pathinfo($f, PATHINFO_EXTENSION));
    header('Content-Type: ' . ['svg' => 'image/svg+xml', 'png' => 'image/png', 'webp' => 'image/webp', 'jpg' => 'image/jpeg'][$ext]);
    if ($ext === 'svg') header("Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox");
    // the URL carries the copy's date: cache for long only when it is the current copy
    header('Cache-Control: ' . ((string)($_GET['v'] ?? '') === (string)filemtime($f) ? 'private, max-age=31536000, immutable' : 'no-cache'));
    header('Content-Length: ' . filesize($f));
    readfile($f);
}

// save the source (and URL) for $which; a remote source is fetched now. Returns [message, error].
function cui_logo_save(string $which, string $src, string $url): array {
    if (!in_array($which, CUI_LOGOS, true) || !isset(CUI_LOGO_SOURCES[$src])) return ['', 'Unknown logo setting.'];
    $url = trim($url);
    if ($src === 'url') {
        if (!preg_match('~^https?://\S+$~i', $url)) return ['', 'Logo URL: use an http:// or https:// address.'];
        @mkdir(CUI_FLASH . '/logos', 0755, true);
        file_put_contents(CUI_FLASH . "/logos/$which.url", $url);
    }
    $cfg = cui_cfg();
    $cfg['LOGO_' . strtoupper($which)] = $src;
    cui_save_cfg($cfg);
    // a new remote source: drop the old copy and the back-off, fetch now
    if ($src === 'dashboard' || $src === 'url') {
        if (($dir = cui_data_dir('logos')) !== '') foreach (glob("$dir/$which.*") ?: [] as $f) @unlink($f);
        @unlink(cui_tmp("logo-failed-$which"));
        $err = cui_logo_fetch($which);
        if ($err !== '') return ['', "Saved, but the logo could not be fetched ($err): the icon is shown until it can be."];
    }
    return ['Logo saved.', ''];
}

// ---- wallpaper --------------------------------------------------------------

// copy images added to the flash assets/ since boot to the web folder (new or changed only)
function cui_publish_assets(): void {
    @mkdir(CUI_WEB . '/assets', 0755, true);
    foreach (glob(CUI_FLASH . '/assets/*') ?: [] as $f) {
        $w = CUI_WEB . '/assets/' . basename($f);
        if (is_file($f) && (!is_file($w) || filemtime($w) < filemtime($f))) @copy($f, $w);
    }
}

// image files in assets/ (flash), default first. Images are added by copying them there
// (flash share: config/plugins/unraid-custom-ui/assets); only names a setting can hold
// (letters, digits, . _ -) are listed.
function cui_wallpapers(): array {
    $list = [];
    foreach (glob(CUI_FLASH . '/assets/*') ?: [] as $path) {
        $name = basename($path);
        if (is_file($path) && preg_match('/^[A-Za-z0-9._-]+$/', $name)
            && in_array(strtolower(pathinfo($name, PATHINFO_EXTENSION)), CUI_WALLPAPER_EXT, true)) {
            $list[] = $name;
        }
    }
    usort($list, fn($a, $b) => ($b === CUI_WALLPAPER_DEFAULT) <=> ($a === CUI_WALLPAPER_DEFAULT) ?: strcmp($a, $b));
    return $list;
}

// readable label: "cosmic-cliffs.jpg" -> "Cosmic Cliffs (Default)", added images keep their name
function cui_wallpaper_label(string $name): string {
    if ($name === CUI_WALLPAPER_DEFAULT) {
        return 'Cosmic Cliffs (Default)';
    }
    return $name;
}

// remove an added image from the flash (never the default); falls back to the default wallpaper
function cui_wallpaper_delete(string $name): string {
    if ($name === CUI_WALLPAPER_DEFAULT || !in_array($name, cui_wallpapers(), true)) {
        return 'This image cannot be deleted.';
    }
    @unlink(CUI_FLASH . "/assets/$name");
    @unlink(CUI_WEB . "/assets/$name");
    $cfg = cui_cfg();
    if ($cfg['WALLPAPER'] === $name) {
        $cfg['WALLPAPER'] = CUI_WALLPAPER_DEFAULT;
        cui_save_cfg($cfg);
    }
    return '';
}

// the CSS variables the theme reads: chosen image (with ?v= so a replaced file is not
// served from cache), the veil, and the fit / alignment
function cui_wallpaper_css(array $cfg): string {
    $name = $cfg['WALLPAPER'] ?? CUI_WALLPAPER_DEFAULT;
    $image = 'none';
    if ($name !== 'none' && is_file(CUI_WEB . "/assets/$name")) {
        $image = 'url("' . CUI_URL . '/assets/' . rawurlencode($name) . '?v=' . filemtime(CUI_WEB . "/assets/$name") . '")';
    }
    $dim = max(0, min(90, (int)($cfg['WALLPAPER_DIM'] ?? 70)));
    [, $size, $repeat] = CUI_WALLPAPER_FITS[$cfg['WALLPAPER_FIT'] ?? ''] ?? CUI_WALLPAPER_FITS['fill'];
    [, $pos] = CUI_WALLPAPER_POSITIONS[$cfg['WALLPAPER_POS'] ?? ''] ?? CUI_WALLPAPER_POSITIONS[CUI_DEFAULTS['WALLPAPER_POS']];
    return ":root{--cui-wallpaper:$image;--cui-wallpaper-dim:rgb(0 0 0 / $dim%);"
         . "--cui-wallpaper-size:$size;--cui-wallpaper-repeat:$repeat;--cui-wallpaper-position:$pos}";
}

function cui_kind(string $filename): ?string {
    $ext = strtolower(pathinfo($filename, PATHINFO_EXTENSION));
    return in_array($ext, ['css', 'js'], true) ? $ext : null;
}

// Install a theme file into a channel. Live deploys keep the previous live file in history.
function cui_deploy(string $channel, string $kind, string $content): string {
    if (!in_array($channel, ['live', 'preview'], true) || !in_array($kind, ['css', 'js'], true)) {
        return 'invalid channel or file type';
    }
    cui_ensure_dirs();
    $rel = "$channel/theme.$kind";
    $target = CUI_FLASH . '/' . $rel;
    if ($channel === 'live' && is_file($target)) {
        cui_history_add($target, $kind);
    }
    file_put_contents($target, $content);
    file_put_contents("$target.origin", cui_origin()); // where it came from (History's Source)
    cui_publish($rel);
    return '';
}

// where the next deploy comes from ("GitHub main @ abc1234", "Upload: x.css", ...), saved
// next to each channel file and kept with it in the history
function cui_origin(?string $set = null): string {
    static $origin = '';
    if ($set !== null) {
        $origin = trim(preg_replace('/[\r\n]+/', ' ', $set));
    }
    return $origin;
}

// origin of a channel file ('' when unknown: deployed before origins were recorded)
function cui_origin_of(string $channel, string $kind): string {
    return trim((string)@file_get_contents(CUI_FLASH . "/$channel/theme.$kind.origin"));
}

function cui_remove(string $channel, string $kind): void {
    $rel = "$channel/theme.$kind";
    if (in_array($rel, CUI_FILES, true) && is_file(CUI_FLASH . '/' . $rel)) {
        if ($channel === 'live') {
            cui_history_add(CUI_FLASH . '/' . $rel, $kind);
        }
        unlink(CUI_FLASH . '/' . $rel);
        cui_publish($rel);
    }
}

function cui_save_user(string $kind, string $content): void {
    file_put_contents(CUI_FLASH . "/user.$kind", $content);
    cui_publish("user.$kind");
}

// ---- history (live versions) --------------------------------------------------

// in <data folder>/history; while the data folder is not available, no version is kept
function cui_history_dir(): string {
    return cui_data_dir('history');
}

function cui_history_add(string $file, string $kind): void {
    if (($dir = cui_history_dir()) === '') return;
    $name = 'theme-' . date('Ymd-His', filemtime($file)) . ".$kind";
    copy($file, "$dir/$name");
    file_put_contents("$dir/$name.origin", (string)@file_get_contents("$file.origin"));
    cui_history_prune();
}

// history files, newest first (timestamped names)
function cui_history(): array {
    $dir = cui_history_dir();
    $items = $dir === '' ? [] : (glob("$dir/theme-*.{css,js}", GLOB_BRACE) ?: []);
    rsort($items);
    return array_map('basename', $items);
}

// the history as versions: a CSS and a JS that went live within a minute of each other are
// one version (they are saved as two files, their timestamps can differ by a few seconds).
// Each: key (its first file's timestamp), time, files [kind => name], origin.
function cui_history_versions(): array {
    $files = [];
    foreach (cui_history() as $name) {
        if (preg_match('/^theme-(\d{8}-\d{6})\.(css|js)$/', $name, $m)) {
            $dt = DateTime::createFromFormat('Ymd-His', $m[1]);
            $files[] = ['name' => $name, 'kind' => $m[2], 'stamp' => $m[1], 'time' => $dt ? $dt->getTimestamp() : 0];
        }
    }
    usort($files, fn($a, $b) => $b['time'] <=> $a['time']);
    $versions = [];
    foreach ($files as $f) {
        $last = count($versions) - 1;
        if ($last >= 0 && !isset($versions[$last]['files'][$f['kind']]) && abs($versions[$last]['time'] - $f['time']) <= 60) {
            $versions[$last]['files'][$f['kind']] = $f['name'];
        } else {
            $versions[] = ['key' => $f['stamp'], 'time' => $f['time'], 'files' => [$f['kind'] => $f['name']]];
        }
    }
    foreach ($versions as &$v) {
        $v['origin'] = '';
        foreach (['css', 'js'] as $kind) {
            if ($v['origin'] === '' && isset($v['files'][$kind])) {
                $v['origin'] = trim((string)@file_get_contents(cui_history_dir() . '/' . $v['files'][$kind] . '.origin'));
            }
        }
    }
    unset($v);
    return $versions;
}

function cui_history_find(string $key): ?array {
    foreach (cui_history_versions() as $v) {
        if ($v['key'] === $key) {
            return $v;
        }
    }
    return null;
}

function cui_history_prune(): void {
    $keep = max(1, (int)(cui_cfg()['HISTORY'] ?? 10));
    foreach (array_slice(cui_history_versions(), $keep) as $v) {
        cui_history_remove_version($v);
    }
}

function cui_history_remove_version(array $v): void {
    foreach ($v['files'] as $name) {
        $dir = cui_history_dir();
        if ($dir === '') return;
        @unlink("$dir/$name");
        @unlink("$dir/$name.origin");
    }
}

// put a version back live (both files; the current live goes into the history first)
function cui_history_restore(string $key): string {
    $v = cui_history_find($key);
    if (!$v) {
        return 'unknown version';
    }
    $contents = []; // read first: deploying moves the current live into the history (and prunes)
    foreach ($v['files'] as $kind => $name) {
        $contents[$kind] = file_get_contents(cui_history_dir() . "/$name");
    }
    cui_origin('Restore Of ' . date('M j, H:i', $v['time']));
    foreach ($contents as $kind => $content) {
        $err = cui_deploy('live', $kind, $content);
        if ($err) {
            return $err;
        }
    }
    return '';
}

function cui_history_delete(string $key): void {
    $v = cui_history_find($key);
    if ($v) {
        cui_history_remove_version($v);
    }
}

// ---- page head ------------------------------------------------------------------

function cui_preview_active(): bool {
    return ($_COOKIE[CUI_PREVIEW_COOKIE] ?? '') === '1';
}

function cui_url(string $rel): ?string {
    $file = CUI_WEB . '/' . $rel;
    if (!is_file($file) || filesize($file) === 0) {
        return null;
    }
    return CUI_URL . '/' . $rel . '?v=' . filemtime($file);
}

// theme file for this browser: preview channel when previewing (falls back to live)
function cui_theme_rel(string $kind, bool $preview): string {
    if ($preview && is_file(CUI_WEB . "/preview/theme.$kind")) {
        return "preview/theme.$kind";
    }
    return "live/theme.$kind";
}

// Called from CustomUI_Loader.page, which Unraid evaluates inside <head> on every page.
function cui_render_head(): void {
    // Safe mode: add ?customui=off to any WebGUI URL to load the page without it
    if (($_GET['customui'] ?? '') === 'off') {
        echo "\n<!-- Custom UI: disabled for this page (?customui=off) -->\n";
        // previewing: the Unraid | Preview switch stays, to come back (no theme here: its
        // inline look alone)
        if (cui_preview_active()) echo cui_preview_switch(true);
        return;
    }
    $cfg = cui_cfg();
    $preview = cui_preview_active();
    $h = fn($s) => htmlspecialchars($s, ENT_QUOTES);

    echo "\n<!-- Custom UI -->\n";

    // page tabs as links (Ctrl / middle click, right-click > open in new tab): every page
    $tl = '/plugins/unraid-custom-ui/include/tablinks.js';
    echo '<script src="' . $tl . '?v=' . (@filemtime("/usr/local/emhttp$tl") ?: 0) . "\" defer></script>\n";

    // previewing (or takeover): the custom.css plugin's stylesheets must not mix in.
    // Its <link>s are already parsed (it renders earlier), so disabling them now avoids a flash.
    if ($preview || cui_on($cfg, 'TAKEOVER')) {
        echo "<script>document.querySelectorAll('link[href*=\"/plugins/custom.css/\"]')"
           . ".forEach(function(l){l.disabled=true;l.dataset.customuiDisabled='1';});</script>\n";
    }

    if (cui_on($cfg, 'CSS')) {
        // wallpaper settings as CSS variables (the theme falls back to its own defaults)
        echo '<style id="customui-wallpaper">' . cui_wallpaper_css($cfg) . "</style>\n";
        foreach (['customui-theme-css' => cui_theme_rel('css', $preview), 'customui-user-css' => 'user.css'] as $id => $rel) {
            if ($url = cui_url($rel)) {
                echo '<link rel="stylesheet" id="' . $id . '" href="' . $h($url) . "\">\n";
            }
        }
        if (cui_on($cfg, 'LOADLAST')) {
            // Unraid prints page/plugin stylesheets after this hook, so they win ties. Once the
            // page is parsed, re-append a copy of ours at the end of <head> (cached: instant)
            // and drop the original when the copy has loaded (no unstyled flash).
            echo "<script>document.addEventListener('DOMContentLoaded',function(){"
               . "['customui-theme-css','customui-user-css'].forEach(function(id){"
               . "var l=document.getElementById(id);if(!l)return;var c=l.cloneNode();c.id=id+'-last';"
               . "c.onload=function(){l.remove();};document.head.appendChild(c);});});</script>\n";
        }
    }

    if (cui_on($cfg, 'JS')) {
        foreach (['customui-theme-js' => cui_theme_rel('js', $preview), 'customui-user-js' => 'user.js'] as $id => $rel) {
            if ($url = cui_url($rel)) {
                echo '<script defer id="' . $id . '" src="' . $h($url) . "\"></script>\n";
            }
        }
    }

    if ($preview) {
        // html.customui-preview: lets themes keep room for the switch without html:has(),
        // which made every DOM change re-check the whole page (Docker: seconds per update)
        echo "<script>document.documentElement.classList.add('customui-preview');</script>\n";
        echo cui_preview_switch(false);
    }
}

// The preview switch, bottom left while this browser previews. Collapsed: a round yellow
// button, an eye (Preview) or a crossed eye (Unraid: the page without Custom UI). Hover or
// keyboard focus opens it into "Unraid | Preview | x": the same page with ?customui=off, with
// the preview theme, or leave preview (back to live). Shown on both pages, with its own
// look (the ?customui=off page has no theme); yellow, so a preview is never mistaken for
// live. Relative URLs and script navigation: Unraid's External Link guard stops absolute links.
function cui_preview_switch(bool $off): string {
    $css = <<<'CSS'
#customui-preview-badge{position:fixed;left:12px;bottom:44px;z-index:99999;display:flex;align-items:center;box-sizing:border-box;height:30px;min-width:30px;padding:0;border-radius:15px;background:#ffd60a;color:#1d1b1b;box-shadow:0 4px 14px rgba(0,0,0,.45);font:700 11px/1 clear-sans,sans-serif;letter-spacing:1px;text-transform:uppercase;outline:none}
#customui-preview-badge .customui-sw-icon{display:flex;align-items:center;justify-content:center;width:30px;height:30px;font-size:14px;cursor:default}
#customui-preview-badge .customui-sw-menu{display:none;align-items:center;gap:2px;height:100%;box-sizing:border-box;padding:3px 3px 3px 0}
#customui-preview-badge:is(:hover,:focus-within) .customui-sw-menu{display:flex}
#customui-preview-badge .customui-sw-menu a{display:flex;align-items:center;height:100%;padding:0 10px;border-radius:12px;color:#1d1b1b;text-decoration:none}
#customui-preview-badge .customui-sw-menu a:hover,#customui-preview-badge .customui-sw-menu a:focus-visible{background:rgba(0,0,0,.12);outline:none}
#customui-preview-badge .customui-sw-menu a.customui-on{background:#1d1b1b;color:#ffd60a;cursor:default}
#customui-preview-badge .customui-sw-menu a.customui-x{padding:0 9px;font-size:15px;letter-spacing:0}
CSS;
    $js = <<<'JS'
document.addEventListener('DOMContentLoaded',function(){
var off=OFF,w=document.createElement('div');w.id='customui-preview-badge';w.tabIndex=0;
w.title=off?'Stock Unraid (Custom UI off for this page): hover to switch':'Custom UI preview: hover to switch';
w.innerHTML='<span class="customui-sw-icon"><i class="fa '+(off?'fa-eye-slash':'fa-eye')+'" aria-hidden="true"></i></span><span class="customui-sw-menu" role="group" aria-label="Custom UI preview"></span>';
var m=w.lastChild;
function url(o){var u=new URL(location.href);if(o)u.searchParams.set('customui','off');else u.searchParams.delete('customui');return u.pathname+u.search+u.hash;}
function item(label,cls,title,go){var a=document.createElement('a');a.href=go||'#';a.textContent=label;a.title=title;if(cls)a.className=cls;
a.onclick=function(e){e.preventDefault();e.stopPropagation();if(cls==='customui-on')return;if(cls==='customui-x'){document.cookie='COOKIE=0;path=/;max-age=0;samesite=lax'+(location.protocol==='https:'?';secure':'');location.href=url(false);}else location.href=go;};m.appendChild(a);}
item('Unraid',off?'customui-on':'','This page without Custom UI (stock Unraid)',url(true));
item('Preview',off?'':'customui-on','This page with the preview theme',url(false));
item('×','customui-x','Leave preview (back to live)');
document.body.appendChild(w);});
JS;
    return '<style id="customui-preview-switch">' . $css . "</style>\n<script>"
        . str_replace(['OFF', 'COOKIE'], [$off ? 'true' : 'false', CUI_PREVIEW_COOKIE], $js) . "</script>\n";
}

// ---- GitHub source ------------------------------------------------------------------

function cui_token_set(): bool {
    return is_file(CUI_TOKEN_FILE) && filesize(CUI_TOKEN_FILE) > 0;
}

function cui_token_save(string $token): void {
    $token = trim($token);
    if ($token === '') {
        return;
    }
    file_put_contents(CUI_TOKEN_FILE, $token);
    chmod(CUI_TOKEN_FILE, 0600);
}

function cui_token_clear(): void {
    if (is_file(CUI_TOKEN_FILE)) {
        unlink(CUI_TOKEN_FILE);
    }
}

// ---- Komodo ---------------------------------------------------------------------------

function cui_komodo_creds(): ?array {
    if (!is_file(CUI_KOMODO_FILE)) return null;
    $c = json_decode((string)file_get_contents(CUI_KOMODO_FILE), true);
    return is_array($c) && ($c['key'] ?? '') !== '' && ($c['secret'] ?? '') !== '' ? $c : null;
}

function cui_komodo_set(): bool {
    return cui_komodo_creds() !== null;
}

// empty fields keep what is stored (the form never shows them back)
function cui_komodo_save(string $key, string $secret): void {
    $key = trim($key);
    $secret = trim($secret);
    if ($key === '' && $secret === '') return;
    $old = cui_komodo_creds() ?? [];
    $new = ['key' => $key !== '' ? $key : ($old['key'] ?? ''), 'secret' => $secret !== '' ? $secret : ($old['secret'] ?? '')];
    $old_umask = umask(0077);
    file_put_contents(CUI_KOMODO_FILE, json_encode($new));
    umask($old_umask);
    chmod(CUI_KOMODO_FILE, 0600);
}

function cui_komodo_clear(): void {
    if (is_file(CUI_KOMODO_FILE)) unlink(CUI_KOMODO_FILE);
}

// Core API base URL: the setting. With no setting, the address found by
// cui_komodo_detect(); once a key is stored, that address is saved as the setting the
// first time, so the key keeps going to that container and never to a look-alike
// image started later.
function cui_komodo_url(): ?string {
    $cfg = cui_cfg();
    $set = trim($cfg['KOMODO_URL'] ?? '');
    if ($set !== '') return rtrim($set, '/');
    $url = cui_komodo_detect();
    if ($url !== null && cui_komodo_set()) {
        $cfg['KOMODO_URL'] = $url;
        cui_save_cfg($cfg);
    }
    return $url;
}

// the komodo-core container's published port (host IP:port), else its first network IP
// on 9120. Only a suggestion until a key is stored (see cui_komodo_url). Cached 10 min.
function cui_komodo_detect(): ?string {
    $cache = cui_tmp('komodo-url');
    if (is_file($cache) && time() - filemtime($cache) < 600) return trim((string)file_get_contents($cache)) ?: null;
    $url = '';
    $id = trim((string)shell_exec("docker ps -q --filter ancestor=ghcr.io/moghtech/komodo-core:2 2>/dev/null | head -1"));
    if ($id === '') $id = trim((string)shell_exec("docker ps --format '{{.ID}} {{.Image}}' 2>/dev/null | awk '/komodo-core/{print $1; exit}'"));
    if ($id !== '') {
        $j = json_decode((string)shell_exec('docker inspect ' . escapeshellarg($id) . ' 2>/dev/null'), true)[0] ?? [];
        foreach ($j['NetworkSettings']['Ports']['9120/tcp'] ?? [] as $b) {
            $ip = ($b['HostIp'] ?? '') ?: '127.0.0.1';
            if ($ip === '0.0.0.0' || $ip === '::') $ip = '127.0.0.1';
            if (str_contains($ip, ':')) continue;
            $url = "http://$ip:" . $b['HostPort'];
            break;
        }
        if ($url === '') {
            foreach ($j['NetworkSettings']['Networks'] ?? [] as $n) {
                if (!empty($n['IPAddress'])) { $url = 'http://' . $n['IPAddress'] . ':9120'; break; }
            }
        }
    }
    @file_put_contents($cache, $url);
    return $url ?: null;
}

// Komodo's web UI for links ("Open In Komodo"): the komodo-core container's Traefik
// Host() rule when it has one (https), else the API URL. Cached 10 min.
function cui_komodo_web(): ?string {
    $cache = cui_tmp('komodo-web');
    if (is_file($cache) && time() - filemtime($cache) < 600) return trim((string)file_get_contents($cache)) ?: null;
    $web = '';
    $id = trim((string)shell_exec("docker ps --format '{{.ID}} {{.Image}}' 2>/dev/null | awk '/komodo-core/{print $1; exit}'"));
    if ($id !== '') {
        $labels = json_decode((string)shell_exec('docker inspect --format "{{json .Config.Labels}}" ' . escapeshellarg($id) . ' 2>/dev/null'), true) ?: [];
        foreach ($labels as $k => $v) {
            if (preg_match('/^traefik\.http\.routers\.[^.]+\.rule$/', $k) && preg_match('/Host\(`([A-Za-z0-9.-]+)`\)/', (string)$v, $m)) {
                $web = 'https://' . $m[1];
                break;
            }
        }
    }
    if ($web === '') $web = (string)cui_komodo_url();
    @file_put_contents($cache, $web);
    return $web ?: null;
}

// POST {base}/{read|execute|write}/{Type} with params; returns [status, decoded body]
function cui_komodo_call(string $kind, string $type, array $params = [], int $timeout = 8): array {
    $creds = cui_komodo_creds();
    $base = cui_komodo_url();
    if (!$creds || !$base) return [0, ['error' => $creds ? 'Komodo URL not found' : 'no API key']];
    $ch = curl_init("$base/$kind/$type");
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_POST           => true,
        CURLOPT_POSTFIELDS     => json_encode((object)$params),
        CURLOPT_HTTPHEADER     => ['Content-Type: application/json', 'X-Api-Key: ' . $creds['key'], 'X-Api-Secret: ' . $creds['secret']],
        CURLOPT_CONNECTTIMEOUT => 3,
        CURLOPT_TIMEOUT        => $timeout,
    ]);
    $body = curl_exec($ch);
    $st = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    $err = curl_error($ch);
    curl_close($ch);
    if ($body === false) return [0, ['error' => $err]];
    return [$st, json_decode((string)$body, true) ?? ['error' => mb_substr((string)$body, 0, 200)]];
}

// ---- Pelican ---------------------------------------------------------------------------

function cui_pelican_key(): ?string {
    $k = is_file(CUI_PELICAN_FILE) ? trim((string)file_get_contents(CUI_PELICAN_FILE)) : '';
    return $k !== '' ? $k : null;
}

function cui_pelican_save(string $key): void {
    $key = trim($key);
    if ($key === '') return;
    $old = umask(0077);
    file_put_contents(CUI_PELICAN_FILE, $key);
    umask($old);
    chmod(CUI_PELICAN_FILE, 0600);
}

function cui_pelican_clear(): void {
    if (is_file(CUI_PELICAN_FILE)) unlink(CUI_PELICAN_FILE);
}

// panel URL: the setting. With no setting, the address found by cui_pelican_detect();
// once a key is stored, that address is saved as the setting the first time (same as
// cui_komodo_url).
function cui_pelican_url(): ?string {
    $cfg = cui_cfg();
    $set = trim($cfg['PELICAN_URL'] ?? '');
    if ($set !== '') return rtrim($set, '/');
    $url = cui_pelican_detect();
    if ($url !== null && cui_pelican_key() !== null) {
        $cfg['PELICAN_URL'] = $url;
        cui_save_cfg($cfg);
    }
    return $url;
}

// the pelican panel container's IP on the network Traefik uses (or its first bridge
// network), port 80. Only a suggestion until a key is stored. Cached 10 min.
function cui_pelican_detect(): ?string {
    $cache = cui_tmp('pelican-url');
    if (is_file($cache) && time() - filemtime($cache) < 600) return trim((string)file_get_contents($cache)) ?: null;
    $url = '';
    $id = trim((string)shell_exec("docker ps --format '{{.ID}} {{.Image}}' 2>/dev/null | awk '/pelican\/panel/{print $1; exit}'"));
    if ($id !== '') {
        $j = json_decode((string)shell_exec('docker inspect ' . escapeshellarg($id) . ' 2>/dev/null'), true)[0] ?? [];
        $want = $j['Config']['Labels']['traefik.docker.network'] ?? '';
        $nets = $j['NetworkSettings']['Networks'] ?? [];
        $pick = $nets[$want]['IPAddress'] ?? '';
        if ($pick === '') {
            // a Docker bridge address (10.x / 172.x) is reachable from the host; a LAN
            // macvlan address often is not
            foreach ($nets as $n) {
                $ip = (string)($n['IPAddress'] ?? '');
                if (preg_match('/^(10|172)\./', $ip)) { $pick = $ip; break; }
            }
        }
        if ($pick !== '') $url = "http://$pick";
    }
    @file_put_contents($cache, $url);
    return $url ?: null;
}

// {GET|POST} {base}/api/client{path}; returns [status, decoded body]
function cui_pelican_call(string $method, string $path, ?array $body = null, int $timeout = 8): array {
    $key = cui_pelican_key();
    $base = cui_pelican_url();
    if (!$key || !$base) return [0, ['error' => $key ? 'Pelican URL not found' : 'no API key']];
    $ch = curl_init("$base/api/client$path");
    $opt = [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_HTTPHEADER     => ['Accept: application/json', 'Content-Type: application/json', "Authorization: Bearer $key"],
        CURLOPT_CONNECTTIMEOUT => 3,
        CURLOPT_TIMEOUT        => $timeout,
    ];
    if ($method === 'POST') {
        $opt[CURLOPT_POST] = true;
        $opt[CURLOPT_POSTFIELDS] = json_encode((object)($body ?? []));
    }
    curl_setopt_array($ch, $opt);
    $res = curl_exec($ch);
    $st = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    $err = curl_error($ch);
    curl_close($ch);
    if ($res === false) return [0, ['error' => $err]];
    $j = json_decode((string)$res, true);
    if ($st >= 400) return [$st, ['error' => $j['errors'][0]['detail'] ?? $j['message'] ?? "HTTP $st"]];
    return [$st, $j ?? []];
}

// GET a GitHub API path; returns [status, body]
function cui_github_get(string $path, string $accept = 'application/vnd.github+json'): array {
    $headers = ["Accept: $accept", 'User-Agent: unraid-custom-ui', 'X-GitHub-Api-Version: 2022-11-28'];
    if (cui_token_set()) {
        $headers[] = 'Authorization: Bearer ' . trim(file_get_contents(CUI_TOKEN_FILE));
    }
    $ch = curl_init('https://api.github.com' . $path);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_HTTPHEADER     => $headers,
        CURLOPT_TIMEOUT        => 20,
        CURLOPT_FOLLOWLOCATION => true,
    ]);
    $body = curl_exec($ch);
    $status = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    curl_close($ch);
    return [$status, $body === false ? '' : $body];
}

function cui_github_path(string $p): string {
    return implode('/', array_map('rawurlencode', explode('/', trim($p, '/'))));
}

// Pull the theme files for a channel from GitHub at its configured ref.
// Returns '' on success or an error message. Records the commit in <channel>/source.json.
function cui_github_sync(string $channel): string {
    if (!in_array($channel, ['live', 'preview'], true)) {
        return 'invalid channel';
    }
    $cfg = cui_cfg();
    $repo = $cfg['GH_REPO'];
    $ref = $cfg[$channel === 'live' ? 'GH_LIVE_REF' : 'GH_PREVIEW_REF'];
    if (!preg_match('#^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$#', $repo) || $ref === '' || $cfg['GH_CSS'] === '') {
        return 'GitHub source not configured (repository, CSS path and ref)';
    }
    // "latest": the newest published release (drafts and pre-releases are not "latest"),
    // resolved to its tag here, so the ref never has to change after a release. Recorded as
    // "latest (vYYYY.MM.DD)".
    if (strcasecmp($ref, 'latest') === 0) {
        [$st, $body] = cui_github_get("/repos/$repo/releases/latest");
        $tag = $st === 200 ? (string)(json_decode($body, true)['tag_name'] ?? '') : '';
        if ($tag === '') {
            return "GitHub: no published release to use as 'latest' (HTTP $st)";
        }
        $ref = "latest ($tag)";
        $resolve = $tag;
    } else {
        $resolve = $ref;
    }
    // resolve the ref to a commit first, so both files come from the same commit
    // (rawurlencode turns feature/x into feature%2Fx: GitHub accepts it, checked 2026-11-27)
    [$st, $body] = cui_github_get("/repos/$repo/commits/" . rawurlencode($resolve));
    if ($st !== 200) {
        return "GitHub: cannot resolve '$ref' (HTTP $st" . ($st === 404 ? ', check repository, ref and token' : '') . ')';
    }
    $sha = (string)(json_decode($body, true)['sha'] ?? '');
    if (!preg_match('/^[0-9a-f]{40}$/', $sha)) return "GitHub: '$ref' did not resolve to a commit";
    $files = ['css' => $cfg['GH_CSS'], 'js' => $cfg['GH_JS']];
    $fetched = [];
    foreach ($files as $kind => $path) {
        if ($path === '') {
            continue;
        }
        [$st, $content] = cui_github_get("/repos/$repo/contents/" . cui_github_path($path) . "?ref=$sha", 'application/vnd.github.raw');
        if ($st !== 200) {
            return "GitHub: cannot fetch $path at " . substr($sha, 0, 7) . " (HTTP $st)";
        }
        $fetched[$kind] = $content;
    }
    cui_origin("GitHub $ref @ " . substr($sha, 0, 7));
    foreach ($fetched as $kind => $content) {
        $err = cui_deploy($channel, $kind, $content);
        if ($err) {
            return $err;
        }
    }
    if ($cfg['GH_JS'] === '') {
        cui_remove($channel, 'js'); // the source has no JS: do not keep a stale one
    }
    file_put_contents(CUI_FLASH . "/$channel/source.json", json_encode([
        'repo' => $repo, 'ref' => $ref, 'sha' => $sha, 'synced' => date('c'),
    ]));
    return '';
}

function cui_github_source(string $channel): ?array {
    $file = CUI_FLASH . "/$channel/source.json";
    return is_file($file) ? json_decode(file_get_contents($file), true) : null;
}
