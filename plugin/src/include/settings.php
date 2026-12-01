<?php
/*
 * Custom UI settings: shared by the tab pages (CustomUISet*.page) of Settings > Custom UI.
 * Unraid renders every tab in one request, so the form actions run once here and each tab
 * shows the result.
 */
require_once __DIR__ . '/lib.php';
require_once '/usr/local/emhttp/plugins/dynamix/include/Wrappers.php';

// run the posted action once per request; returns [message, error]
function cui_settings_post(): array {
    static $result = null;
    if ($result !== null) {
        return $result;
    }
    cui_ensure_dirs();
    $cui_msg = '';
    $cui_err = '';
    if ($_SERVER['REQUEST_METHOD'] === 'POST') {
        $action = $_POST['cui_action'] ?? '';
        switch ($action) {
            case 'options':
                $cfg = cui_cfg();
                foreach (['CSS', 'JS', 'LOADLAST', 'TAKEOVER'] as $key) {
                    // TAKEOVER is only on the form while custom.css is installed: keep it otherwise
                    if ($key === 'TAKEOVER' && !isset($_POST[$key])) continue;
                    $cfg[$key] = ($_POST[$key] ?? 'no') === 'yes' ? 'yes' : 'no';
                }
                $cfg['HISTORY'] = (string)max(1, min(50, (int)($_POST['HISTORY'] ?? 10)));
                cui_save_cfg($cfg);
                cui_history_prune();
                $cui_msg = 'Options saved.';
                break;

            case 'docker':
                $cfg = cui_cfg();
                foreach (['DOCKER_VIEW', 'DOCKER_HIDE_UNRAID', 'DOCKER_HIDE_COMPOSE', 'DOCKER_HIDE_NETWORKS', 'DOCKER_AUTO_ICONS'] as $key) {
                    // shown only while its plugin is installed: keep the stored value otherwise
                    if ($key === 'DOCKER_HIDE_NETWORKS' && !isset($_POST[$key])) continue;
                    $cfg[$key] = ($_POST[$key] ?? 'no') === 'yes' ? 'yes' : 'no';
                }
                // data folder: empty or Unraid's default = follow the default; else a folder under /mnt
                $dd = rtrim(trim((string)($_POST['DATA_DIR'] ?? '')), '/');
                if ($dd === cui_data_default()) $dd = '';
                if ($dd !== '' && (!preg_match('~^/mnt/[^/]+/.+~', $dd) || preg_match('~(^|/)\.\.?(/|$)~', $dd))) {
                    $cui_err = 'Data Folder: choose a folder under /mnt (the array or a pool), not the flash drive.';
                    break;
                }
                $cfg['DATA_DIR'] = $dd;
                $cui_err = cui_hide_rules_save((string)($_POST['HIDE_LABELS'] ?? ''));
                if ($cui_err !== '') break; // nothing saved: the form shows what was wrong
                cui_save_cfg($cfg);
                $cui_msg = 'Docker options saved.';
                break;

            case 'icons_refresh':
                require_once __DIR__ . '/docker.php';
                $cui_err = cui_di_refresh();
                foreach (CUI_LOGOS as $which) {
                    if (in_array(cui_logo_source($which), ['dashboard', 'url'], true)) {
                        @unlink(cui_tmp("logo-failed-$which"));
                        cui_logo_fetch($which); // written only when it changed
                    }
                }
                $cui_msg = $cui_err === '' ? 'Icons refreshed: new index loaded, logos checked, refused icons will be tried again.' : '';
                break;

            case 'icons_clear':
                require_once __DIR__ . '/docker.php';
                $cui_msg = 'Icon cache cleared (' . cui_dk_icon_clear_all() . ' files): icons are downloaded again on the next visit to Containers.';
                break;

            case 'promote': // preview -> live
                foreach (['css', 'js'] as $kind) {
                    $src = CUI_FLASH . "/preview/theme.$kind";
                    if (is_file($src)) {
                        $from = cui_origin_of('preview', $kind);
                        cui_origin('Promote' . ($from !== '' ? " ($from)" : ''));
                        cui_deploy('live', $kind, file_get_contents($src));
                    }
                }
                $cui_msg = 'Preview promoted to live (previous live kept in history).';
                break;

            case 'remove':
                cui_remove($_POST['channel'] ?? '', $_POST['kind'] ?? '');
                $cui_msg = 'Removed.';
                break;

            case 'restore':
                $cui_err = cui_history_restore($_POST['version'] ?? '');
                $cui_msg = $cui_err ? '' : 'Restored to live (current live kept in history).';
                break;

            case 'delete':
                cui_history_delete($_POST['version'] ?? '');
                $cui_msg = 'Version deleted.';
                break;

            case 'user':
                cui_save_user('css', $_POST['user_css'] ?? '');
                cui_save_user('js', $_POST['user_js'] ?? '');
                $cui_msg = 'Your CSS and JS saved.';
                break;

            case 'github':
                $cfg = cui_cfg();
                $labels = ['GH_REPO' => 'GitHub Repository', 'GH_CSS' => 'CSS File In The Repo', 'GH_JS' => 'JS File In The Repo',
                           'GH_PREVIEW_REF' => 'Preview Ref', 'GH_LIVE_REF' => 'Live Ref'];
                foreach ($labels as $key => $label) {
                    $cfg[$key] = trim($_POST[$key] ?? '');
                    if (!cui_cfg_value_ok($cfg[$key])) {
                        $cui_err = "$label: use only letters, digits and . _ / - : (no spaces or other signs).";
                        break 2; // nothing saved
                    }
                }
                cui_save_cfg($cfg);
                if (!empty($_POST['GH_TOKEN_CLEAR'])) {
                    cui_token_clear();
                } else {
                    cui_token_save($_POST['GH_TOKEN'] ?? '');
                }
                $cui_msg = 'GitHub source saved.';
                break;

            case 'komodo':
                $cfg = cui_cfg();
                $url = rtrim(trim($_POST['KOMODO_URL'] ?? ''), '/');
                if ($url !== '' && !preg_match('#^https?://[A-Za-z0-9.-]+(:\d{1,5})?(/[A-Za-z0-9._/-]*)?$#', $url)) {
                    $cui_err = 'Komodo URL: use http://host:port (for example http://192.168.1.10:9120).';
                    break;
                }
                $cfg['KOMODO_URL'] = $url;
                cui_save_cfg($cfg);
                @unlink(cui_tmp('komodo-url'));
                cui_status_clear('komodo');
                if (!empty($_POST['KOMODO_CLEAR'])) {
                    cui_komodo_clear();
                } else {
                    cui_komodo_save($_POST['KOMODO_KEY'] ?? '', $_POST['KOMODO_SECRET'] ?? '');
                }
                // with a key and no URL: save the address found now (the key goes only there)
                $cui_msg = 'Komodo settings saved.';
                if ($url === '' && cui_komodo_set()) {
                    $found = cui_komodo_url();
                    $cui_msg .= $found ? " Address found and saved: $found." : ' No Komodo container found: enter its URL.';
                }
                break;

            case 'pelican':
                $url = rtrim(trim($_POST['PELICAN_URL'] ?? ''), '/');
                if ($url !== '' && !preg_match('#^https?://[A-Za-z0-9.-]+(:\d{1,5})?(/[A-Za-z0-9._/-]*)?$#', $url)) {
                    $cui_err = 'Pelican URL: use http://host (for example http://192.168.1.10).';
                    break;
                }
                $cfg = cui_cfg();
                $cfg['PELICAN_URL'] = $url;
                cui_save_cfg($cfg);
                @unlink(cui_tmp('pelican-url'));
                cui_status_clear('pelican');
                @unlink(cui_tmp('pelican-servers.json'));
                if (!empty($_POST['PELICAN_CLEAR'])) cui_pelican_clear();
                else cui_pelican_save($_POST['PELICAN_KEY'] ?? '');
                $cui_msg = 'Pelican settings saved.';
                if ($url === '' && cui_pelican_key() !== null) {
                    $found = cui_pelican_url();
                    $cui_msg .= $found ? " Address found and saved: $found." : ' No Pelican panel container found: enter its URL.';
                }
                break;

            case 'sync':
                $channel = $_POST['channel'] ?? '';
                $cui_err = cui_github_sync($channel);
                $src = $cui_err ? null : cui_github_source($channel);
                $cui_msg = $src ? "$channel synced from {$src['repo']}@{$src['ref']} (" . substr($src['sha'], 0, 7) . ')' : '';
                break;

            case 'wallpaper':
                $cfg = cui_cfg();
                $pick = $_POST['WALLPAPER'] ?? CUI_WALLPAPER_DEFAULT;
                $cfg['WALLPAPER'] = ($pick === 'none' || in_array($pick, cui_wallpapers(), true)) ? $pick : CUI_WALLPAPER_DEFAULT;
                $cfg['WALLPAPER_DIM'] = (string)max(0, min(90, (int)($_POST['WALLPAPER_DIM'] ?? 70)));
                $fit = (string)($_POST['WALLPAPER_FIT'] ?? '');
                $pos = (string)($_POST['WALLPAPER_POS'] ?? '');
                $cfg['WALLPAPER_FIT'] = isset(CUI_WALLPAPER_FITS[$fit]) ? $fit : 'fill';
                $cfg['WALLPAPER_POS'] = isset(CUI_WALLPAPER_POSITIONS[$pos]) ? $pos : CUI_DEFAULTS['WALLPAPER_POS'];
                cui_save_cfg($cfg);
                cui_publish_assets(); // an image copied onto the flash since boot
                $cui_msg = 'Wallpaper saved.';
                break;

            case 'logo': // Komodo / Pelican logo source for the Containers page
                [$cui_msg, $cui_err] = cui_logo_save((string)($_POST['which'] ?? ''), (string)($_POST['LOGO_SRC'] ?? ''), (string)($_POST['LOGO_URL'] ?? ''));
                break;

            case 'wallpaper_delete':
                $cui_err = cui_wallpaper_delete($_POST['WALLPAPER'] ?? '');
                $cui_msg = $cui_err ? '' : 'Image deleted.';
                break;

            case 'assets':
                cui_sync_all();
                $cui_msg = 'Assets synced (flash -> web).';
                break;
        }
    }
    return $result = [$cui_msg, $cui_err];
}

// the shared styles, printed by the first tab only
function cui_settings_style(): string {
    static $done = false;
    if ($done) {
        return '';
    }
    $done = true;
    return <<<'CSS'
<style>
  /* Data Folder: Unraid's folder picker list opens at the field's top edge in this layout;
     below the field instead (field height + a small gap) */
  #cui-data-dir + .fileTree { margin-top: calc(var(--fg-size-control, 30px) + 6px); }
  /* a glass panel is its own layer (backdrop filter): the next panel would cover the open
     list, so the panel holding an open picker goes above its neighbours */
  .cui-panel:has(.fileTree[style*="display: block"]) { position: relative; z-index: 5; }
  .cui-dim { opacity: .6; }
  /* settings grouped by topic: one panel each (the theme makes them glass) */
  .cui-panel { margin: 0 0 16px; padding: 10px 16px 6px; border: 1px solid rgba(128,128,128,.25); border-radius: 12px; }
  .cui-panel-title { margin: 0 0 6px; font-weight: 600; font-size: 1.1em; }
  .cui-table { border-collapse: collapse; margin: 6px 0 2px; }
  .cui-table td, .cui-table th { padding: 4px 14px 4px 0; text-align: left; }
  .cui-code { width: 100%; max-width: 900px; height: 30vh; font-family: monospace; }
  /* Ace editor over Your CSS / Your JS: header (file, unsaved, tools), editor, cursor
     position; the theme gives it the glass look */
  .cui-ace-wrap { display: flex; flex-direction: column; width: 100%; box-sizing: border-box;
    border: 1px solid rgba(128,128,128,.3); border-radius: 8px; overflow: hidden; }
  .cui-ace-head { display: flex; align-items: center; gap: 12px; padding: 6px 6px 6px 12px; }
  .cui-ace-file { font-family: monospace; font-weight: 600; }
  .cui-ace-dirty { color: #ff9f0a; font-size: .95em; }
  .cui-ace-dirty::before { content: "\25CF  "; }
  .cui-ace-tools { display: flex; gap: 6px; margin-left: auto; }
  .cui-ace-tools input { margin: 0; }
  .cui-ace { height: 30vh; }
  .cui-ace-foot { padding: 3px 12px 4px; text-align: right; font-size: .9em; opacity: .6;
    font-variant-numeric: tabular-nums; }
  .cui-ace-full { position: fixed; inset: 16px; z-index: 100000; background: #1d1f21; }
  .cui-ace-full .cui-ace { flex: 1; height: auto; }
  /* the field label at the top of the editor (Unraid aligns it on the editor's baseline) */
  dt:has(+ dd .cui-ace-wrap) { align-self: start; padding-top: 10px; }
  /* History: one compact row per version */
  .cui-history-note { margin: 0 0 12px; }
  .cui-history { width: 100%; border-collapse: collapse; }
  .cui-history th, .cui-history td { padding: 3px 12px; text-align: left; white-space: nowrap; }
  .cui-history td:nth-child(2) { white-space: normal; }
  .cui-history-actions { width: 1%; text-align: right; }
  .cui-history-btns { display: flex; gap: 8px; justify-content: flex-end; }
  .cui-history .cui-history-btns form.cui-inline { display: block; margin: 0; padding: 0; } /* beats Unraid's .tab-content form:first-of-type padding */
  .cui-history-btns input { margin: 0; }
  .cui-inline { display: inline; margin: 0; }
  #cui-mode { font-weight: 600; }
  /* wallpaper: 16:9 thumbnail above the picker, slider with its value beside it */
  .cui-wp-thumb { display: block; width: 192px; aspect-ratio: 16 / 9; margin: 0 0 8px; border-radius: 8px;
    background: #152843 center / cover no-repeat; box-shadow: inset 0 0 0 0.5px rgba(255,255,255,.2); }
  .cui-wp-dim { display: flex; align-items: center; gap: 12px; }
  .cui-wp-dim input[type="range"] { width: 260px; margin: 0; }
  .cui-wp-dim output { min-width: 3em; font-variant-numeric: tabular-nums; }
  .cui-wp-actions { display: flex; gap: 12px; }
  /* Komodo / Pelican logo preview (or the icon used without one) */
  .cui-logo { display: inline-flex; align-items: center; justify-content: center; width: 30px; height: 30px; margin-right: 8px; vertical-align: middle; font-size: 18px; }
  .cui-logo img { max-width: 100%; max-height: 100%; }
  .cui-logo-url { width: 320px; max-width: 100%; }
  /* alignment: 3 x 3 grid of small cells (radio buttons), the chosen one filled */
  .cui-wp-posrow { display: flex; align-items: center; gap: 12px; width: max-content; }
  .cui-wp-pos { display: inline-grid; width: max-content; grid-template-columns: repeat(3, 26px); gap: 4px; padding: 4px;
    border-radius: 8px; box-shadow: inset 0 0 0 0.5px rgba(255,255,255,.2); vertical-align: middle; }
  .cui-wp-pos label { position: relative; display: block; margin: 0; cursor: pointer; }
  .cui-wp-pos input { position: absolute; opacity: 0; pointer-events: none; }
  .cui-wp-pos span { display: block; height: 18px; border-radius: 4px; background: rgba(255,255,255,.08);
    box-shadow: inset 0 0 0 0.5px rgba(255,255,255,.18); transition: background .15s; }
  .cui-wp-pos label:hover span { background: rgba(255,255,255,.18); }
  .cui-wp-pos input:checked + span { background: rgba(255,255,255,.85); }
  .cui-wp-pos input:focus-visible + span { outline: 2px solid rgba(255,255,255,.6); outline-offset: 1px; }
  .cui-wp-pos.cui-off { opacity: .4; pointer-events: none; }

</style>
CSS;
}

function cui_settings_notice(string $msg, string $err): string {
    $h = fn($s) => htmlspecialchars($s, ENT_QUOTES);
    // after a form post, turn this history entry into a plain GET: a browser refresh then
    // reloads the page instead of sending the action again (sync, delete, restore ...)
    $prg = ($_SERVER['REQUEST_METHOD'] ?? '') === 'POST'
        ? "<script>if(history.replaceState)history.replaceState(null,'',location.href);</script>"
        : '';
    return ($msg ? '<p class="green-text">' . $h($msg) . '</p>' : '')
         . ($err ? '<p class="red-text">' . $h($err) . '</p>' : '') . $prg;
}

function cui_info(string $rel): string {
    $file = CUI_FLASH . '/' . $rel;
    if (!is_file($file)) {
        return '<span class="cui-dim">none</span>';
    }
    return sprintf('%s, %s', round(filesize($file) / 1024, 1) . ' KB', date('Y-m-d H:i', filemtime($file)));
}

function cui_source_line(string $channel): string {
    $src = cui_github_source($channel);
    if (!$src) {
        return '<span class="cui-dim">not synced from GitHub</span>';
    }
    return htmlspecialchars("{$src['ref']} @ " . substr($src['sha'], 0, 7) . ', ' . date('Y-m-d H:i', strtotime($src['synced'])));
}
