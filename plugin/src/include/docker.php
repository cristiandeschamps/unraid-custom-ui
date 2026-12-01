<?php
/*
 * Custom UI - Docker view: server side.
 * One JSON snapshot of every container, grouped client side by compose project.
 * Sources: Unraid's DockerClient (icon, WebUI, manager, status text, networks: what
 * Unraid's own Docker page shows) + the Docker engine API for the compose labels.
 * Live CPU / memory are NOT here: the page subscribes to Unraid's own "dockerload"
 * channel (docker stats every second), shared with Unraid's Docker page.
 */

$docroot ??= ($_SERVER['DOCUMENT_ROOT'] ?: '/usr/local/emhttp');
require_once "$docroot/plugins/dynamix.docker.manager/include/DockerClient.php";
require_once "$docroot/plugins/unraid-custom-ui/include/lib.php";

const CUI_DK_SOCKET = '/var/run/docker.sock';

// GET a Docker engine API path over the unix socket; null on failure
function cui_dk_engine(string $path): ?array {
    $ch = curl_init('http://localhost' . $path);
    curl_setopt_array($ch, [
        CURLOPT_UNIX_SOCKET_PATH => CUI_DK_SOCKET,
        CURLOPT_RETURNTRANSFER   => true,
        CURLOPT_TIMEOUT          => 5,
    ]);
    $body = curl_exec($ch);
    $code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    if ($body === false || $code !== 200) return null;
    $json = json_decode($body, true);
    return is_array($json) ? $json : null;
}

// "Up 10 hours (healthy)" -> healthy | unhealthy | starting | null
function cui_dk_health(string $status): ?string {
    if (str_contains($status, '(healthy)')) return 'healthy';
    if (str_contains($status, '(unhealthy)')) return 'unhealthy';
    if (str_contains($status, 'health: starting')) return 'starting';
    return null;
}

// host figures for the summary meters
function cui_dk_host(): array {
    // CPU busy % over a 250 ms window (two /proc/stat samples)
    $sample = function (): array {
        $line = strtok((string)@file_get_contents('/proc/stat'), "\n");
        if (!$line || !str_starts_with($line, 'cpu ')) return [0, 0];
        $f = array_map('intval', preg_split('/\s+/', trim(substr($line, 4))));
        return [array_sum($f), ($f[3] ?? 0) + ($f[4] ?? 0)]; // total, idle + iowait
    };
    $a = $sample();
    usleep(250000);
    $b = $sample();
    $dt = $b[0] - $a[0];
    $cpu = $dt > 0 ? round((1 - ($b[1] - $a[1]) / $dt) * 100, 1) : 0;
    $mem = [];
    foreach (file('/proc/meminfo') ?: [] as $l) {
        if (preg_match('/^(MemTotal|MemAvailable):\s+(\d+)/', $l, $m)) $mem[$m[1]] = (int)$m[2] * 1024;
    }
    $root = is_dir('/var/lib/docker') ? '/var/lib/docker' : '/';
    $df = cui_dk_df();
    return [
        'ncpu'     => (int)trim((string)shell_exec('nproc')) ?: 1,
        'cpu'      => $cpu,
        'memTotal' => $mem['MemTotal'] ?? 0,
        'memAvail' => $mem['MemAvailable'] ?? 0,
        // the filesystem holding Docker (e.g. a whole ZFS pool dedicated to Docker)
        'diskSize' => (int)@disk_total_space($root),
        'diskFree' => (int)@disk_free_space($root),
        // Docker's own usage (engine /system/df), cached
        'docker'   => $df,
    ];
}

// Docker's own disk usage: images, build cache, containers (writable layers), volumes.
// /system/df walks every layer (~0.6 s on a 77-container server): cached for 60 s in RAM (cui_tmp).
function cui_dk_df(): ?array {
    $cache = cui_tmp('docker-df.json');
    if (is_file($cache) && time() - filemtime($cache) < 60) {
        $hit = json_decode((string)@file_get_contents($cache), true);
        if (is_array($hit)) return $hit;
    }
    $df = cui_dk_engine('/system/df');
    if (!$df) return null;
    $sum = fn(?array $list, callable $size) => array_sum(array_map($size, $list ?? []));
    $out = [
        'images'     => (int)($df['LayersSize'] ?? 0),
        'build'      => $sum($df['BuildCache'] ?? [], fn($b) => (int)($b['Size'] ?? 0)),
        'containers' => $sum($df['Containers'] ?? [], fn($c) => (int)($c['SizeRw'] ?? 0)),
        'volumes'    => $sum($df['Volumes'] ?? [], fn($v) => max(0, (int)($v['UsageData']['Size'] ?? 0))),
    ];
    @file_put_contents($cache, json_encode($out));
    return $out;
}

// restart counts, exit codes, OOM, health log: not in /containers/json; one bulk
// "docker inspect" of every container (~90 ms for 77 containers), keyed by short id
function cui_dk_states(array $ids): array {
    if (!$ids) return [];
    $args = implode(' ', array_map('escapeshellarg', $ids));
    $json = json_decode((string)shell_exec("docker inspect $args 2>/dev/null"), true);
    $out = [];
    foreach (is_array($json) ? $json : [] as $c) {
        $st = $c['State'] ?? [];
        $h = $st['Health'] ?? null;
        $log = is_array($h['Log'] ?? null) ? $h['Log'] : []; // can be null: end(null) throws
        $last = $log ? end($log) : null;
        $out[substr($c['Id'], 0, 12)] = [
            'restarts'   => (int)($c['RestartCount'] ?? 0),
            'exitCode'   => (int)($st['ExitCode'] ?? 0),
            'oom'        => (bool)($st['OOMKilled'] ?? false),
            'restarting' => (bool)($st['Restarting'] ?? false),
            'error'      => ($st['Error'] ?? '') ?: null,
            'startedAt'  => $st['StartedAt'] ?? null,
            'finishedAt' => $st['FinishedAt'] ?? null,
            'policy'     => $c['HostConfig']['RestartPolicy']['Name'] ?? '',
            'healthStreak' => $h ? (int)($h['FailingStreak'] ?? 0) : null,
            'healthOut'  => $last ? mb_substr(trim((string)($last['Output'] ?? '')), 0, 300) : null,
            'healthExit' => $last ? (int)($last['ExitCode'] ?? 0) : null,
        ];
    }
    return $out;
}

// Where a container comes from (the stack / source icon, and later which tool runs its
// actions): pelican (Wings game servers), komodo (compose files under Komodo periphery's
// stacks folder: Komodo adds no label of its own), compose (Unraid Compose Manager),
// unraid (Unraid template), cli (some other docker compose), docker (plain docker run).
function cui_dk_origin(array $l, ?string $manager, ?string $komodo): string {
    if (($l['Service'] ?? '') === 'Pelican' && ($l['ContainerType'] ?? '') === 'server_process') return 'pelican';
    $files = (string)($l['com.docker.compose.project.config_files'] ?? '');
    if ($komodo && $files !== '' && str_starts_with($files, $komodo)) return 'komodo';
    if ($manager === 'composeman') return 'compose';
    if ($manager === 'dockerman') return 'unraid';
    return $files !== '' ? 'cli' : 'docker';
}

// Komodo periphery's stacks folder: <PERIPHERY_ROOT_DIRECTORY>/stacks/ (default root
// /etc/komodo), read from the periphery container's environment; cached 10 min.
function cui_dk_komodo_stacks(array $engine): ?string {
    $cache = cui_tmp('docker-komodo.json');
    if (is_file($cache) && time() - filemtime($cache) < 600) return json_decode((string)file_get_contents($cache), true)['dir'] ?? null;
    $dir = null;
    foreach ($engine as $c) {
        if (!str_contains((string)($c['Image'] ?? ''), 'komodo-periphery')) continue;
        $root = '/etc/komodo';
        foreach (cui_dk_engine('/containers/' . $c['Id'] . '/json')['Config']['Env'] ?? [] as $e) {
            if (str_starts_with($e, 'PERIPHERY_ROOT_DIRECTORY=')) $root = substr($e, 25);
        }
        $dir = rtrim($root, '/') . '/stacks/';
        break;
    }
    @file_put_contents($cache, json_encode(['dir' => $dir]));
    return $dir;
}

function cui_dk_list(): array {
    // compose labels by short id (12 chars: the id docker stats / dockerload use)
    $labels = [];
    $engine = cui_dk_engine('/containers/json?all=1') ?? [];
    $imageIds = [];
    foreach ($engine as $c) {
        $labels[substr($c['Id'], 0, 12)] = $c['Labels'] ?? [];
        $imageIds[substr($c['Id'], 0, 12)] = (string)($c['ImageID'] ?? '');
    }

    $states = cui_dk_states(array_keys($labels));
    $komodo = cui_dk_komodo_stacks($engine);

    // Unraid's template info (update status "true"/"false"/"undef", template path, shell)
    $info = (new DockerTemplates())->getAllInfo(false, false);

    $out = [];
    $icons = [];
    foreach ((new DockerClient())->getDockerContainers() as $c) {
        $i = $info[$c['Name']] ?? [];
        $id = $c['Id'];
        $l = $labels[$id] ?? [];
        $status = (string)($c['Status'] ?? '');
        $state = $c['Paused'] ? 'paused' : ($c['Running'] ? 'running' : 'stopped');
        [$repo, $tag] = array_pad(explode(':', preg_replace('/@sha256:.*/', '', (string)$c['Image']), 2), 2, 'latest');
        $ports = [];
        foreach ($c['Ports'] ?? [] as $p) {
            if (!empty($p['PublicPort'])) $ports[] = $p['PublicPort'] . ':' . $p['PrivatePort'] . '/' . $p['Type'];
        }
        $out[] = ($states[$id] ?? []) + [
            'id'       => $id,
            'name'     => $c['Name'],
            'image'    => $repo,
            'tag'      => $tag,
            'state'    => $state,
            'status'   => $status,
            'health'   => cui_dk_health($status),
            'icon'     => cui_dk_icon_for((string)($c['Icon'] ?? ''), $c['Name'], $repo, $l, $icons),
            'iconNote' => cui_dk_icon_note($c['Name']),
            'url'      => preg_match('~^https?://~i', (string)($c['Url'] ?? '')) ? $c['Url'] : null, // no javascript: or other schemes
            'manager'  => $c['Manager'] ?? null,
            'project'  => $l['com.docker.compose.project'] ?? null,
            'service'  => $l['com.docker.compose.service'] ?? null,
            'compose'  => $l['com.docker.compose.project.config_files'] ?? null,
            'networks' => array_values(array_filter(array_map('strval', array_keys($c['Networks'] ?? [])))),
            'ips'      => array_filter(array_map(fn($n) => $n['IPAddress'] ?? '', $c['Networks'] ?? [])),
            'ports'    => $ports,
            'digest'   => str_contains((string)$c['Image'], '@sha256:'),
            'version'  => cui_dk_version($l) ?? (($imageIds[$id] ?? '') ? cui_dk_env_version($imageIds[$id], $repo) : null),
            // Pelican (Wings) game servers: named by UUID, no compose project
            'pelican'  => ($l['Service'] ?? '') === 'Pelican' && ($l['ContainerType'] ?? '') === 'server_process',
            'origin'   => cui_dk_origin($l, $c['Manager'] ?? null, $komodo),
            'update'   => isset($i['updated']) && $i['updated'] !== 'undef' ? (string)$i['updated'] : null,
            'template' => $i['template'] ?: null,
            'shell'    => $i['shell'] ?: null,
            'hidden'   => cui_dk_hidden($l),
        ];
    }
    cui_dk_icon_map($icons);
    return ['host' => cui_dk_host(), 'containers' => $out, 'komodo' => cui_dk_komodo(),
            'compose' => cui_dk_compose_projects(), 'pelican' => cui_dk_pelican()];
}

// ---- network detail (one container, polled every 2 s while its row is expanded) --------

// the compose file's per-network settings for a service (mac_address / ipv4_address):
// Docker does not record whether a MAC was configured or generated. Cached 5 min per project.
function cui_dk_compose_networks(array $labels): ?array {
    $files = $labels['com.docker.compose.project.config_files'] ?? '';
    $service = $labels['com.docker.compose.service'] ?? '';
    $project = $labels['com.docker.compose.project'] ?? '';
    if (!$files || !$service || !$project) return null;
    // labels can come from an image: run `docker compose config` (as root) only on real
    // compose files (existing .yml / .yaml) and an existing project folder
    $list = array_map('trim', explode(',', $files));
    foreach ($list as $f) if (!preg_match('~^/.+\.ya?ml$~i', $f) || !is_file($f)) return null;
    $wd = (string)($labels['com.docker.compose.project.working_dir'] ?? '');
    if ($wd !== '' && !is_dir($wd)) return null;
    $cache = cui_tmp('compose-' . $project . '.json');
    if (is_file($cache) && time() - filemtime($cache) < 300) {
        $cfg = json_decode((string)@file_get_contents($cache), true);
    } else {
        $cmd = 'docker compose';
        if ($wd !== '') $cmd .= ' --project-directory ' . escapeshellarg($wd);
        foreach ($list as $f) $cmd .= ' -f ' . escapeshellarg($f);
        if ($env = $labels['com.docker.compose.project.environment_file'] ?? '') {
            foreach (explode(',', $env) as $e) if (is_file(trim($e))) $cmd .= ' --env-file ' . escapeshellarg(trim($e));
        }
        $cmd .= ' -p ' . escapeshellarg($project) . ' config --format json 2>/dev/null';
        $full = json_decode((string)shell_exec($cmd), true);
        $cfg = null;
        if (is_array($full)) {
            // keep only what is read below: the full output holds every environment value
            $cfg = ['services' => [], 'networks' => []];
            foreach ($full['services'] ?? [] as $sk => $sv) $cfg['services'][$sk] = ['networks' => $sv['networks'] ?? null];
            foreach ($full['networks'] ?? [] as $nk => $nv) $cfg['networks'][$nk] = ['name' => is_array($nv) ? ($nv['name'] ?? $nk) : $nk];
            @file_put_contents($cache, json_encode($cfg));
        }
    }
    $nets = $cfg['services'][$service]['networks'] ?? null;
    if (!is_array($nets)) return null;
    // compose network keys are project-local names; map to the docker network name
    $out = [];
    foreach ($nets as $key => $opts) {
        $name = $cfg['networks'][$key]['name'] ?? $key;
        $out[$name] = is_array($opts) ? $opts : [];
    }
    return $out;
}

// interfaces in the container's network namespace: MAC + byte counters (4 ms)
function cui_dk_ifaces(int $pid): array {
    if ($pid <= 0) return [];
    $json = json_decode((string)shell_exec('nsenter -t ' . $pid . ' -n ip -j -s link 2>/dev/null'), true);
    $out = [];
    foreach (is_array($json) ? $json : [] as $i) {
        if (($i['link_type'] ?? '') !== 'ether') continue;
        $out[strtolower($i['address'] ?? '')] = [
            'iface' => $i['ifname'] ?? '',
            'rx'    => (int)($i['stats64']['rx']['bytes'] ?? 0),
            'tx'    => (int)($i['stats64']['tx']['bytes'] ?? 0),
        ];
    }
    return $out;
}

// one container's network traffic for the Overview's Network card (polled every 2 s while
// it is open): bytes received / sent on every interface of its network namespace except
// loopback, read from /proc/<pid>/net/dev (a file read, no command started). Host-network
// containers share the server's interfaces: no counters of their own.
function cui_dk_netio(string $id): ?array {
    if (!preg_match('/^[0-9a-f]{12,64}$/', $id)) return null;
    $c = cui_dk_engine('/containers/' . $id . '/json');
    if (!$c) return null;
    $mode = (string)($c['HostConfig']['NetworkMode'] ?? '');
    $pid = (int)($c['State']['Pid'] ?? 0);
    if ($mode === 'host' || $pid <= 0) return ['mode' => $mode, 'none' => true, 'ts' => microtime(true)];
    $rx = $tx = 0;
    foreach (@file("/proc/$pid/net/dev", FILE_IGNORE_NEW_LINES) ?: [] as $line) {
        if (!preg_match('/^\s*([^:\s]+):\s*(\d+)(?:\s+\d+){7}\s+(\d+)/', $line, $m) || $m[1] === 'lo') continue;
        $rx += (int)$m[2];
        $tx += (int)$m[3];
    }
    return ['mode' => $mode, 'rx' => $rx, 'tx' => $tx, 'ts' => microtime(true)];
}

function cui_dk_net(string $id): ?array {
    if (!preg_match('/^[0-9a-f]{12,64}$/', $id)) return null;
    $c = cui_dk_engine('/containers/' . $id . '/json');
    if (!$c) return null;
    $mode = $c['HostConfig']['NetworkMode'] ?? '';
    $pid = (int)($c['State']['Pid'] ?? 0);
    $labels = $c['Config']['Labels'] ?? [];
    $compose = cui_dk_compose_networks($labels);
    $ifaces = $mode === 'host' ? [] : cui_dk_ifaces($pid);

    // network definitions (driver, subnet, gateway, parent) by id
    $defs = [];
    foreach (cui_dk_engine('/networks') ?? [] as $n) $defs[$n['Id']] = $n;

    $nets = [];
    foreach ($c['NetworkSettings']['Networks'] ?? [] as $name => $e) {
        $d = $defs[$e['NetworkID'] ?? ''] ?? [];
        $ipam = $d['IPAM']['Config'][0] ?? [];
        $cfg = $compose[$name] ?? null;
        $mac = strtolower((string)($e['MacAddress'] ?? ''));
        $io = $ifaces[$mac] ?? null;
        $nets[] = [
            'name'     => $name,
            'driver'   => $d['Driver'] ?? ($name === 'host' ? 'host' : ''),
            'parent'   => $d['Options']['parent'] ?? null,
            'subnet'   => $ipam['Subnet'] ?? null,
            'range'    => $ipam['IPRange'] ?? null,
            'gateway'  => ($e['Gateway'] ?? '') ?: ($ipam['Gateway'] ?? null),
            'ip'       => $e['IPAddress'] ?? '',
            'prefix'   => $e['IPPrefixLen'] ?? null,
            'ipStatic' => !empty($e['IPAMConfig']['IPv4Address']),
            'ipv6'     => ($e['GlobalIPv6Address'] ?? '') ?: null,
            'mac'      => $mac ?: null,
            // true / false from the compose file; null when there is no compose config
            'macFixed' => $cfg === null ? null : !empty($cfg['mac_address']),
            'aliases'  => array_values(array_unique(array_merge($e['Aliases'] ?? [], $e['DNSNames'] ?? []))),
            'iface'    => $io['iface'] ?? null,
            'rx'       => $io['rx'] ?? null,
            'tx'       => $io['tx'] ?? null,
        ];
    }

    $ports = [];
    foreach ($c['NetworkSettings']['Ports'] ?? [] as $spec => $binds) {
        [$port, $proto] = array_pad(explode('/', $spec), 2, 'tcp');
        if (!$binds) {
            $ports[] = ['port' => (int)$port, 'proto' => $proto, 'host' => null, 'hostIp' => null];
            continue;
        }
        foreach ($binds as $b) {
            if (($b['HostIp'] ?? '') === '::') continue; // IPv6 twin of 0.0.0.0
            $ports[] = ['port' => (int)$port, 'proto' => $proto, 'host' => (int)$b['HostPort'], 'hostIp' => $b['HostIp'] ?: '0.0.0.0'];
        }
    }

    return [
        'id'      => $id,
        'mode'    => $mode,
        'running' => (bool)($c['State']['Running'] ?? false),
        'compose' => $compose !== null,
        'networks' => $nets,
        'ports'   => $ports,
        'ts'      => microtime(true),
    ];
}

// ---- detail tabs: volumes / environment / labels, and logs -------------------------------

// environment variable names whose values never leave the server (environment only:
// labels, command, entrypoint and the Komodo compose file are sent as they are)
const CUI_DK_SECRET = '/pass|secret|token|key|pwd|auth|credential|private|cookie|session|salt|dsn|database_url|_url$/i';

function cui_dk_info(string $id): ?array {
    if (!preg_match('/^[0-9a-f]{12,64}$/', $id)) return null;
    $c = cui_dk_engine('/containers/' . $id . '/json');
    if (!$c) return null;
    $mounts = [];
    foreach ($c['Mounts'] ?? [] as $m) {
        $mounts[] = [
            'type'   => $m['Type'] ?? '',
            'source' => ($m['Type'] ?? '') === 'volume' ? ($m['Name'] ?? '') : ($m['Source'] ?? ''),
            'host'   => $m['Source'] ?? '',
            'target' => $m['Destination'] ?? '',
            'rw'     => (bool)($m['RW'] ?? true),
            'mode'   => $m['Mode'] ?? '',
        ];
    }
    usort($mounts, fn($a, $b) => strcmp($a['target'], $b['target']));
    $env = [];
    foreach ($c['Config']['Env'] ?? [] as $kv) {
        [$k, $v] = array_pad(explode('=', $kv, 2), 2, '');
        $secret = preg_match(CUI_DK_SECRET, $k) === 1;
        // URLs with credentials (scheme://user:pass@host) are masked too
        if (!$secret && preg_match('~://[^/\s:@]+:[^/\s@]+@~', $v)) $secret = true;
        $env[] = ['key' => $k, 'value' => $secret ? null : $v, 'masked' => $secret];
    }
    usort($env, fn($a, $b) => strcmp($a['key'], $b['key']));
    $labels = $c['Config']['Labels'] ?? [];
    ksort($labels);
    return [
        'id'      => $id,
        'mounts'  => $mounts,
        'env'     => $env,
        'labels'  => $labels,
        'image'   => $c['Config']['Image'] ?? '',
        'cmd'     => implode(' ', (array)($c['Config']['Cmd'] ?? [])),
        'entry'   => implode(' ', (array)($c['Config']['Entrypoint'] ?? [])),
        'created' => $c['Created'] ?? null,
    ];
}

// logs: last $tail lines, or the lines after $since (unix seconds, for live follow).
// Non-TTY containers use Docker's multiplexed stream (8-byte header per frame).
function cui_dk_logs(string $id, int $tail, float $since): ?array {
    if (!preg_match('/^[0-9a-f]{12,64}$/', $id)) return null;
    $q = 'stdout=1&stderr=1&timestamps=1' . ($since > 0 ? '&since=' . sprintf('%.6f', $since) : '&tail=' . max(1, min(2000, $tail)));
    $ch = curl_init('http://localhost/containers/' . $id . '/logs?' . $q);
    curl_setopt_array($ch, [
        CURLOPT_UNIX_SOCKET_PATH => CUI_DK_SOCKET,
        CURLOPT_RETURNTRANSFER   => true,
        CURLOPT_TIMEOUT          => 5,
    ]);
    $raw = curl_exec($ch);
    $code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    if ($raw === false || $code !== 200) return null;
    $lines = [];
    $len = strlen($raw);
    $mux = $len >= 8 && in_array(ord($raw[0]), [0, 1, 2], true) && substr($raw, 1, 3) === "\0\0\0";
    $push = function (string $chunk, string $stream) use (&$lines) {
        foreach (preg_split('/\r?\n/', rtrim($chunk, "\n")) as $l) {
            if ($l === '') continue;
            [$ts, $msg] = array_pad(explode(' ', $l, 2), 2, '');
            $lines[] = ['ts' => $ts, 'stream' => $stream, 'text' => mb_substr($msg, 0, 4000)];
        }
    };
    if ($mux) {
        $pos = 0;
        while ($pos + 8 <= $len) {
            $stream = ord($raw[$pos]) === 2 ? 'err' : 'out';
            $size = unpack('N', substr($raw, $pos + 4, 4))[1];
            $push(substr($raw, $pos + 8, $size), $stream);
            $pos += 8 + $size;
        }
    } else {
        $push($raw, 'out');
    }
    // drop lines at or before $since (docker's since is inclusive to the second)
    if ($since > 0) $lines = array_values(array_filter($lines, fn($l) => strtotime(substr($l['ts'], 0, 19) . 'Z') + (float)('0.' . (explode('.', rtrim($l['ts'], 'Z'))[1] ?? '0')) > $since));
    return ['lines' => array_slice($lines, -2000)];
}

// ---- Komodo (optional: only with an API key in the settings) ---------------------------
// Per stack, keyed by compose project name: id, state, auto update / poll, and per
// service whether Komodo sees a newer image. Only these fields reach the browser (the
// full stack config holds compose files and environment: never sent). Cached 60 s.
const CUI_DK_KOMODO_CACHE = CUI_TMP . '/komodo-stacks.json'; // inside cui_tmp(): checked first in cui_dk_komodo()

function cui_dk_komodo(bool $fresh = false): ?array {
    if (!cui_komodo_set()) return null;
    cui_tmp(); // creates / checks the private folder before CUI_DK_KOMODO_CACHE is used
    if (!$fresh && is_file(CUI_DK_KOMODO_CACHE) && time() - filemtime(CUI_DK_KOMODO_CACHE) < 60) {
        return json_decode((string)file_get_contents(CUI_DK_KOMODO_CACHE), true);
    }
    [$st, $list] = cui_komodo_call('read', 'ListStacks');
    if ($st !== 200 || !is_array($list)) return ['error' => $list['error'] ?? "HTTP $st", 'stacks' => []];
    $cfg = [];
    [$st2, $full] = cui_komodo_call('read', 'ListFullStacks');
    foreach ($st2 === 200 && is_array($full) ? $full : [] as $f) {
        $id = $f['_id']['$oid'] ?? $f['_id'] ?? '';
        $c = $f['config'] ?? [];
        $cfg[$id] = ['project' => $c['project_name'] ?? '', 'auto' => !empty($c['auto_update']), 'poll' => !empty($c['poll_for_updates'])];
    }
    $stacks = [];
    foreach ($list as $k) {
        $id = (string)($k['id'] ?? '');
        $info = $k['info'] ?? [];
        $services = [];
        foreach ($info['services'] ?? [] as $sv) {
            $services[$sv['service']] = ['update' => !empty($sv['update_available'])];
        }
        $project = ($cfg[$id]['project'] ?? '') ?: (string)$k['name'];
        $stacks[$project] = [
            'id' => $id, 'name' => (string)$k['name'], 'state' => $info['state'] ?? '',
            'server' => $info['server_name'] ?? '',
            'auto' => $cfg[$id]['auto'] ?? false, 'poll' => $cfg[$id]['poll'] ?? false,
            'services' => $services,
        ];
    }
    $out = ['web' => cui_komodo_web(), 'stacks' => $stacks];
    @file_put_contents(CUI_DK_KOMODO_CACHE, json_encode($out, JSON_UNESCAPED_SLASHES));
    return $out;
}

// Stack actions through Komodo (it owns these stacks: its history and files stay right).
// $services empty = the whole stack. Returns the Komodo update id to follow, or an error.
const CUI_DK_KOMODO_OPS = ['deploy' => 'DeployStack', 'pull' => 'PullStack', 'restart' => 'RestartStack',
                           'stop' => 'StopStack', 'start' => 'StartStack'];

// Komodo writes some messages as HTML (<span style="color: ...">ERROR</span>): plain text,
// whitespace collapsed, for our dialogs (which show text, never HTML).
function cui_dk_plain(string $s): string {
    $s = html_entity_decode(strip_tags($s), ENT_QUOTES | ENT_HTML5, 'UTF-8');
    return trim(preg_replace('/[ \t]+/', ' ', preg_replace('/\n{3,}/', "\n\n", $s)));
}

function cui_dk_komodo_exec(string $op, string $project, array $services): array {
    $type = CUI_DK_KOMODO_OPS[$op] ?? null;
    if (!$type) return ['error' => 'unknown action'];
    $k = cui_dk_komodo()['stacks'][$project] ?? null;
    if (!$k) return ['error' => 'not a Komodo stack'];
    $services = array_values(array_filter(array_map('strval', $services), fn($s) => isset($k['services'][$s])));
    $params = ['stack' => $k['id']];
    if ($services) $params['services'] = $services;
    [$st, $b] = cui_komodo_call('execute', $type, $params, 15);
    if ($st !== 200) return ['error' => cui_dk_plain((string)($b['error'] ?? "HTTP $st")), 'status' => $st];
    @unlink(CUI_DK_KOMODO_CACHE);
    return ['update' => $b['_id']['$oid'] ?? $b['_id'] ?? null, 'status' => $b['status'] ?? null];
}

// Progress of one Komodo action: status (Queued / InProgress / Complete), success, and
// the first failing stage's message.
function cui_dk_komodo_update(string $id): array {
    if (!preg_match('/^[a-f0-9]{24}$/', $id)) return ['error' => 'bad id'];
    [$st, $b] = cui_komodo_call('read', 'GetUpdate', ['id' => $id]);
    if ($st !== 200) return ['error' => cui_dk_plain((string)($b['error'] ?? "HTTP $st"))];
    $err = null;
    foreach ($b['logs'] ?? [] as $log) {
        if (empty($log['success'])) {
            $msg = cui_dk_plain((string)($log['stderr'] ?? '')) ?: cui_dk_plain((string)($log['stdout'] ?? ''));
            $err = trim(($log['stage'] ?? '') . ': ' . mb_substr($msg, -600));
            break;
        }
    }
    if (($b['status'] ?? '') === 'Complete') @unlink(CUI_DK_KOMODO_CACHE);
    return ['status' => $b['status'] ?? '', 'success' => !empty($b['success']), 'error' => $err];
}

// ---- Compose Manager / Pelican --------------------------------------------------------
// Compose Manager stacks: compose project name -> its project folder (what the plugin's
// own ComposeUp(path) / ComposeDown(path) ... functions take). The folder name is the
// display name; project_name (when present) is what docker compose uses.
function cui_dk_compose_projects(): array {
    $out = [];
    foreach (glob('/boot/config/plugins/compose.manager/projects/*', GLOB_ONLYDIR) ?: [] as $dir) {
        $name = trim((string)@file_get_contents("$dir/project_name"));
        if ($name === '') $name = strtolower(preg_replace('/[^A-Za-z0-9_-]/', '', basename($dir)));
        $out[$name] = $dir;
    }
    return $out;
}

// Web UI of the container whose image contains $needle, from its Traefik Host() rule
// (https://host); null when there is none. Cached 10 min per image.
function cui_dk_traefik_web(string $needle): ?string {
    $cache = cui_tmp('web-' . md5($needle));
    if (is_file($cache) && time() - filemtime($cache) < 600) return trim((string)file_get_contents($cache)) ?: null;
    $web = '';
    foreach (cui_dk_engine('/containers/json') ?? [] as $c) {
        if (!str_contains((string)($c['Image'] ?? ''), $needle)) continue;
        foreach ($c['Labels'] ?? [] as $k => $v) {
            if (preg_match('/^traefik\.http\.routers\.[^.]+\.rule$/', $k) && preg_match('/Host\(`([A-Za-z0-9.-]+)`\)/', (string)$v, $m)) {
                $web = 'https://' . $m[1];
                break 2;
            }
        }
    }
    @file_put_contents($cache, $web);
    return $web ?: null;
}

// ---- compose / .env editor -------------------------------------------------------------
// Komodo stacks: the compose file and environment live in Komodo (UI-defined stacks), so
// they are read and saved through its API (a file on disk is rewritten at the next
// deploy). Compose Manager stacks: the files on disk (compose file in the project's
// folder, override file, env file), a backup kept before each save, the compose file
// checked with `docker compose config` first. The env file comes masked (secret-looking
// values) unless the editor asks to reveal it; a masked text is never saved.
const CUI_DK_MASK = '••••••••';

function cui_dk_env_mask(string $env): string {
    return preg_replace_callback('/^(\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*)(.+)$/m',
        fn($m) => preg_match(CUI_DK_SECRET, $m[2]) ? $m[1] . CUI_DK_MASK : $m[0], $env);
}

function cui_dk_komodo_full(string $project): ?array {
    [$st, $full] = cui_komodo_call('read', 'ListFullStacks');
    foreach ($st === 200 && is_array($full) ? $full : [] as $f) {
        $p = ($f['config']['project_name'] ?? '') ?: ($f['name'] ?? '');
        if ($p === $project) return $f;
    }
    return null;
}

// Compose Manager project: [compose file, override file, env file] paths (may not exist)
function cui_dk_cm_paths(string $project): ?array {
    $dir = cui_dk_compose_projects()[$project] ?? null;
    if (!$dir) return null;
    $base = trim((string)@file_get_contents("$dir/indirect")) ?: $dir;
    $compose = "$base/docker-compose.yml";
    foreach (['compose.yaml', 'compose.yml', 'docker-compose.yaml', 'docker-compose.yml'] as $n) {
        if (is_file("$base/$n")) { $compose = "$base/$n"; break; }
    }
    $env = trim((string)@file_get_contents("$dir/envpath")) ?: "$base/.env";
    return ['compose' => $compose, 'override' => "$dir/docker-compose.override.yml", 'env' => $env, 'dir' => $dir];
}

function cui_dk_compose_get(string $project, bool $reveal): ?array {
    $origin = null;
    if ($k = (cui_dk_komodo()['stacks'][$project] ?? null)) {
        $f = cui_dk_komodo_full($project);
        if (!$f) return null;
        $env = (string)($f['config']['environment'] ?? '');
        return ['source' => 'komodo', 'project' => $project, 'files' => [
            ['key' => 'compose', 'label' => 'compose.yaml', 'content' => (string)($f['config']['file_contents'] ?? '')],
            ['key' => 'env', 'label' => '.env', 'content' => $reveal ? $env : cui_dk_env_mask($env), 'masked' => !$reveal && cui_dk_env_mask($env) !== $env],
        ]];
    }
    $p = cui_dk_cm_paths($project);
    if (!$p) return null;
    $files = [['key' => 'compose', 'label' => basename($p['compose']), 'content' => (string)@file_get_contents($p['compose'])]];
    if (is_file($p['override'])) $files[] = ['key' => 'override', 'label' => 'override', 'content' => (string)file_get_contents($p['override'])];
    $env = (string)@file_get_contents($p['env']);
    $files[] = ['key' => 'env', 'label' => '.env', 'content' => $reveal ? $env : cui_dk_env_mask($env), 'masked' => !$reveal && cui_dk_env_mask($env) !== $env];
    return ['source' => 'compose', 'project' => $project, 'path' => $p['dir'], 'files' => $files];
}

function cui_dk_compose_save(string $project, string $key, string $content): array {
    if (str_contains($content, CUI_DK_MASK)) return ['error' => 'The text still holds hidden values: reveal the file before editing it.'];
    $content = str_replace("\r\n", "\n", $content);
    if ($k = (cui_dk_komodo()['stacks'][$project] ?? null)) {
        $field = ['compose' => 'file_contents', 'env' => 'environment'][$key] ?? null;
        if (!$field) return ['error' => 'unknown file'];
        if ($key === 'compose') {
            // same check as on disk, in a scratch folder with the stack's environment as
            // .env; only YAML / compose syntax errors block (files the stack mounts or
            // builds from are not there)
            $tmp = cui_tmp('check-' . bin2hex(random_bytes(8)));
            @mkdir($tmp, 0700);
            file_put_contents("$tmp/compose.yaml", $content);
            $f = cui_dk_komodo_full($project);
            file_put_contents("$tmp/.env", (string)($f['config']['environment'] ?? ''));
            exec('cd ' . escapeshellarg($tmp) . ' && docker compose -f compose.yaml config -q --no-interpolate 2>&1', $out, $rc);
            @unlink("$tmp/compose.yaml");
            @unlink("$tmp/.env");
            @rmdir($tmp);
            $msg = trim(implode("\n", array_slice($out, 0, 8)));
            if ($rc !== 0 && preg_match('/yaml|mapping|additional propert|must be a|invalid|is not allowed|unexpected/i', $msg)
                && !preg_match('/no such file|not found|env file/i', $msg)) {
                return ['error' => str_replace("$tmp/", '', $msg)];
            }
        }
        [$st, $b] = cui_komodo_call('write', 'UpdateStack', ['id' => $k['id'], 'config' => [$field => $content]], 15);
        return $st === 200 ? ['ok' => true] : ['error' => $b['error'] ?? "HTTP $st"];
    }
    $p = cui_dk_cm_paths($project);
    if (!$p || !in_array($key, ['compose', 'override', 'env'], true)) return ['error' => 'unknown file']; // never 'dir'
    $file = $p[$key];
    if ($key !== 'env') {
        // check the compose file as docker compose would read it (a copy next to it, so
        // relative paths resolve the same)
        $tmp = dirname($file) . '/.custom-ui-check-' . getmypid() . '.yml';
        file_put_contents($tmp, $content);
        $args = $key === 'override' ? '-f ' . escapeshellarg($p['compose']) . ' -f ' . escapeshellarg($tmp) : '-f ' . escapeshellarg($tmp);
        if ($key === 'compose' && is_file($p['override'])) $args .= ' -f ' . escapeshellarg($p['override']);
        if (is_file($p['env'])) $args .= ' --env-file ' . escapeshellarg($p['env']);
        exec("docker compose $args config -q 2>&1", $out, $rc);
        @unlink($tmp);
        if ($rc !== 0) return ['error' => trim(str_replace($tmp, basename($file), implode("\n", array_slice($out, 0, 8))))];
    }
    if (is_file($file)) @copy($file, "$file.bak-custom-ui");
    if (@file_put_contents($file, $content) === false) return ['error' => 'could not write ' . $file];
    return ['ok' => true];
}

// ---- disk I/O (one container, polled while its Overview is open) -----------------------
// cgroup v2 io.stat: cumulative bytes / operations per block device. Devices that feed
// another one (a disk under device-mapper / md) are skipped, or the same I/O counts twice.
function cui_dk_io(string $id): ?array {
    if (!preg_match('/^[0-9a-f]{12,64}$/', $id)) return null;
    $full = glob("/sys/fs/cgroup/docker/$id*", GLOB_ONLYDIR)[0] ?? null;
    if (!$full || !is_readable("$full/io.stat")) return ['rbytes' => 0, 'wbytes' => 0, 'rios' => 0, 'wios' => 0, 'ts' => microtime(true), 'none' => true];
    $sum = ['rbytes' => 0, 'wbytes' => 0, 'rios' => 0, 'wios' => 0];
    foreach (file("$full/io.stat", FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) ?: [] as $line) {
        $parts = preg_split('/\s+/', trim($line));
        $dev = array_shift($parts);
        $holders = glob("/sys/dev/block/$dev/holders/*") ?: [];
        if ($holders) continue;
        foreach ($parts as $kv) {
            [$k, $v] = array_pad(explode('=', $kv, 2), 2, 0);
            if (isset($sum[$k])) $sum[$k] += (int)$v;
        }
    }
    return $sum + ['ts' => microtime(true)];
}

// every running container's cumulative disk read / write in one pass (the table's Disk
// Read / Disk Write meters, polled while the Containers tab is on screen): short id ->
// [read bytes, written bytes]. Same counting as cui_dk_io (top-level devices only).
function cui_dk_io_all(): array {
    $out = [];
    $holders = [];
    foreach (glob('/sys/fs/cgroup/docker/*/io.stat') ?: [] as $f) {
        $id = basename(dirname($f));
        if (!preg_match('/^[0-9a-f]{64}$/', $id)) continue;
        $r = $w = 0;
        foreach (file($f, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) ?: [] as $line) {
            if (!preg_match('/^(\d+:\d+)\s.*?\brbytes=(\d+)\s+wbytes=(\d+)/', $line, $m)) continue;
            $holders[$m[1]] ??= (bool)glob("/sys/dev/block/{$m[1]}/holders/*");
            if ($holders[$m[1]]) continue;
            $r += (int)$m[2];
            $w += (int)$m[3];
        }
        $out[substr($id, 0, 12)] = [$r, $w];
    }
    return ['ts' => microtime(true), 'io' => $out];
}

// official images (postgres, redis, mongo, nginx ...) have no version label but an
// <APP>_VERSION variable: read once per image (engine image inspect), cached by image id
function cui_dk_env_version(string $imageId, string $repo): ?string {
    static $cache = null;
    $file = cui_tmp('image-versions.json');
    $cache ??= json_decode((string)@file_get_contents($file), true) ?: [];
    if (array_key_exists($imageId, $cache)) return $cache[$imageId];
    $name = strtolower(basename($repo)); // "docker.io/library/postgres" -> "postgres"
    $found = null;
    foreach (cui_dk_engine('/images/' . rawurlencode($imageId) . '/json')['Config']['Env'] ?? [] as $e) {
        if (!preg_match('/^([A-Z0-9]+)_VERSION=(\S+)$/', $e, $m)) continue;
        $app = strtolower($m[1]);
        if (str_contains($name, $app) || ($app === 'pg' && str_contains($name, 'postgres'))) {
            $found = $m[2];
            break;
        }
    }
    $cache[$imageId] = $found;
    if (count($cache) > 300) $cache = array_slice($cache, -200, null, true);
    @file_put_contents($file, json_encode($cache));
    return $found;
}

// the version the image says it is (OCI / label-schema / linuxserver labels). Skipped:
// values that are only a tag name (latest, main) and an Ubuntu release (24.04) inherited
// from a base image that set it.
function cui_dk_version(array $l): ?string {
    foreach (['org.opencontainers.image.version', 'org.label-schema.version', 'build_version', 'version'] as $k) {
        $v = trim((string)($l[$k] ?? ''));
        if ($k === 'build_version' && preg_match('/version:-\s*(\S+)/', $v, $m)) $v = $m[1];
        if ($v === '' || !preg_match('/\d/', $v) || strlen($v) > 60) continue;
        $ubuntuLeak = preg_match('/^\d{2}\.(04|10)$/', $v)
            && (in_array('ubuntu', [$l['org.opencontainers.image.ref.name'] ?? '', strtolower($l['org.opencontainers.image.title'] ?? '')], true)
                || empty($l['org.opencontainers.image.title']));
        if ($ubuntuLeak) continue;
        return $v;
    }
    return null;
}

// ---- networks page ---------------------------------------------------------------------
// Traffic of every network (Networks tab In / Out meters and graphs, polled every 3 s):
// bridge networks add up their containers' ports on the host bridge (host side of each veth:
// tx = into the container = In, rx = sent by it = Out), so traffic between two containers
// of an internal network counts too; macvlan / ipvlan networks use their parent interface
// (the VLAN: the whole VLAN's traffic through the server). Short id -> [in bytes, out bytes].
function cui_nw_io_all(): array {
    $stat = fn(string $if, string $k) => (int)@file_get_contents("/sys/class/net/$if/statistics/$k");
    $out = [];
    foreach (cui_dk_engine('/networks') ?? [] as $n) {
        $id = substr((string)$n['Id'], 0, 12);
        $drv = $n['Driver'] ?? '';
        if ($drv === 'bridge') {
            $br = $n['Options']['com.docker.network.bridge.name'] ?? ('br-' . $id);
            if (!is_dir("/sys/class/net/$br")) continue;
            $in = $o = 0;
            foreach (glob("/sys/class/net/$br/brif/*") ?: [] as $port) {
                $p = basename($port);
                $in += $stat($p, 'tx_bytes');
                $o += $stat($p, 'rx_bytes');
            }
            $out[$id] = [$in, $o];
        } elseif (in_array($drv, ['macvlan', 'ipvlan'], true) && ($parent = $n['Options']['parent'] ?? '') && preg_match('/^[\w.@-]+$/', $parent) && is_dir("/sys/class/net/$parent")) {
            $out[$id] = [$stat($parent, 'rx_bytes'), $stat($parent, 'tx_bytes')];
        }
    }
    return ['ts' => microtime(true), 'io' => $out];
}

// Every network with its containers (running ones from the network itself: IP, MAC;
// stopped ones from their own settings), the stack that owns it (compose label), and
// whether it may be deleted here: never the built-in ones, the ones attached to the host
// (macvlan / ipvlan: Unraid's custom networks), a stack's own network (Compose Down
// removes it) or one any container still uses.
// Label custom-ui.hide=true (also yes / 1 / on), or one of the extra rules in Settings >
// Custom UI > Docker (cui_hide_rules): the Containers and Networks views leave the container
// out until "Show Hidden" is on. A display choice, not access control.
function cui_dk_hidden(array $labels): bool {
    $truthy = fn($v) => in_array(strtolower(trim((string)$v)), ['true', 'yes', '1', 'on'], true);
    if ($truthy($labels['custom-ui.hide'] ?? '')) return true;
    foreach (cui_hide_rules() as [$key, $value]) {
        if (!array_key_exists($key, $labels)) continue;
        if ($value === null ? $truthy($labels[$key]) : (string)$labels[$key] === $value) return true;
    }
    return false;
}

const CUI_NW_BUILTIN = ['bridge', 'host', 'none'];

function cui_nw_list(): array {
    $cts = cui_dk_engine('/containers/json?all=1') ?? [];
    $byNet = [];
    foreach ($cts as $c) {
        $name = ltrim((string)($c['Names'][0] ?? ''), '/');
        foreach ($c['NetworkSettings']['Networks'] ?? [] as $net => $n) {
            $byNet[$net][substr($c['Id'], 0, 12)] = [
                'id' => substr($c['Id'], 0, 12), 'name' => $name, 'state' => $c['State'] ?? '',
                'ip' => ($n['IPAddress'] ?? '') ?: null, 'prefix' => $n['IPPrefixLen'] ?? null,
                'mac' => ($n['MacAddress'] ?? '') ?: null, 'aliases' => array_values(array_filter((array)($n['Aliases'] ?? []))),
                'project' => $c['Labels']['com.docker.compose.project'] ?? null,
                'hidden' => cui_dk_hidden($c['Labels'] ?? []),
            ];
        }
    }
    $custom = preg_split('/\s+/', trim((string)(parse_ini_file('/boot/config/docker.cfg')['DOCKER_CUSTOM_NETWORKS'] ?? '')));
    $out = [];
    foreach (cui_dk_engine('/networks') ?? [] as $n) {
        $name = (string)$n['Name'];
        $ipam = $n['IPAM']['Config'][0] ?? [];
        $v6 = array_values(array_filter($n['IPAM']['Config'] ?? [], fn($x) => str_contains((string)($x['Subnet'] ?? ''), ':')));
        $labels = $n['Labels'] ?? [];
        $project = $labels['com.docker.compose.project'] ?? null;
        $members = array_values($byNet[$name] ?? []);
        $users = array_values(array_unique(array_filter(array_map(fn($m) => $m['project'] ?? $m['name'], $members))));
        sort($users);
        $protect = null;
        if (in_array($name, CUI_NW_BUILTIN, true)) $protect = 'Built into Docker';
        elseif (in_array($n['Driver'], ['macvlan', 'ipvlan'], true) || in_array($name, $custom, true)) $protect = 'Attached to the host (set in Unraid\'s Docker settings)';
        elseif ($project) $protect = "Belongs to the $project stack (Compose Down removes it)";
        elseif ($members) $protect = 'Still used by ' . count($members) . ' container(s)';
        $out[] = [
            'id' => substr($n['Id'], 0, 12), 'name' => $name, 'driver' => $n['Driver'], 'scope' => $n['Scope'] ?? '',
            'internal' => !empty($n['Internal']), 'attachable' => !empty($n['Attachable']), 'ipv6' => !empty($n['EnableIPv6']),
            'subnet' => $ipam['Subnet'] ?? null, 'gateway' => $ipam['Gateway'] ?? null, 'range' => $ipam['IPRange'] ?? null,
            'subnet6' => $v6[0]['Subnet'] ?? null,
            'parent' => $n['Options']['parent'] ?? null, 'created' => $n['Created'] ?? null,
            'project' => $project, 'external' => !$project && !in_array($name, CUI_NW_BUILTIN, true),
            'containers' => $members, 'users' => $users, 'protect' => $protect,
            'kind' => in_array($name, CUI_NW_BUILTIN, true) ? 'builtin' : (in_array($n['Driver'], ['macvlan', 'ipvlan'], true) ? 'host' : ($project ? 'stack' : 'shared')),
        ];
    }
    usort($out, fn($a, $b) => strnatcasecmp($a['name'], $b['name']));
    return ['networks' => $out, 'interfaces' => cui_nw_interfaces()];
}

// host interfaces a macvlan / ipvlan network can sit on (create form)
function cui_nw_interfaces(): array {
    $out = [];
    foreach (glob('/sys/class/net/*') ?: [] as $p) {
        $n = basename($p);
        if (preg_match('/^(lo|veth|docker|vnet|virbr|shim|tun|wg|vhost)/', $n)) continue;
        $out[] = $n;
    }
    sort($out, SORT_NATURAL);
    return $out;
}

function cui_nw_post(string $path, array $body): array {
    $ch = curl_init("http://localhost$path");
    curl_setopt_array($ch, [
        CURLOPT_UNIX_SOCKET_PATH => CUI_DK_SOCKET, CURLOPT_RETURNTRANSFER => true, CURLOPT_POST => true,
        CURLOPT_POSTFIELDS => json_encode((object)$body), CURLOPT_HTTPHEADER => ['Content-Type: application/json'], CURLOPT_TIMEOUT => 20,
    ]);
    $res = curl_exec($ch);
    $st = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    curl_close($ch);
    $j = json_decode((string)$res, true) ?: [];
    return $st >= 200 && $st < 300 ? ['ok' => true] + $j : ['error' => $j['message'] ?? "HTTP $st"];
}

function cui_nw_create(array $p): array {
    $name = trim((string)($p['name'] ?? ''));
    if (!preg_match('/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$/', $name)) return ['error' => 'Name: letters, digits, . _ - (starting with a letter or digit)'];
    $driver = in_array($p['driver'] ?? '', ['bridge', 'macvlan', 'ipvlan'], true) ? $p['driver'] : 'bridge';
    $body = ['Name' => $name, 'Driver' => $driver, 'CheckDuplicate' => true, 'Internal' => !empty($p['internal']), 'Attachable' => true];
    $cfg = [];
    foreach (['subnet' => 'Subnet', 'gateway' => 'Gateway', 'range' => 'IPRange'] as $k => $K) {
        $v = trim((string)($p[$k] ?? ''));
        if ($v === '') continue;
        if (!preg_match('#^[0-9a-fA-F:.]+(/\d{1,3})?$#', $v)) return ['error' => "$K is not an address"];
        $cfg[$K] = $v;
    }
    if ($cfg) $body['IPAM'] = ['Driver' => 'default', 'Config' => [$cfg]];
    if ($driver !== 'bridge') {
        $parent = trim((string)($p['parent'] ?? ''));
        if (!in_array($parent, cui_nw_interfaces(), true)) return ['error' => 'Choose the host interface'];
        if (!$cfg) return ['error' => 'A macvlan / ipvlan network needs its subnet and gateway'];
        $body['Options'] = ['parent' => $parent];
    }
    return cui_nw_post('/networks/create', $body);
}

function cui_nw_delete(string $id): array {
    foreach (cui_nw_list()['networks'] as $n) {
        if ($n['id'] !== $id) continue;
        if ($n['protect']) return ['error' => $n['protect']];
        $ch = curl_init("http://localhost/networks/$id");
        curl_setopt_array($ch, [CURLOPT_UNIX_SOCKET_PATH => CUI_DK_SOCKET, CURLOPT_RETURNTRANSFER => true, CURLOPT_CUSTOMREQUEST => 'DELETE', CURLOPT_TIMEOUT => 20]);
        $res = curl_exec($ch);
        $st = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        curl_close($ch);
        return $st < 300 ? ['ok' => true] : ['error' => json_decode((string)$res, true)['message'] ?? "HTTP $st"];
    }
    return ['error' => 'not found'];
}

// ---- Pelican servers (optional: with a client API key in the settings) ------------------
// Wings names each game server's container after the server's UUID: the panel gives its
// name and short identifier (for power actions and the link). Cached 60 s.
const CUI_DK_PELICAN_CACHE = CUI_TMP . '/pelican-servers.json'; // inside cui_tmp(): checked first in cui_dk_pelican()

function cui_dk_pelican(bool $fresh = false): array {
    $out = ['web' => cui_dk_traefik_web('pelican/panel'), 'servers' => (object)[], 'connected' => false];
    if (!cui_pelican_key()) return $out;
    cui_tmp(); // creates / checks the private folder before CUI_DK_PELICAN_CACHE is used
    if (!$fresh && is_file(CUI_DK_PELICAN_CACHE) && time() - filemtime(CUI_DK_PELICAN_CACHE) < 60) {
        return json_decode((string)file_get_contents(CUI_DK_PELICAN_CACHE), true) ?: $out;
    }
    $q = '?type=admin-all&per_page=100';
    [$st, $b] = cui_pelican_call('GET', "$q&page=1");
    if ($st !== 200) { // not an admin: own servers
        $q = '?per_page=100';
        [$st, $b] = cui_pelican_call('GET', "$q&page=1");
    }
    if ($st === 200) {
        // more than 100 servers: follow the pages (meta.pagination), at most 20
        $data = $b['data'] ?? [];
        $pages = min(20, (int)($b['meta']['pagination']['total_pages'] ?? 1));
        for ($p = 2; $p <= $pages; $p++) {
            [$pst, $pb] = cui_pelican_call('GET', "$q&page=$p");
            if ($pst !== 200) break;
            $data = array_merge($data, $pb['data'] ?? []);
        }
        $servers = [];
        foreach ($data as $s) {
            $a = $s['attributes'] ?? [];
            if (empty($a['uuid'])) continue;
            $servers[$a['uuid']] = ['name' => (string)($a['name'] ?? ''), 'identifier' => (string)($a['identifier'] ?? ''), 'node' => (string)($a['node'] ?? '')];
        }
        $out['servers'] = $servers ?: (object)[];
        $out['connected'] = true;
    } else {
        $out['error'] = $b['error'] ?? "HTTP $st";
    }
    @file_put_contents(CUI_DK_PELICAN_CACHE, json_encode($out, JSON_UNESCAPED_SLASHES));
    return $out;
}

// power action on one game server, by its container name (= server UUID)
function cui_dk_pelican_power(string $uuid, string $signal): array {
    if (!in_array($signal, ['start', 'stop', 'restart', 'kill'], true)) return ['error' => 'unknown action'];
    $srv = (array)(cui_dk_pelican()['servers'] ?? []);
    $s = $srv[$uuid] ?? null;
    if (!$s) return ['error' => 'not a Pelican server'];
    [$st, $b] = cui_pelican_call('POST', '/servers/' . rawurlencode($s['identifier']) . '/power', ['signal' => $signal], 15);
    return $st >= 200 && $st < 300 ? ['ok' => true] : ['error' => $b['error'] ?? "HTTP $st"];
}

// ---- container icons: small local copies ------------------------------------------------
// Templates and labels point at remote images. Each distinct source is fetched once and kept
// on the flash drive (written only when a source changes): files from the internet as they
// are (at most 256 KB, never decoded here), files of this server's own as 64 px PNGs; the page loads
// /plugins/unraid-custom-ui/docker/api.php?action=icon&k=<key> with a long browser cache.
const CUI_DK_ICON_DIR = '/boot/config/plugins/unraid-custom-ui/icons';
const CUI_DK_ICON_PX  = 64;
const CUI_DK_ICON_DEFAULT = '/plugins/dynamix.docker.manager/images/question.png';

// ---- icons from Dashboard Icons (homarr-labs/dashboard-icons, Apache 2.0) ---------------
// A container without an icon gets the Dashboard Icons icon matching its image, compose
// service, name or project (exact name or alias, then with trailing "-part"s dropped), else a
// Font Awesome symbol that fits ("fa:<glyph>"). Icons already pointing at Dashboard Icons use
// the variant made for dark backgrounds when there is one (lldap: dark text -> light text).
// The index (metadata.json, ~1.3 MB) is fetched through jsDelivr once a week, kept compact in
// the private RAM folder; a failed fetch is retried after an hour, the old index used meanwhile.
const CUI_DI_CDN = 'https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/';
const CUI_DI_MAX_AGE = 7 * 86400;
// images Dashboard Icons has no entry for, or matches badly: the icon (or symbol) that fits
const CUI_DK_ICON_FITS = [
    'litellm' => 'litlellm', 'mc-router' => 'minecraft', 'alpine-chrome' => 'chrome', 'yolks' => 'pelican-panel',
    'socat' => 'fa:exchange', 'ofelia' => 'fa:clock-o', 'timemachine' => 'fa:history', 'time-machine' => 'fa:history',
];
// last resort, by a word in the candidates: a generic symbol
const CUI_DK_ICON_WORDS = [
    '~(^|-)(db|database|postgres|pg|mysql|mariadb|mongo|sql)(-|$)~' => 'fa:database',
    '~(^|-)(redis|cache|memcached?)(-|$)~' => 'fa:bolt',
    '~(^|-)(proxy|router|gateway|tunnel)(-|$)~' => 'fa:exchange',
    '~(^|-)(cron|scheduler|jobs?|worker|runner)(-|$)~' => 'fa:clock-o',
    '~(^|-)(backup|sync)(-|$)~' => 'fa:history',
];

function cui_di_norm(string $s): string {
    return trim(preg_replace('~[^a-z0-9]+~', '-', strtolower($s)), '-');
}

// ['n' => [name => file], 'a' => [alias => name]] or null when there is no index yet
function cui_di_index(): ?array {
    static $idx = false;
    if ($idx !== false) return $idx;
    $cache = cui_tmp('dashboard-icons.json');
    $fail = cui_tmp('dashboard-icons.fail');
    $fresh = is_file($cache) && time() - filemtime($cache) < CUI_DI_MAX_AGE;
    if (!$fresh && !(is_file($fail) && time() - filemtime($fail) < 3600)) {
        $ch = curl_init(CUI_DI_CDN . 'metadata.json');
        curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_FOLLOWLOCATION => true, CURLOPT_MAXREDIRS => 3,
            CURLOPT_CONNECTTIMEOUT => 4, CURLOPT_TIMEOUT => 10, CURLOPT_USERAGENT => 'Unraid Custom UI',
            CURLOPT_PROTOCOLS => CURLPROTO_HTTPS, CURLOPT_NOPROGRESS => false,
            CURLOPT_PROGRESSFUNCTION => fn($c, $dl, $got) => $got > 16 << 20 ? 1 : 0]);
        $raw = curl_exec($ch);
        $ok = curl_getinfo($ch, CURLINFO_RESPONSE_CODE) === 200;
        curl_close($ch);
        $meta = $ok && is_string($raw) ? json_decode($raw, true) : null;
        if (is_array($meta) && count($meta) > 100) {
            $out = ['n' => [], 'a' => []];
            foreach ($meta as $name => $m) {
                $name = (string)$name;
                if (!preg_match('~^[a-z0-9][a-z0-9-]*$~', $name) || !is_array($m)) continue;
                $base = in_array($m['base'] ?? 'svg', ['svg', 'png', 'webp'], true) ? $m['base'] : 'svg';
                $dark = (string)($m['colors']['dark'] ?? '');
                $file = (preg_match('~^[a-z0-9][a-z0-9-]*$~', $dark) ? $dark : $name) . ".$base";
                $out['n'][$name] = "$base/$file";
                foreach ((array)($m['aliases'] ?? []) as $a) {
                    $a = cui_di_norm((string)$a);
                    if ($a !== '' && !isset($out['a'][$a])) $out['a'][$a] = $name;
                }
            }
            file_put_contents($cache, json_encode($out));
            @unlink($fail);
        } else {
            touch($fail);
        }
    }
    $idx = is_file($cache) ? json_decode((string)file_get_contents($cache), true) : null;
    if (!is_array($idx) || !isset($idx['n'])) $idx = null;
    return $idx;
}

function cui_di_lookup(array $idx, string $q): ?string {
    if (isset($idx['n'][$q])) return $q;
    return $idx['a'][$q] ?? null;
}

// the icon a container shows: its own (Dashboard Icons ones switched to the dark-background
// variant), else a match from Dashboard Icons, else a fitting symbol ("fa:<glyph>")
function cui_dk_icon_for(string $src, string $name, string $repo, array $labels, array &$map): string {
    static $auto = null;
    $auto ??= cui_on(cui_cfg(), 'DOCKER_AUTO_ICONS');
    $own = $src !== '' && $src !== CUI_DK_ICON_DEFAULT;
    if ($own) {
        if ($auto && preg_match('~^https://cdn\.jsdelivr\.net/gh/(?:homarr-labs|walkxcode)/dashboard-icons(?:@[\w.-]+)?/(?:svg|png|webp)/([a-z0-9-]+)\.(?:svg|png|webp)$~', $src, $m)
            && ($idx = cui_di_index()) && isset($idx['n'][$m[1]])) {
            $src = CUI_DI_CDN . $idx['n'][$m[1]];
        }
        return cui_dk_icon_url($src, $name, $map);
    }
    if (!$auto) return cui_dk_icon_url($src, $name, $map);
    // candidates, most telling first: image name, compose service, container name, project, image owner
    $parts = explode('/', preg_replace('~[:@].*$~', '', $repo));
    $owner = count($parts) > 1 ? $parts[count($parts) - 2] : '';
    $cands = [];
    foreach ([end($parts), $labels['com.docker.compose.service'] ?? '', preg_replace('~[-_]\d+$~', '', $name),
              $labels['com.docker.compose.project'] ?? '', in_array($owner, ['library', 'docker.io'], true) || str_contains($owner, '.') ? '' : $owner] as $c) {
        $c = cui_di_norm((string)$c);
        if ($c !== '' && !preg_match('~^[0-9a-f]{12,}$~', $c) && !in_array($c, $cands, true)) $cands[] = $c;
    }
    $idx = cui_di_index();
    foreach ($cands as $c) {
        $segs = explode('-', $c);
        for ($k = count($segs); $k >= 1; $k--) {
            $q = implode('-', array_slice($segs, 0, $k));
            if ($k === 1 && strlen($q) < 3) break; // "ai", "om": too short to mean anything
            $hit = CUI_DK_ICON_FITS[$q] ?? ($idx ? cui_di_lookup($idx, $q) : null);
            if ($hit === null) continue;
            if (str_starts_with($hit, 'fa:')) return $hit;
            if ($idx && isset($idx['n'][$hit])) return cui_dk_icon_url(CUI_DI_CDN . $idx['n'][$hit], $name, $map);
        }
    }
    foreach (CUI_DK_ICON_WORDS as $re => $glyph) {
        foreach ($cands as $c) if (preg_match($re, $c)) return $glyph;
    }
    return 'fa:cube';
}

// key of one source (also its file name) and the map key -> source the icon action reads
function cui_dk_icon_key(string $src): string {
    return substr(md5("2|$src"), 0, 12); // "2|": icons from the internet kept as is since 2026.11.30
}
function cui_dk_icon_map(?array $set = null): array {
    $file = CUI_DK_ICON_DIR . '/map.json';
    if ($set === null) return json_decode((string)@file_get_contents($file), true) ?: [];
    if (!is_dir(CUI_DK_ICON_DIR)) @mkdir(CUI_DK_ICON_DIR, 0755, true);
    ksort($set);
    if (json_encode($set) !== json_encode(cui_dk_icon_map())) {
        @file_put_contents($file, json_encode($set, JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT));
        // drop copies no container uses any more (a recreated container just fetches again)
        foreach (glob(CUI_DK_ICON_DIR . '/*.{' . implode(',', CUI_DK_ICON_EXTS) . '}', GLOB_BRACE) ?: [] as $f) {
            if (!isset($set[pathinfo($f, PATHINFO_FILENAME)])) @unlink($f);
        }
    }
    return $set;
}

// the URL the page uses for a container icon (sources map recorded by cui_dk_list). Unraid's
// own cached copy of the container's icon is the fallback when the source is gone (404 ...).
// An icon refused for its size or format shows as a broken image, its reason in the tooltip
// (cui_dk_icon_note); it is tried again after CUI_DK_ICON_RETRY, the source may have changed.
const CUI_DK_UNRAID_ICONS = '/var/lib/docker/unraid/images';
const CUI_DK_ICON_RETRY = 6 * 3600;
function cui_dk_icon_url(string $src, string $name, array &$map): string {
    if ($src === '' || $src === CUI_DK_ICON_DEFAULT) return CUI_DK_ICON_DEFAULT;
    $k = cui_dk_icon_key($src);
    $alt = CUI_DK_UNRAID_ICONS . "/$name-icon.png";
    $map[$k] = ['src' => $src, 'alt' => $map[$k]['alt'] ?? (is_file($alt) ? $alt : null)];
    $blocked = CUI_DK_ICON_DIR . "/$k.blocked";
    if (is_file($blocked) && time() - filemtime($blocked) < CUI_DK_ICON_RETRY) {
        cui_dk_icon_note($name, trim((string)@file_get_contents($blocked)));
        return 'blocked';
    }
    return "/plugins/unraid-custom-ui/docker/api.php?action=icon&k=$k";
}
// why a container's icon was refused (set while the list is built, read for its row)
function cui_dk_icon_note(string $name, ?string $note = null): ?string {
    static $notes = [];
    if ($note !== null) $notes[$name] = $note;
    return $notes[$name] ?? null;
}

// Icons from the internet (template / label URLs, Dashboard Icons, and Unraid's own cache of
// them) are never decoded here: PHP runs as root on Unraid, and an image decoder is where a
// crafted file would strike. Their header alone is read (cui_img_head, plain PHP), they are
// kept as is and the browser decodes them, in its sandbox. Only icons that are files of this
// server's own (flash, array, web UI) are shrunk to 64 px copies.
const CUI_DK_ICON_MAX_REMOTE = 256 << 10;
const CUI_DK_ICON_MAX_PX = 4096;
const CUI_DK_ICON_MAX_LOCAL = 16 << 20;

// one source: ['raw' => bytes, 'local' => bool] or ['blocked' => reason] or null (unavailable)
function cui_dk_icon_fetch(string $src): ?array {
    global $docroot;
    if (preg_match('~^https?://~i', $src)) {
        [$raw, $err, $size] = cui_public_get($src, CUI_DK_ICON_MAX_REMOTE);
        if ($raw !== null) return ['raw' => $raw, 'local' => false];
        $limit = round(CUI_DK_ICON_MAX_REMOTE / 1024) . ' KB';
        if ($err === 'too-big') {
            return ['blocked' => $size ? 'Icon blocked: ' . round($size / 1024) . " KB, over the $limit limit." : "Icon blocked: over the $limit limit."];
        }
        if (str_starts_with($err, 'private:')) {
            return ['blocked' => 'Icon blocked: ' . substr($err, 8) . ' is not a public address (icons from the internet only).'];
        }
        return null; // unreachable, 404 ...: tried again later
    }
    $path = parse_url($src, PHP_URL_PATH) ?: '';
    $file = null;
    $own = true;
    if (str_starts_with($path, '/plugins/') || str_starts_with($path, '/state/') || str_starts_with($path, '/webGui/')) $file = realpath($docroot . $path);
    elseif (str_starts_with($path, CUI_DK_UNRAID_ICONS . '/')) { $file = realpath($path); $own = false; } // downloaded by Unraid
    elseif (str_starts_with($path, '/mnt/') || str_starts_with($path, '/boot/')) $file = realpath($path);
    if (!$file || !is_file($file)) return null;
    if (!preg_match('~\.(png|jpe?g|gif|webp|svg|ico|bmp)$~i', $file)) return null; // images only
    $max = $own ? CUI_DK_ICON_MAX_LOCAL : CUI_DK_ICON_MAX_REMOTE;
    if (filesize($file) > $max) return ['blocked' => 'Icon blocked: ' . round(filesize($file) / 1024) . ' KB, over the ' . round($max / 1024) . ' KB limit.'];
    $raw = @file_get_contents($file);
    return $raw ? ['raw' => $raw, 'local' => $own] : null;
}

// the header says what it is and how big: null when acceptable, else why not
function cui_dk_icon_refuse(?array $head): ?string {
    if (!$head) return 'Icon blocked: not a PNG, JPEG, GIF, WebP, ICO or SVG image.';
    if ($head['type'] === 'svg') return null;
    if ($head['w'] < 1 || $head['h'] < 1) return 'Icon blocked: the image header is not valid.';
    if ($head['w'] > CUI_DK_ICON_MAX_PX || $head['h'] > CUI_DK_ICON_MAX_PX) {
        return "Icon blocked: {$head['w']} x {$head['h']} px, over the " . CUI_DK_ICON_MAX_PX . ' px limit.';
    }
    return null;
}

// a file of this server's own: decode it (size from the header first, so a small file that
// unpacks to a huge bitmap is refused before any memory is spent on it)
function cui_dk_icon_decode(string $raw) {
    if (!cui_img_head($raw) || cui_dk_icon_refuse(cui_img_head($raw))) return false;
    if ($img = @imagecreatefromstring($raw)) return $img;
    if (substr($raw, 0, 4) === 'RIFF' && substr($raw, 8, 4) === 'WEBP' && is_executable('/usr/bin/dwebp')) {
        $in = tempnam(cui_tmp(), 'icon');
        $out = "$in.png";
        file_put_contents($in, $raw);
        exec('/usr/bin/dwebp -quiet ' . escapeshellarg($in) . ' -o ' . escapeshellarg($out));
        $img = is_file($out) ? @imagecreatefrompng($out) : false;
        @unlink($in);
        @unlink($out);
        return $img;
    }
    return false;
}

// make the local copy of key $k. Sources tried in order: the template / label URL, then
// Unraid's cached copy. From the internet: the file as is (<key>.<type>); a file of our own:
// a 64 px PNG. Returns the file, or null (with <key>.blocked or <key>.fail written).
function cui_dk_icon_build(string $k, $entry): ?string {
    $blocked = null;
    foreach (array_filter(is_array($entry) ? [$entry['src'] ?? null, $entry['alt'] ?? null] : [$entry]) as $src) {
        $got = cui_dk_icon_fetch($src);
        if (!$got) continue;
        if (isset($got['blocked'])) {
            $blocked ??= $got['blocked'];
            continue;
        }
        $head = cui_img_head($got['raw']);
        if ($why = cui_dk_icon_refuse($head)) {
            $blocked ??= $why;
            continue;
        }
        if ($got['local'] && $head['type'] !== 'svg' && ($img = cui_dk_icon_decode($got['raw']))) {
            return cui_dk_icon_png($k, $img);
        }
        $out = CUI_DK_ICON_DIR . "/$k.{$head['type']}";
        cui_dk_icon_clear($k);
        return @file_put_contents($out, $got['raw']) ? $out : null;
    }
    cui_dk_icon_clear($k);
    if ($blocked !== null) @file_put_contents(CUI_DK_ICON_DIR . "/$k.blocked", $blocked);
    else @touch(CUI_DK_ICON_DIR . "/$k.fail");
    return null;
}
const CUI_DK_ICON_EXTS = ['png', 'gif', 'jpg', 'webp', 'ico', 'svg', 'fail', 'blocked'];
function cui_dk_icon_clear(string $k): void {
    foreach (CUI_DK_ICON_EXTS as $ext) @unlink(CUI_DK_ICON_DIR . "/$k.$ext");
}
function cui_dk_icon_png(string $k, $img): ?string {
    $w = imagesx($img);
    $h = imagesy($img);
    $scale = min(1, CUI_DK_ICON_PX / max($w, $h));
    $nw = max(1, (int)round($w * $scale));
    $nh = max(1, (int)round($h * $scale));
    $dst = imagecreatetruecolor($nw, $nh);
    imagealphablending($dst, false);
    imagesavealpha($dst, true);
    imagefill($dst, 0, 0, imagecolorallocatealpha($dst, 0, 0, 0, 127));
    imagecopyresampled($dst, $img, 0, 0, 0, 0, $nw, $nh, $w, $h);
    cui_dk_icon_clear($k);
    $out = CUI_DK_ICON_DIR . "/$k.png";
    $ok = imagepng($dst, $out, 9);
    imagedestroy($img);
    imagedestroy($dst);
    return $ok ? $out : null;
}

// GET ?action=icon&k= : serve the local copy (built on first request), typed from its
// header, never sniffed; an SVG (or anything) opened directly runs nothing (sandbox)
function cui_dk_icon_serve(string $k): void {
    global $docroot;
    header_remove('Content-Type');
    $src = preg_match('/^[0-9a-f]{12}$/', $k) ? (cui_dk_icon_map()[$k] ?? null) : null;
    $file = null;
    if ($src !== null) {
        foreach (array_keys(CUI_IMG_TYPES) as $ext) if (is_file($f = CUI_DK_ICON_DIR . "/$k.$ext")) $file = $f;
        $wait = false;
        foreach (['fail', 'blocked'] as $ext) {
            $f = CUI_DK_ICON_DIR . "/$k.$ext";
            if (is_file($f) && time() - filemtime($f) < CUI_DK_ICON_RETRY) $wait = true;
        }
        if (!$file && !$wait) {
            if (!is_dir(CUI_DK_ICON_DIR)) @mkdir(CUI_DK_ICON_DIR, 0755, true);
            $file = cui_dk_icon_build($k, $src);
        }
    }
    header('X-Content-Type-Options: nosniff');
    if (!$file) { // unknown key, unavailable or blocked: Unraid's placeholder (the list shows why)
        header('Content-Type: image/png');
        header('Cache-Control: private, max-age=600');
        readfile($docroot . CUI_DK_ICON_DEFAULT);
        return;
    }
    header('Content-Type: ' . CUI_IMG_TYPES[pathinfo($file, PATHINFO_EXTENSION)]);
    header("Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox");
    header('Cache-Control: private, max-age=31536000, immutable'); // the key changes with the source
    header('Content-Length: ' . filesize($file));
    readfile($file);
}
