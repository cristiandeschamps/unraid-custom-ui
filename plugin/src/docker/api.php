<?php
/*
 * Custom UI - Docker view JSON endpoint (read only for now).
 * Served under /plugins/unraid-custom-ui/docker/api.php: behind the WebGUI login like every
 * plugin file.
 *   GET ?action=list        -> {host, containers}
 *   GET ?action=icon&k=KEY  -> a container icon (64 px copy kept on the flash drive)
 *   GET ?action=netio&id=ID -> one container's network bytes in / out (Overview card)
 *   GET ?action=io_all      -> every running container's cumulative disk read / write
 *   GET ?action=net&id=ID   -> one container's networks, ports, interface counters
 *   GET ?action=info&id=ID  -> mounts, environment (secret values masked server side), labels
 *   GET ?action=logs&id=ID  -> last lines (&tail=N) or new lines (&since=unix seconds)
 *   POST action=komodo      -> run a stack action through Komodo (op, project, services[])
 *   GET ?action=komodo_update&id= -> progress of that action
 *   GET ?action=compose&project= [&reveal=1] -> compose / override / .env (secrets masked)
 *   POST action=compose_save -> save one of them (Komodo API or file + backup)
 */
$docroot = $_SERVER['DOCUMENT_ROOT'] ?: '/usr/local/emhttp';
require_once "$docroot/plugins/unraid-custom-ui/include/docker.php";

header('Content-Type: application/json');
header('Cache-Control: no-store');

// One action per request: from the body on POST, from the query string on GET (never mixed)
$action = (string)($_SERVER['REQUEST_METHOD'] === 'POST' ? ($_POST['action'] ?? '') : ($_GET['action'] ?? ''));
switch ($action) {
    case 'list':
        echo json_encode(cui_dk_list(), JSON_UNESCAPED_SLASHES);
        break;
    case 'logo': // GET which=komodo|pelican -> the Komodo / Pelican logo (image, not JSON; 404 = use the icon)
        cui_logo_serve((string)($_GET['which'] ?? ''));
        break;
    case 'icon': // GET k= -> a container icon, 64 px local copy (image, not JSON)
        cui_dk_icon_serve((string)($_GET['k'] ?? ''));
        break;
    case 'net': // GET ?action=net&id=<container id>
        $net = cui_dk_net((string)($_GET['id'] ?? ''));
        if ($net === null) http_response_code(404);
        echo json_encode($net ?? ['error' => 'not found'], JSON_UNESCAPED_SLASHES);
        break;
    case 'info': // GET ?action=info&id=  -> mounts, environment (secrets masked), labels
        $info = cui_dk_info((string)($_GET['id'] ?? ''));
        if ($info === null) http_response_code(404);
        echo json_encode($info ?? ['error' => 'not found'], JSON_UNESCAPED_SLASHES);
        break;
    case 'logs': // GET ?action=logs&id=&tail=200  |  &since=<unix seconds> for follow
        $logs = cui_dk_logs((string)($_GET['id'] ?? ''), (int)($_GET['tail'] ?? 200), (float)($_GET['since'] ?? 0));
        if ($logs === null) http_response_code(404);
        echo json_encode($logs ?? ['error' => 'not found'], JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
        break;
    case 'komodo': // POST op=deploy|pull|restart|stop|start, project=, services[]= (CSRF: Unraid checks)
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') { http_response_code(405); echo '{"error":"POST only"}'; break; }
        $res = cui_dk_komodo_exec((string)($_POST['op'] ?? ''), (string)($_POST['project'] ?? ''), (array)($_POST['services'] ?? []));
        if (isset($res['error'])) http_response_code(isset($res['status']) && $res['status'] === 403 ? 403 : 400);
        echo json_encode($res, JSON_UNESCAPED_SLASHES);
        break;
    case 'komodo_update': // GET id=  -> progress of a Komodo action
        echo json_encode(cui_dk_komodo_update((string)($_GET['id'] ?? '')), JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
        break;
    case 'compose': // GET project= [&reveal=1] -> the stack's compose / override / .env files
        $res = cui_dk_compose_get((string)($_GET['project'] ?? ''), !empty($_GET['reveal']));
        if ($res === null) http_response_code(404);
        echo json_encode($res ?? ['error' => 'not found'], JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
        break;
    case 'compose_save': // POST project=, file=compose|override|env, content= (CSRF: Unraid checks)
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') { http_response_code(405); echo '{"error":"POST only"}'; break; }
        $res = cui_dk_compose_save((string)($_POST['project'] ?? ''), (string)($_POST['file'] ?? ''), (string)($_POST['content'] ?? ''));
        if (isset($res['error'])) http_response_code(400);
        echo json_encode($res, JSON_UNESCAPED_SLASHES);
        break;
    case 'netio': // GET id= -> {mode, rx, tx, ts} network bytes in / out of one container (or none: host)
        $nio = cui_dk_netio((string)($_GET['id'] ?? ''));
        if ($nio === null) http_response_code(404);
        echo json_encode($nio ?? ['error' => 'not found']);
        break;
    case 'nw_io_all': // GET -> {ts, io: {network short id: [in bytes, out bytes]}}
        echo json_encode(cui_nw_io_all());
        break;
    case 'io_all': // GET -> {ts, io: {short id: [read bytes, written bytes]}} for every running container
        echo json_encode(cui_dk_io_all());
        break;
    case 'io': // GET id= -> cumulative disk read / write of one container
        $io = cui_dk_io((string)($_GET['id'] ?? ''));
        if ($io === null) http_response_code(404);
        echo json_encode($io ?? ['error' => 'not found']);
        break;
    case 'networks': // GET -> every network with its containers
        echo json_encode(cui_nw_list(), JSON_UNESCAPED_SLASHES);
        break;
    case 'network_create': // POST name, driver, subnet, gateway, range, parent, internal
    case 'network_delete': // POST id (unused, not protected)
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') { http_response_code(405); echo '{"error":"POST only"}'; break; }
        $res = $action === 'network_create' ? cui_nw_create($_POST) : cui_nw_delete((string)($_POST['id'] ?? ''));
        if (isset($res['error'])) http_response_code(400);
        echo json_encode($res, JSON_UNESCAPED_SLASHES);
        break;
    case 'pelican': // POST uuid=<container name>, signal=start|stop|restart|kill
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') { http_response_code(405); echo '{"error":"POST only"}'; break; }
        $res = cui_dk_pelican_power((string)($_POST['uuid'] ?? ''), (string)($_POST['signal'] ?? ''));
        if (isset($res['error'])) http_response_code(400);
        echo json_encode($res);
        break;
    default:
        http_response_code(400);
        echo json_encode(['error' => 'unknown action']);
}
