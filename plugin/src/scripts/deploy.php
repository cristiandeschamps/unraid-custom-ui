#!/usr/bin/php
<?php
/*
 * Custom UI command-line deploy (used by theme build tooling over SSH).
 *   deploy.php <live|preview> <file.css|file.js> [label]   install a theme file into a channel
 *                                                  (label: where it comes from, shown in History)
 *   deploy.php promote                             preview -> live
 *   deploy.php remove <live|preview> <css|js>      remove a channel file
 *   deploy.php sync <live|preview>                 pull the channel from GitHub (settings page config)
 *   deploy.php status                              list channel files
 * Live deploys keep the previous live version in history (rollback from the settings page).
 */
require_once __DIR__ . '/../include/lib.php';

$cmd = $argv[1] ?? '';

function cui_fail(string $msg): never {
    fwrite(STDERR, "Custom UI: $msg\n");
    exit(1);
}

switch ($cmd) {
    case 'live':
    case 'preview':
        $file = $argv[2] ?? '';
        if (!is_file($file)) {
            cui_fail("file not found: $file");
        }
        $kind = cui_kind($file) ?? cui_fail('only .css and .js files');
        cui_origin($argv[3] ?? 'Command Line');
        $err = cui_deploy($cmd, $kind, file_get_contents($file));
        $err && cui_fail($err);
        echo "Custom UI: deployed $cmd/theme.$kind\n";
        break;

    case 'promote':
        foreach (['css', 'js'] as $kind) {
            $src = CUI_FLASH . "/preview/theme.$kind";
            if (is_file($src)) {
                $from = cui_origin_of('preview', $kind);
                cui_origin('Promote' . ($from !== '' ? " ($from)" : ''));
                cui_deploy('live', $kind, file_get_contents($src));
                echo "Custom UI: promoted theme.$kind\n";
            }
        }
        break;

    case 'remove':
        cui_remove($argv[2] ?? '', $argv[3] ?? '');
        echo "Custom UI: removed\n";
        break;

    case 'sync':
        $channel = $argv[2] ?? '';
        $err = cui_github_sync($channel);
        $err && cui_fail($err);
        $src = cui_github_source($channel);
        echo "Custom UI: $channel synced from {$src['repo']}@{$src['ref']} (" . substr($src['sha'], 0, 7) . ")\n";
        break;

    case 'status':
        foreach (CUI_FILES as $rel) {
            $f = CUI_FLASH . '/' . $rel;
            printf("%-18s %s\n", $rel, is_file($f) ? filesize($f) . ' B, ' . date('Y-m-d H:i:s', filemtime($f)) : '-');
        }
        echo 'history: ' . count(cui_history_versions()) . " versions\n";
        break;

    default:
        cui_fail('usage: deploy.php <live|preview> <file> | sync <live|preview> | promote | remove <channel> <css|js> | status');
}
