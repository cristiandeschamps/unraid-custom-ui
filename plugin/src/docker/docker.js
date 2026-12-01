/*
 * Custom UI - Docker view (client). Vanilla JS, no framework.
 * - list: GET api.php?action=list every 10 s (states, names, stacks); the table is only
 *   rebuilt when that data changes
 * - live: Unraid's "dockerload" channel ("id;cpu%;used / limit" per running container,
 *   every second) updates the meters in place (no rebuild, no layout churn)
 */
(() => {
  // stack open / close: a thin SVG chevron (Font Awesome's was heavy and sat off centre),
  // drawn in a 16px box centred on the text line; rotated 90° when the stack is open
  const CHEV =
    '<span class="cui-dk-chev" aria-hidden="true"><svg viewBox="0 0 16 16" width="16" height="16">' +
    '<path d="M5.5 3 11 8 5.5 13" fill="none" stroke="currentColor" stroke-width="1.8" ' +
    'stroke-linecap="round" stroke-linejoin="round"/></svg></span>';
  const cfg = window.cuiDocker || {};
  const $ = (id) => document.getElementById(id);
  const body = $("cui-dk-body");
  if (!body) return;
  // on screen: browser tab visible AND our Docker tab selected (Unraid hides the other tabs'
  // content with display:none). Polling and painting pause otherwise.
  const root = $("cui-dk");
  const shown = () => !document.hidden && root.getClientRects().length > 0;

  // sticky column headers (docker.css): they stop under Unraid's top bar when it stays on
  // screen. Its height, from the element that sticks (theme-dependent); 0 when nothing does.
  // Same code in docker.js and networks.js (either view can be on the page alone).
  let stickyTop = 0;
  const setStickyTop = () => {
    let top = 0;
    const menu = document.getElementById("menu");
    for (let el = menu; el && el !== document.body; el = el.parentElement) {
      const cs = getComputedStyle(el);
      if (cs.position === "sticky" || cs.position === "fixed") {
        // the bottom of the menu's content (without its bottom padding, which rows would show
        // through: 12px under Frosted Glass's nav bar), measured from the element that sticks
        const pad = parseFloat(getComputedStyle(menu).paddingBottom) || 0;
        top = Math.round((parseFloat(cs.top) || 0) + menu.getBoundingClientRect().bottom - pad - el.getBoundingClientRect().top);
        break;
      }
    }
    stickyTop = top;
    document.documentElement.style.setProperty("--cui-dk-sticky-top", `${top}px`);
  };
  setStickyTop();
  window.addEventListener("resize", setStickyTop, { passive: true });
  // Unraid's page wrapper (.content, overflow-x: auto for old wide pages) is a scroll box: a
  // sticky header would stick inside it, not to the window. On this page it stops being one.
  document.getElementById("cui-dk")?.closest(".content")?.classList.add("cui-dk-sticky-host");
  document.getElementById("cui-nw")?.closest(".content")?.classList.add("cui-dk-sticky-host");
  // pinned header: class cui-dk-stuck on the table while its top has scrolled under the bar
  // and its header is still on screen (the theme then gives the header its own edge). Checked
  // once per frame while scrolling; the class only changes when the state does.
  let stuckFrame = 0;
  const markStuck = () => {
    stuckFrame = 0;
    for (const t of document.querySelectorAll("#cui-dk .cui-dk-table")) {
      const r = t.getBoundingClientRect();
      const h = t.tHead?.offsetHeight || 0;
      t.classList.toggle("cui-dk-stuck", r.height > 0 && r.top < stickyTop - 0.5 && r.bottom > stickyTop + h);
    }
  };
  window.addEventListener("scroll", () => (stuckFrame ||= requestAnimationFrame(markStuck)), { passive: true });

  const LS_COLLAPSED = "cui-dk-collapsed";
  const LS_FILTER = "cui-dk-filter";
  const LS_SOURCE = "cui-dk-source";
  const LS_SHOW_HIDDEN = "cui-dk-show-hidden"; // shared with the Networks view (networks.js)
  const store = {
    get(k, d) {
      try {
        const v = localStorage.getItem(k);
        return v === null ? d : JSON.parse(v);
      } catch {
        return d;
      }
    },
    set(k, v) {
      try {
        localStorage.setItem(k, JSON.stringify(v));
      } catch {}
    },
  };

  let data = null; // last list snapshot
  let dataKey = ""; // its JSON, to skip identical rebuilds
  let host = null;
  let ncpu = 1;
  const stats = new Map(); // id -> {cpu, used, limit}
  const busy = new Map(); // id -> "stopping…" while an action runs
  const busyGroup = new Map(); // stack -> "pulling…" while a stack action runs
  const expanded = new Set(); // container ids with their detail row open
  const tabOf = new Map(); // id -> open tab (overview | network | volumes | env | labels | logs)
  const infoCache = new Map(); // id -> {mounts, env, labels, ...}
  const logBuf = new Map(); // id -> {lines: [], since: unix seconds, query: ""}
  const logFollow = new Map(); // id -> auto-scroll to the newest line (default on)
  const netDetail = new Map(); // id -> last rendered detail HTML (kept across rebuilds)
  const netPrev = new Map(); // id -> {ts, ifaces: {name: {rx, tx}}} for rates
  const netPeak = new Map(); // id -> highest rate seen (meter scale)
  // CPU / memory history: one sample every 5 s from the live feed, 15 min kept (in memory,
  // since the page opened: Unraid keeps no history)
  const HIST_EVERY = 5000;
  const HIST_MAX = 180;
  const hist = new Map(); // id -> {cpu: [], mem: []}
  const collapsed = new Set(store.get(LS_COLLAPSED, []));
  let filter = store.get(LS_FILTER, "all");
  let source = store.get(LS_SOURCE, "all");
  let sort = store.get("cui-dk-sort", { key: "name", dir: "asc" });
  let query = "";
  // containers labelled custom-ui.hide=true stay out of the view (rows, stack meters, the
  // attention bar; the Running / Stopped totals still count them) until Show Hidden is on;
  // remembered per browser
  let showHidden = store.get(LS_SHOW_HIDDEN, false) === true;
  const inView = (c) => showHidden || !c.hidden;

  // ---- helpers ------------------------------------------------------------------------
  // Escaping is the only defence here (a plugin cannot add a Content-Security-Policy to the
  // web UI): every value from the server goes through esc(), in text AND in attributes,
  // and querySelector keys through CSS.escape().
  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const UNITS = { B: 1, KB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12, KIB: 1024, MIB: 1024 ** 2, GIB: 1024 ** 3, TIB: 1024 ** 4 };
  const toBytes = (s) => {
    const m = /([\d.]+)\s*([a-z]+)/i.exec(s || "");
    return m ? parseFloat(m[1]) * (UNITS[m[2].toUpperCase()] || 1) : 0;
  };
  const fmtBytes = (b) => {
    if (!b) return "0 B";
    const u = ["B", "KiB", "MiB", "GiB", "TiB"];
    const i = Math.min(u.length - 1, Math.floor(Math.log(b) / Math.log(1024)));
    const v = b / 1024 ** i;
    return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${u[i]}`;
  };
  const pct = (v) => `${Math.max(0, Math.min(100, v)).toFixed(v < 10 ? 1 : 0)}%`;
  const meter = (cls, id) =>
    `<div class="usage-disk ${cls}"><span${id ? ` data-fill="${esc(id)}"` : ""} style="width:0;visibility:hidden"></span><span${id ? ` data-text="${esc(id)}"` : ""}>–</span></div>`;
  const uptime = (c) => {
    if (c.state !== "running") return esc(c.status.replace(/^Exited \(\d+\)\s*/, "Exited "));
    return esc(c.status.replace(/^Up\s+/, "").replace(/\s*\(.*\)$/, ""));
  };
  // "ghcr.io/moghtech/komodo-core" + "2" -> "moghtech/komodo-core:2"; Docker Hub
  // "docker.io/library/postgres" -> "postgres:16" (registry host and library/ dropped)
  const shortImage = (c) => {
    const parts = c.image.split("/");
    if (parts.length > 1 && /[.:]|^localhost$/.test(parts[0])) parts.shift();
    if (parts[0] === "library") parts.shift();
    return `${parts.join("/")}:${c.tag}`;
  };
  // Pinned = the image names an exact version (4.39, 2.9.2, 16, 17-alpine, v1.2) or a
  // digest; floating tags (latest, main, stable, nightly, debian...) can get updates
  const VERSION_TAG = /^v?\d+(\.\d+)*([-_+.][\w.-]+)?$/;
  const pinned = (c) => c.digest || VERSION_TAG.test(c.tag);
  // Komodo (when its API key is set): stack and service info, keyed by compose project
  const pelSrv = (c) => (data?.pelican?.servers || {})[c.name] || null;
  const kStack = (project) => (project && data?.komodo?.stacks?.[project]) || null;
  const kSvc = (c) => (c.origin === "komodo" && kStack(c.project)?.services?.[c.service]) || null;
  const kUpdates = (project) => Object.entries(kStack(project)?.services || {}).filter(([, v]) => v.update).map(([k]) => k);
  // update status: Komodo's for its stacks, Unraid's for template containers
  const updateCell = (c) => {
    const ks = kSvc(c);
    // an update running for this container (Komodo redeploy): a spinner in the button
    if (busy.has(c.id) && (ks?.update || c.update === "false")) return UPD_BUSY(busy.get(c.id));
    if (ks?.update)
      return `<button type="button" class="cui-dk-update cui-dk-update-ico" data-act="kupdate" title="Update: Komodo sees a newer image, redeploy this service" aria-label="Update"><i class="fa fa-cloud-download"></i></button>`;
    if (pinned(c)) return `<span class="cui-dk-muted">Pinned</span>`;
    if (ks && kStack(c.project)?.poll) return `<span class="cui-dk-muted" title="Up To Date: Komodo checked, no newer image for this tag"><i class="fa fa-check"></i><span class="cui-dk-upd-t"> Up To Date</span></span>`;
    if (c.update === "false")
      return `<button type="button" class="cui-dk-update cui-dk-update-ico" data-act="update" title="Update: a newer image is available" aria-label="Update"><i class="fa fa-cloud-download"></i></button>`;
    if (c.update === "true") return `<span class="cui-dk-muted" title="Up To Date"><i class="fa fa-check"></i><span class="cui-dk-upd-t"> Up To Date</span></span>`;
    return `<span class="cui-dk-muted">–</span>`;
  };
  // Update button while its update runs: disabled, spinner instead of the cloud (the label in
  // the tooltip says what is happening)
  const UPD_BUSY = (what, n) =>
    `<button type="button" class="cui-dk-update cui-dk-update-busy${n ? "" : " cui-dk-update-ico"}" disabled title="${esc(what)}" aria-label="${esc(what)}"><i class="fa fa-circle-o-notch fa-spin"></i>${n ? ` ${n}` : ""}</button>`;
  // stack row Updates cell: Komodo's pending updates (one button redeploys them), else
  // whether Komodo updates the stack by itself
  const groupUpdateCell = (name) => {
    const k = kStack(name);
    if (!k) return "";
    const n = kUpdates(name).length;
    if (n && busyGroup.has(name)) return UPD_BUSY(busyGroup.get(name), n);
    if (n) return `<button type="button" class="cui-dk-update" data-act="kupdate" title="Update: redeploy the ${n} service(s) with a newer image" aria-label="Update ${n}"><i class="fa fa-cloud-download"></i> ${n}</button>`;
    if (k.auto) return `<span class="cui-dk-muted" title="Komodo redeploys this stack when a newer image appears"><i class="fa fa-magic"></i> Auto</span>`;
    return "";
  };
  // one action button per row / stack: Docker's whale opens the menu (a small ⋯ was easy
  // to miss; the 6-icon toolbar took too much room)
  const more = (kind, title, origin, busyText) => {
    // an action running on this row / stack: a spinner where the eye already is, disabled
    // until it ends (a second click would only get Komodo's "Resource is busy")
    if (busyText) {
      const t = busyText.charAt(0).toUpperCase() + busyText.slice(1);
      return `<button type="button" class="cui-dk-ico cui-dk-more cui-dk-more-busy" disabled title="${esc(t)}" aria-label="${esc(t)}"><i class="fa fa-circle-o-notch fa-spin"></i></button>`;
    }
    const src = SOURCES[origin];
    // the source's logo (Unraid, or the one chosen for Komodo / Pelican), else its icon
    // (Komodo / Pelican), else the Docker whale; the source keeps its hover tint
    const logo = src?.img && origin !== "docker";
    const mark = !logo && src?.fa && (origin === "komodo" || origin === "pelican");
    const glyph = logo ? `<img src="${esc(src.img)}" alt=""${src.fa ? ` data-logo="${origin}"` : ""}>` : `<i class="fa ${mark ? src.fa : "fa-docker"}"></i>`;
    const t = src ? `${title} (${src.title})` : title;
    const cls = logo ? ` cui-dk-more-logo cui-dk-more-${origin}` : mark ? ` cui-dk-more-${origin}` : "";
    return `<button type="button" class="cui-dk-ico cui-dk-more${cls}" data-menu="${kind}" title="${esc(t)}" aria-label="${esc(t)}" aria-haspopup="menu">${glyph}</button>`;
  };
  // networks column: an icon with the count; hover = mini popup, click = detail row
  const netButton = (c) => {
    if (!c.networks.length) return `<span class="cui-dk-muted">–</span>`;
    const open = expanded.has(c.id);
    return `<button type="button" class="cui-dk-net${open ? " open" : ""}" data-net="1" aria-expanded="${open}" aria-label="Networks of ${esc(c.name)}"><i class="fa fa-sitemap"></i><span>${c.networks.length}</span></button>`;
  };
  // exit codes in plain words
  const EXIT = {
    0: "exited normally",
    1: "application error",
    2: "misuse / bad arguments",
    125: "Docker could not run it",
    126: "command not executable",
    127: "command not found",
    128: "failed to start",
    130: "interrupted (Ctrl+C)",
    134: "aborted (SIGABRT)",
    137: "killed (SIGKILL: docker stop timeout or out of memory)",
    139: "crashed (segmentation fault)",
    143: "stopped (SIGTERM)",
  };
  const exitText = (code) => EXIT[code] || (code > 128 ? `killed by signal ${code - 128}` : "error");
  const ago = (iso) => {
    const t = Date.parse(iso || "");
    if (!t || t < 0 || iso.startsWith("0001")) return null;
    const s = Math.max(0, (Date.now() - t) / 1000);
    if (s < 90) return `${Math.round(s)} s ago`;
    if (s < 5400) return `${Math.round(s / 60)} min ago`;
    if (s < 129600) return `${Math.round(s / 3600)} h ago`;
    return `${Math.round(s / 86400)} days ago`;
  };
  // needs attention: unhealthy, restart loop, OOM, failed start / crash with a policy that
  // wants it running, or restarted in the last 15 min (manual stops are not alerts)
  const FAIL_CODES = new Set([1, 2, 125, 126, 127, 128, 139]);
  const attention = (c) => {
    if (c.state === "running" && c.health === "unhealthy") return "unhealthy";
    if (c.restarting) return "restart loop";
    if (c.oom) return "out of memory (OOM killed)";
    if (c.state !== "running" && c.policy && c.policy !== "no" && FAIL_CODES.has(c.exitCode))
      return `exited ${c.exitCode}: ${exitText(c.exitCode)}`;
    const started = Date.parse(c.startedAt || "");
    if (c.state === "running" && c.restarts > 0 && started && Date.now() - started < 15 * 60000)
      return `restarted ${c.restarts}× (last ${ago(c.startedAt)})`;
    return null;
  };
  // Status (full width above the graphs), two columns inside: left = how it runs (state,
  // start, restarts, policy, plus exit code / stopped / OOM / error when they apply); right =
  // what it is and how healthy (image, version, health, the last health check's output)
  const statusCard = (c) => {
    const left = [
      ["State", esc(c.status || c.state)],
      ["Started", esc(ago(c.startedAt) || "–")],
      ...(c.state !== "running" ? [["Stopped", esc(ago(c.finishedAt) || "–")]] : []),
      ["Restarts", String(c.restarts ?? 0)],
      ["Restart Policy", esc(c.policy || "no")],
      ...(c.state !== "running" ? [["Exit Code", `${c.exitCode ?? "–"} <span class="cui-dk-muted">${esc(exitText(c.exitCode))}</span>`]] : []),
      ...(c.oom ? [["Memory", `<span class="cui-dk-bad-text">OOM killed</span>`]] : []),
      ...(c.error ? [["Error", esc(c.error)]] : []),
    ];
    const right = [
      ["Image", `<span class="cui-dk-v-image" title="${esc(c.image)}:${esc(c.tag)}">${esc(shortImage(c))}</span>`],
      ["Version", c.version ? esc(c.version) : `<span class="cui-dk-muted">not given by the image</span>`],
      ...(c.healthStreak !== null && c.healthStreak !== undefined
        ? [["Health", `${esc(c.health || "–")}${c.healthStreak ? ` <span class="cui-dk-muted">${c.healthStreak} failed check(s) in a row</span>` : ""}`]]
        : []),
    ];
    const facts = (rows) => `<div class="cui-dk-facts">${rows.map(([k, v]) => `<div class="cui-dk-k">${k}</div><div class="cui-dk-v">${v}</div>`).join("")}</div>`;
    const out = c.healthOut
      ? `<div class="cui-dk-k cui-dk-health-k">Last Health Check (Exit ${c.healthExit})</div><pre class="cui-dk-health">${esc(c.healthOut)}</pre>`
      : "";
    return (
      `<div class="cui-dk-card cui-dk-status"><div class="cui-dk-card-title"><i class="fa fa-heartbeat"></i>Status</div>` +
      `<div class="cui-dk-status-cols"><div>${facts(left)}</div><div>${facts(right)}${out}</div></div></div>`
    );
  };
  // sparkline: SVG area chart, scaled to its own peak + 25% (CPU: at least 1%)
  // zoom (memory): the graph spans the window's own min..max (+ margin) instead of 0..max,
  // so a few MiB of change shows; the well says which range it shows
  // label (disk I/O): "Read 8.5 MB/s" in the well's top left; half: half-height well
  const spark = (vals, cls, floor, zoom, label = "", half = false) => {
    const well = `cui-dk-sparkwell${half ? " cui-dk-sparkwell-half" : ""}`;
    const lab = label ? `<span class="cui-dk-spark-label">${label}</span>` : "";
    if (vals.length < 2) return `<div class="${well} cui-dk-spark-empty cui-dk-muted">${lab}collecting…</div>`;
    // the history collected so far spans the full width (the card title says how long)
    let lo = 0;
    let max = Math.max(floor, ...vals) * 1.25; // headroom: a steady value isn't pinned to the top
    let range = "";
    if (zoom) {
      const mn = Math.min(...vals);
      const mx = Math.max(...vals);
      const pad = Math.max((mx - mn) * 0.25, mx * 0.002, 1); // flat: a thin band, line centred
      lo = Math.max(0, mn - pad);
      max = mx + pad - lo;
      range = `<span class="cui-dk-spark-range">${zoom(mn)} – ${zoom(mx)}</span>`;
    }
    const w = 100;
    const step = w / (vals.length - 1);
    const pts = vals.map((v, i) => `${(i * step).toFixed(2)},${(40 - ((v - lo) / max) * 38).toFixed(1)}`);
    // drawn like the meters: a recessed well, the area filled with the meter colour fading
    // down, a coloured line on top with a thin bright edge (the meters' glossy top)
    const g = `cui-dk-g-${cls}`;
    return (
      `<div class="${well}">${lab}${range}<svg class="cui-dk-spark ${cls}" viewBox="0 0 ${w} 40" preserveAspectRatio="none" aria-hidden="true">` +
      `<defs><linearGradient id="${g}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="currentColor" stop-opacity="0.85"/>` +
      `<stop offset="1" stop-color="currentColor" stop-opacity="0.18"/></linearGradient></defs>` +
      `<polygon points="0,40 ${pts.join(" ")} ${w},40" fill="url(#${g})"/>` +
      `<polyline class="cui-dk-spark-line" points="${pts.join(" ")}"/><polyline class="cui-dk-spark-gloss" points="${pts.join(" ")}"/></svg></div>`
    );
  };
  const resCard = (c) => {
    const h = hist.get(c.id);
    if (c.state !== "running") return "";
    const stat = (vals, fmt) => {
      if (!vals?.length) return "–";
      const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
      return `Now <b>${fmt(vals.at(-1))}</b> · Avg <b>${fmt(avg)}</b> · Peak <b>${fmt(Math.max(...vals))}</b>`;
    };
    const secs = h?.cpu.length ? ((h.cpu.length - 1) * HIST_EVERY) / 1000 : 0;
    const span = secs >= 60 ? `last ${Math.round(secs / 60)} min` : secs ? `last ${Math.round(secs)} s` : "";
    // two cards (CPU, Memory) in one wrapper that takes no box of its own, so the live
    // refresh replaces both at once
    const card = (icon, title, vals, cls, fmt, zoom) =>
      `<div class="cui-dk-card cui-dk-res"><div class="cui-dk-card-title"><i class="fa fa-${icon}"></i>${title}` +
      `<span class="cui-dk-muted cui-dk-res-span">${span}</span></div>` +
      `${spark(vals || [], cls, 1, zoom)}<div class="cui-dk-muted cui-dk-total">${stat(vals, fmt)}</div></div>`;
    return (
      `<div class="cui-dk-resboth" data-res="${esc(c.id)}">` +
      card("tachometer", "CPU", h?.cpu, "cui-dk-spark-cpu", pct) +
      card("microchip", "Memory", h?.mem, "cui-dk-spark-mem", fmtBytes, (v) => `${Math.round(v / 1048576).toLocaleString()} MiB`) +
      `</div>`
    );
  };
  const stateLabel = (c) => {
    if (c.state === "running" && c.health === "unhealthy") return ["bad", "unhealthy"];
    if (c.state === "running" && c.health === "starting") return ["warn", "starting"];
    if (c.state === "running") return ["ok", c.health === "healthy" ? "healthy" : "running"];
    if (c.state === "paused") return ["warn", "paused"];
    return ["off", "stopped"];
  };

  // ---- grouping + filtering -------------------------------------------------------------
  const groupName = (c) =>
    c.project || (c.pelican ? "Pelican Game Servers" : c.manager === "dockerman" ? "Unraid Templates" : "Standalone");
  const matches = (c) => {
    if (!inView(c)) return false;
    if (source !== "all" && c.origin !== source) return false;
    if (filter === "running" && c.state !== "running") return false;
    if (filter === "stopped" && c.state === "running") return false;
    if (!query) return true;
    return [c.name, c.project, c.image, c.service, pelSrv(c)?.name].some((v) => v && v.toLowerCase().includes(query));
  };
  // sorting (column headers): containers inside each stack, and stacks by the same
  // measure over their containers (sum for CPU / memory / restarts, best for the rest).
  // Live CPU / memory order is taken when the list is drawn (it does not jump each second).
  const STATE_RANK = { running: 3, paused: 2, restarting: 1 };
  const sortVal = {
    name: (c) => c.name.toLowerCase(),
    state: (c) => (STATE_RANK[c.state] || 0) * 10 + (c.health === "unhealthy" ? -5 : c.health === "healthy" ? 1 : 0),
    restarts: (c) => c.restarts || 0,
    cpu: (c) => stats.get(c.id)?.cpu || 0,
    mem: (c) => stats.get(c.id)?.used || 0,
    read: (c) => ioRate.get(c.id)?.r || 0,
    write: (c) => ioRate.get(c.id)?.w || 0,
    net: (c) => c.networks.length,
    up: (c) => (c.state === "running" && c.startedAt ? Date.parse(c.startedAt) : 0),
    upd: (c) => (kSvc(c)?.update || c.update === "false" ? 2 : pinned(c) ? 0 : 1),
  };
  const SUMMED = new Set(["cpu", "mem", "restarts", "read", "write"]);
  const groupVal = (key, list, name) => {
    if (key === "name") return name.toLowerCase();
    const vals = list.map(sortVal[key]);
    if (SUMMED.has(key)) return vals.reduce((a, b) => a + b, 0);
    if (typeof vals[0] === "string") return vals.sort()[0];
    return key === "up" ? Math.min(...vals.map((v) => v || Infinity)) : Math.max(...vals);
  };
  const cmp = (a, b) => (typeof a === "string" ? a.localeCompare(b) : a - b);
  const groups = () => {
    const map = new Map();
    for (const c of data.containers) {
      if (!inView(c)) continue;
      const g = groupName(c);
      if (!map.has(g)) map.set(g, []);
      map.get(g).push(c);
    }
    const key = sortVal[sort.key] ? sort.key : "name";
    const dir = sort.dir === "desc" ? -1 : 1;
    // uptime: "longest running first" reads as ascending start time
    for (const list of map.values()) list.sort((a, b) => dir * cmp(sortVal[key](a), sortVal[key](b)) || a.name.localeCompare(b.name));
    return [...map.entries()].sort((a, b) => dir * cmp(groupVal(key, a[1], a[0]), groupVal(key, b[1], b[0])) || a[0].localeCompare(b[0]));
  };

  // ---- source (who manages the stack): icon on the stack row ----------------------------
  // same ?v= as this script (the plugin's build): a changed logo isn't served from cache
  // Komodo / Pelican: the logo chosen in the settings (none is bundled), else an icon. The
  // logo endpoint answers 404 when it has none: that <img> becomes the icon, and later
  // redraws use the icon without asking again
  const LOGOS = cfg.logos || {};
  document.addEventListener(
    "error",
    (e) => {
      const img = e.target;
      const s = img instanceof HTMLImageElement && img.dataset.logo ? SOURCES[img.dataset.logo] : null;
      if (!s) return;
      s.img = null;
      img.closest(".cui-dk-more-logo")?.classList.remove("cui-dk-more-logo");
      const i = document.createElement("i");
      i.className = `fa ${s.fa}`;
      img.replaceWith(i);
    },
    true,
  );
  // order of the source buttons: Unraid's own templates first, then the managers added to it,
  // and containers nothing manages last
  const SOURCES = {
    unraid: { short: "Unraid", title: "Unraid Templates", img: "/favicon.svg" },
    compose: { short: "Compose", title: "Unraid Compose Manager", fa: "fa-cubes" },
    komodo: { short: "Komodo", title: "Komodo Stack", img: LOGOS.komodo || null, fa: "fa-cogs" },
    pelican: { short: "Pelican", title: "Pelican Game Servers (Wings)", img: LOGOS.pelican || null, fa: "fa-gamepad" },
    cli: { short: "CLI", title: "Docker Compose (Outside Any Manager)", fa: "fa-terminal" },
    docker: { short: "Docker", title: "Plain Docker Container", fa: "fa-docker" },
  };
  const sourceOf = (list) => {
    const n = {};
    for (const c of list) n[c.origin] = (n[c.origin] || 0) + 1;
    return Object.entries(n).sort((a, b) => b[1] - a[1])[0]?.[0];
  };
  const sourceIcon = (origin) => {
    const s = SOURCES[origin];
    if (!s) return "";
    const inner = s.img ? `<img src="${esc(s.img)}" alt=""${s.fa ? ` data-logo="${origin}"` : ""}>` : `<i class="fa ${s.fa}"></i>`;
    return `<span class="cui-dk-src cui-dk-src-${origin}" title="${s.title}">${inner}</span>`;
  };

  // the old-school broken image, our own pixel drawing (16 x 16 cells): a page with a folded
  // corner and a torn-off corner, a green and a blue square, a pink triangle
  const BROKEN_IMAGE =
    '<svg viewBox="0 0 16 16" width="22" height="22" shape-rendering="crispEdges" aria-hidden="true">' +
    '<path fill="#c9c9d2" d="M2 2h8v12h-8zM10 5h4v5h-4zM10 10h3v1h-3zM10 11h2v1h-2zM10 12h1v1h-1z"/>' +
    '<path fill="#9b9b9b" d="M10 2h1v3h-1zM11 3h1v2h-1zM12 4h1v1h-1z"/>' +
    '<path fill="#ffffff" d="M11 2h1v1h-1zM12 3h1v1h-1zM13 4h1v1h-1z"/>' +
    '<path fill="#000000" d="M1 1h1v14h-1zM2 1h9v1h-9zM11 1h1v1h-1zM12 2h1v1h-1zM13 3h1v1h-1zM14 4h1v7h-1zM13 10h1v1h-1zM12 11h1v1h-1zM11 12h1v1h-1zM10 13h1v1h-1zM2 14h8v1h-8zM12 13h3v1h-3zM14 12h1v1h-1zM11 15h4v1h-4z"/>' +
    '<path fill="#c9c9d2" d="M11 14h3v1h-3zM13 12h1v1h-1z"/>' +
    '<path fill="#1f9a2e" d="M4 3h3v3h-3z"/>' +
    '<path fill="#7be37b" d="M5 4h1v1h-1z"/>' +
    '<path fill="#000000" d="M7 4h1v3h-1zM5 6h2v1h-2z"/>' +
    '<path fill="#1f5fe0" d="M9 6h3v3h-3z"/>' +
    '<path fill="#62e3ff" d="M10 7h1v1h-1z"/>' +
    '<path fill="#0b2f8a" d="M12 7h1v2h-1zM10 9h3v1h-3z"/>' +
    '<path fill="#ff4fd8" d="M3 9h1v4h-1zM4 11h1v2h-1zM5 12h1v1h-1z"/>' +
    '<path fill="#ff6a00" d="M3 8h1v1h-1zM4 9h1v2h-1zM5 11h1v1h-1zM6 12h1v1h-1z"/>' +
    '<path fill="#000000" d="M3 13h4v1h-4z"/>' +
    "</svg>";

  // container icon: an image, or a Font Awesome symbol when none was found ("fa:<glyph>")
  const iconHtml = (c) => {
    // refused (too big, not an image ...): the classic broken image, the reason on hover
    if (c.icon === "blocked") {
      return `<span class="cui-dk-icon cui-dk-icon-broken" title="${esc(c.iconNote || "Icon blocked.")}" role="img" aria-label="${esc(c.iconNote || "Icon blocked.")}">${BROKEN_IMAGE}</span>`;
    }
    const fa = /^fa:([a-z0-9-]+)$/.exec(c.icon || "");
    return fa
      ? `<i class="fa fa-${fa[1]} cui-dk-icon cui-dk-icon-fa" aria-hidden="true"></i>`
      : `<img class="cui-dk-icon" src="${esc(c.icon)}" alt="" loading="lazy">`;
  };

  // ---- render -----------------------------------------------------------------------------
  function render() {
    if (!data) return;
    const rows = [];
    let shown = 0;
    for (const [name, list] of groups()) {
      const visible = list.filter(matches);
      if (!visible.length) continue;
      shown += visible.length;
      const running = list.filter((c) => c.state === "running").length;
      const tone = running === list.length ? "ok" : running ? "warn" : "off";
      const open = !collapsed.has(name) || query; // a search opens every matching stack
      const gid = `g:${name}`;
      rows.push(
        `<tr class="cui-dk-group${open ? " open" : ""}" data-group="${esc(name)}">` +
          `<td class="cui-dk-c-name">${CHEV}` +
          `<span class="cui-dk-dot cui-dk-${tone}"></span><strong>${esc(name)}</strong>` +
          `<span class="cui-dk-badge">${running}/${list.length}</span></td>` +
          `<td class="cui-dk-c-state">${busyGroup.has(name) ? `<i class="fa fa-circle-o-notch fa-spin cui-dk-spin"></i>${esc(busyGroup.get(name))}` : running ? `${running} Running` : "Stopped"}</td><td class="cui-dk-c-rs"></td>` +
          `<td class="cui-dk-c-cpu">${running ? meter("cui-dk-cpu", gid) : ""}</td>` +
          `<td class="cui-dk-c-mem">${running ? meter("cui-dk-mem", `${gid}:m`) : ""}</td>` +
          `<td class="cui-dk-c-read">${running ? meter("cui-dk-read", `${gid}:r`) : ""}</td>` +
          `<td class="cui-dk-c-write">${running ? meter("cui-dk-write", `${gid}:w`) : ""}</td>` +
          `<td colspan="2"></td><td class="cui-dk-c-upd">${groupUpdateCell(name)}</td>` +
          `<td class="cui-dk-c-act">${more("group", "Stack Actions", sourceOf(list), busyGroup.get(name) || busy.get(list.find((c) => busy.has(c.id))?.id))}</td></tr>`,
      );
      if (!open) continue;
      for (const c of visible) {
        const [tone2, label] = stateLabel(c);
        // Pelican game servers: the panel's server name (the container is named by UUID)
        const pel = c.origin === "pelican" ? pelSrv(c) : null;
        const shown = pel ? `${esc(pel.name)} <span class="cui-dk-muted cui-dk-uuid">${esc(c.name.slice(0, 8))}</span>` : esc(c.name);
        const nameHtml = c.url ? `<a href="${esc(c.url)}" target="_blank" rel="noopener">${shown}</a>` : shown;
        rows.push(
          `<tr class="cui-dk-row${busy.has(c.id) ? " cui-dk-busy" : ""}${expanded.has(c.id) ? " cui-dk-open" : ""}" data-id="${esc(c.id)}">` +
            `<td class="cui-dk-c-name">${iconHtml(c)}` +
            `<span class="cui-dk-name">${nameHtml}</span></td>` +
            `<td class="cui-dk-c-state">${busy.has(c.id) ? `<i class="fa fa-circle-o-notch fa-spin cui-dk-spin"></i>${esc(busy.get(c.id))}` : `<span class="cui-dk-state cui-dk-${tone2}" title="${label} · click for details" data-detail="1"><span class="cui-dk-dot"></span><span class="cui-dk-state-t">${label}</span></span>`}</td>` +
            `<td class="cui-dk-c-rs">${c.restarts ? `<span class="cui-dk-restarts">${c.restarts}</span>` : `<span class="cui-dk-muted">0</span>`}</td>` +
            `<td class="cui-dk-c-cpu">${c.state === "running" ? meter("cui-dk-cpu", c.id) : "–"}</td>` +
            `<td class="cui-dk-c-mem">${c.state === "running" ? meter("cui-dk-mem", `${c.id}:m`) : "–"}</td>` +
            `<td class="cui-dk-c-read">${c.state === "running" ? meter("cui-dk-read", `${c.id}:r`) : "–"}</td>` +
            `<td class="cui-dk-c-write">${c.state === "running" ? meter("cui-dk-write", `${c.id}:w`) : "–"}</td>` +
            `<td class="cui-dk-c-net">${netButton(c)}</td>` +
            `<td class="cui-dk-c-up">${uptime(c)}</td>` +
            `<td class="cui-dk-c-upd">${updateCell(c)}</td>` +
            `<td class="cui-dk-c-act">${more("row", "Container Actions", c.origin, busy.get(c.id))}</td></tr>`,
        );
        if (expanded.has(c.id))
          rows.push(`<tr class="cui-dk-detail" data-for="${esc(c.id)}"><td colspan="11">${detailHtml(c)}</td></tr>`);
      }
    }
    // an editor being typed in keeps its focus, cursor and scroll across the refresh
    const ae = document.activeElement?.classList?.contains("cui-dk-editor") ? document.activeElement : null;
    const keep = ae && { for: ae.closest("tr")?.dataset.for, s: ae.selectionStart, e: ae.selectionEnd, top: ae.scrollTop };
    body.innerHTML = rows.length ? rows.join("") : `<tr><td colspan="11" class="cui-dk-empty">No containers match.</td></tr>`;
    mountEditors();
    if (keep?.for) {
      const ta = body.querySelector(`tr.cui-dk-detail[data-for="${CSS.escape(keep.for)}"] .cui-dk-editor`);
      if (ta) {
        ta.focus({ preventScroll: true });
        ta.setSelectionRange(keep.s, keep.e);
        ta.scrollTop = keep.top;
      }
    }
    cacheMeters();
    paintStats();
    paintIo();
    fitStates();
    if (typeof markActive === "function") markActive();
    for (const id of expanded) if (tabOf.get(id) === "logs" && typeof paintLogs === "function") paintLogs(id, true);
    const alerts = data.containers.filter(inView).map((c) => [c, attention(c)]).filter(([, a]) => a);
    paintHiddenButton();
    const bar = $("cui-dk-attention");
    bar.hidden = !alerts.length;
    bar.innerHTML = alerts.length
      ? `<i class="fa fa-exclamation-triangle"></i><strong>${alerts.length} need${alerts.length > 1 ? "" : "s"} attention</strong>` +
        alerts.map(([c, a]) => `<button type="button" class="cui-dk-alert" data-go="${esc(c.id)}"><b>${esc(c.name)}</b> ${esc(a)}</button>`).join("")
      : "";
    // totals: every container, hidden ones included (hiding only takes rows off the list);
    // "Shown" only when a filter or search narrows the list, never because of hidden ones
    const total = data.containers.length;
    const run = data.containers.filter((c) => c.state === "running").length;
    const inViewTotal = data.containers.filter(inView).length;
    $("cui-dk-counts").textContent = `${run} Running · ${total - run} Stopped${shown !== inViewTotal ? ` · ${shown} Shown` : ""}`;
  }

  // State pills: when the widest one doesn't fit its column, every pill shows only its
  // tinted capsule + dot (label in the tooltip), so the column stays even. Checked after
  // each render and when the table is resized (one measurement pass, no container query).
  const table = body.closest("table");
  function fitStates() {
    // Updates: "Up To Date" shows only its check mark when it doesn't fit (title keeps it)
    table.classList.remove("cui-dk-compact-upd");
    for (const t of body.querySelectorAll(".cui-dk-upd-t")) {
      const td = t.closest("td");
      if (td.scrollWidth > td.clientWidth + 1) {
        table.classList.add("cui-dk-compact-upd");
        break;
      }
    }
    table.classList.remove("cui-dk-compact-state");
    const pills = body.querySelectorAll(".cui-dk-state");
    if (!pills.length) return;
    const td = pills[0].parentElement;
    const cs = getComputedStyle(td);
    const room = td.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    let widest = 0;
    for (const p of pills) widest = Math.max(widest, p.offsetWidth);
    if (widest > room) table.classList.add("cui-dk-compact-state");
  }
  let fitTimer;
  new ResizeObserver(() => {
    clearTimeout(fitTimer);
    fitTimer = setTimeout(fitStates, 100);
  }).observe(table);

  // meters by id, refreshed after each render (live updates touch only these nodes)
  let fills = new Map();
  let texts = new Map();
  function cacheMeters() {
    fills = new Map([...body.querySelectorAll("[data-fill]")].map((e) => [e.dataset.fill, e]));
    texts = new Map([...body.querySelectorAll("[data-text]")].map((e) => [e.dataset.text, e]));
  }
  const setMeter = (key, width, text) => {
    const f = fills.get(key);
    const t = texts.get(key);
    if (f) {
      f.style.width = width;
      // a zero value draws no fill (themes may give the fill a minimum width)
      f.style.visibility = parseFloat(width) > 0 ? "" : "hidden";
    }
    if (t && t.textContent !== text) t.textContent = text;
  };

  // Memory fills are relative: the heaviest running container fills its bar (stack rows:
  // the heaviest stack), so differences are visible; the text keeps the real amount.
  // (Against the server's RAM almost every bar was a dot: 668 MiB = 0.5% of 125 GiB.)
  // CPU stays a share of the whole server, like Unraid's own Docker page.
  // ---- table Disk Read / Disk Write meters: every running container's cgroup counters in
  // one request every 3 s while the tab is on screen; rates from the difference. Log scale
  // (1 KB/s = empty, 1 MB/s = half, 1 GB/s = full): container rates span 6 orders of
  // magnitude, a linear bar would show only the busiest one.
  const ioRate = new Map(); // id -> {r, w} bytes per second
  let ioPrev = null;
  const ioWidth = (b) => pct(b > 1000 ? Math.min(100, (Math.log10(b / 1000) / 6) * 100) : 0);
  async function pollIoAll() {
    try {
      const r = await fetch(`${cfg.api}?action=io_all`, { credentials: "same-origin" });
      if (!r.ok) return;
      const j = await r.json();
      if (ioPrev) {
        const dt = Math.max(0.2, j.ts - ioPrev.ts);
        ioRate.clear();
        for (const [id, [rb, wb]] of Object.entries(j.io)) {
          const p = ioPrev.io[id];
          if (p) ioRate.set(id, { r: Math.max(0, (rb - p[0]) / dt), w: Math.max(0, (wb - p[1]) / dt) });
        }
      }
      ioPrev = j;
      paintIo();
    } catch {}
  }
  function paintIo() {
    if (!data || !ioPrev) return;
    const sums = new Map();
    for (const c of data.containers) {
      if (c.state !== "running" || !inView(c)) continue;
      const io = ioRate.get(c.id);
      const r = io?.r || 0;
      const w = io?.w || 0;
      setMeter(`${c.id}:r`, ioWidth(r), io ? fmtRate(r) : "–");
      setMeter(`${c.id}:w`, ioWidth(w), io ? fmtRate(w) : "–");
      const g = groupName(c);
      const sum = sums.get(g) || { r: 0, w: 0, any: false };
      sum.r += r;
      sum.w += w;
      sum.any ||= !!io;
      sums.set(g, sum);
    }
    for (const [g, s] of sums) {
      setMeter(`g:${g}:r`, ioWidth(s.r), s.any ? fmtRate(s.r) : "–");
      setMeter(`g:${g}:w`, ioWidth(s.w), s.any ? fmtRate(s.w) : "–");
    }
  }

  function paintStats() {
    if (!data) return;
    const sums = new Map();
    let maxUsed = 0;
    for (const c of data.containers) {
      const s = stats.get(c.id);
      if (!s || !inView(c)) continue;
      maxUsed = Math.max(maxUsed, s.used);
      const g = groupName(c);
      const sum = sums.get(g) || { cpu: 0, used: 0 };
      sum.cpu += s.cpu;
      sum.used += s.used;
      sums.set(g, sum);
    }
    const maxGroup = Math.max(1, ...[...sums.values()].map((g) => g.used));
    // a container with its own memory limit (limit below the server's RAM) fills against
    // that limit instead (Pelican servers: 10.6 of 15.75 GiB = 67%)
    const hostMem = host?.memTotal || 0;
    for (const c of data.containers) {
      const s = stats.get(c.id);
      if (!s) continue;
      setMeter(c.id, pct(s.cpu), pct(s.cpu));
      const limited = hostMem && s.limit && s.limit < hostMem * 0.98;
      setMeter(`${c.id}:m`, pct((s.used / (limited ? s.limit : maxUsed || 1)) * 100), fmtBytes(s.used));
      const t = texts.get(`${c.id}:m`);
      const title = limited ? `${fmtBytes(s.used)} of its ${fmtBytes(s.limit)} limit` : `${fmtBytes(s.used)} (no limit)`;
      if (t && t.parentElement.title !== title) t.parentElement.title = title;
    }
    for (const [g, s] of sums) {
      setMeter(`g:${g}`, pct(s.cpu), pct(s.cpu));
      setMeter(`g:${g}:m`, pct((s.used / maxGroup) * 100), fmtBytes(s.used));
    }
  }

  function paintHost() {
    if (!host) return;
    ncpu = host.ncpu || 1;
    $("cui-dk-host-cpu").style.width = pct(host.cpu);
    $("cui-dk-host-cpu").style.visibility = host.cpu > 0 ? "" : "hidden";
    $("cui-dk-host-cpu-t").textContent = pct(host.cpu);
    $("cui-dk-host-mem").style.visibility = "";
    const used = host.memTotal - host.memAvail;
    $("cui-dk-host-mem").style.width = pct((used / host.memTotal) * 100);
    $("cui-dk-host-mem-t").textContent = `${fmtBytes(used)} / ${fmtBytes(host.memTotal)}`;
    // Docker's own usage (images + build cache + containers + volumes), fill against the
    // size of the filesystem holding it; the breakdown and the pool's free space in the tooltip
    const d = host.docker;
    const disk = $("cui-dk-host-disk");
    if (d) {
      const used = d.images + d.build + d.containers + d.volumes;
      disk.style.width = pct((used / (host.diskSize || 1)) * 100);
      disk.style.visibility = "";
      $("cui-dk-host-disk-t").textContent = fmtBytes(used);
      disk.parentElement.title =
        `Images ${fmtBytes(d.images)} · Build cache ${fmtBytes(d.build)} · Containers ${fmtBytes(d.containers)} · Volumes ${fmtBytes(d.volumes)}\n` +
        `Pool: ${fmtBytes(host.diskSize - host.diskFree)} used of ${fmtBytes(host.diskSize)} (${fmtBytes(host.diskFree)} free)`;
    }
  }

  // ---- data -------------------------------------------------------------------------------
  async function load(force = false) {
    try {
      const r = await fetch(`${cfg.api}?action=list`, { credentials: "same-origin" });
      if (!r.ok) throw new Error(r.status);
      const json = await r.json();
      host = json.host;
      paintHost();
      const key = JSON.stringify(json.containers);
      if (force || key !== dataKey) {
        dataKey = key;
        data = json;
        paintSources();
        render();
      }
    } catch (e) {
      if (!data) body.innerHTML = `<tr><td colspan="11" class="cui-dk-empty">Could not load containers (${esc(e.message)}).</td></tr>`;
    }
  }

  setInterval(() => {
    for (const [id, st] of stats) {
      let h = hist.get(id);
      if (!h) hist.set(id, (h = { cpu: [], mem: [] }));
      h.cpu.push(st.cpu);
      h.mem.push(st.used);
      if (h.cpu.length > HIST_MAX) {
        h.cpu.shift();
        h.mem.shift();
      }
    }
    if (!data || !shown()) return;
    for (const id of expanded) {
      if ((tabOf.get(id) || "overview") !== "overview") continue;
      const card = body.querySelector(`[data-res="${CSS.escape(id)}"]`);
      const c = byId(id);
      if (card && c) card.outerHTML = resCard(c);
    }
  }, HIST_EVERY);

  function subscribe() {
    if (typeof NchanSubscriber !== "function") return;
    const sub = new NchanSubscriber("/sub/dockerload", { subscriber: "websocket" });
    sub.on("message", (msg) => {
      for (const row of msg.split("\n")) {
        const [id, cpu, mem] = row.split(";");
        if (!id || !mem) continue;
        const [used, limit] = mem.split("/");
        stats.set(id, { cpu: parseFloat(cpu) / ncpu || 0, used: toBytes(used), limit: toBytes(limit) });
      }
      if (shown()) paintStats();
    });
    sub.start();
  }

  // ---- controls ---------------------------------------------------------------------------
  // a click on a container row's empty space or plain text opens / closes its details
  // (links, buttons, the state pill keep their own action; selecting text doesn't count)
  body.addEventListener("click", (e) => {
    const tr = e.target.closest("tr.cui-dk-row");
    if (!tr || e.target.closest("a, button, input, [data-detail], [data-net]")) return;
    if (String(window.getSelection?.() || "")) return;
    toggleDetail(tr.dataset.id);
  });

  body.addEventListener("click", (e) => {
    const g = e.target.closest("tr.cui-dk-group");
    if (!g || e.target.closest("a, button")) return;
    const name = g.dataset.group;
    if (collapsed.has(name)) collapsed.delete(name);
    else collapsed.add(name);
    store.set(LS_COLLAPSED, [...collapsed]);
    render();
  });

  // cropped cells (ellipsis) show their full text as a tooltip: measured on hover only,
  // for the hovered cell. Cells with their own title (image: full reference) keep it.
  body.addEventListener("mouseover", (e) => {
    const td = e.target.closest("td");
    if (!td || td.dataset.ownTitle) return;
    if (td.title && !td.dataset.autoTitle) {
      td.dataset.ownTitle = "1";
      return;
    }
    const cropped = td.scrollWidth > td.clientWidth + 1;
    const text = td.textContent.replace(/\s+/g, " ").trim();
    if (cropped && text) {
      td.title = text;
      td.dataset.autoTitle = "1";
    } else if (td.dataset.autoTitle) {
      td.removeAttribute("title");
      delete td.dataset.autoTitle;
    }
  });

  // attention items: open the container's detail row (its stack too) and scroll to it
  $("cui-dk-attention").addEventListener("click", (e) => {
    const b = e.target.closest("[data-go]");
    if (!b) return;
    const c = byId(b.dataset.go);
    if (!c) return;
    collapsed.delete(groupName(c));
    if (source !== "all" && c.origin !== source) setSource("all");
    if (filter !== "all" && !matches(c)) setFilter("all");
    if (!expanded.has(c.id)) toggleNet(c.id, "overview");
    else render();
    body.querySelector(`tr[data-id="${CSS.escape(c.id)}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  });

  let searchTimer;
  $("cui-dk-search").addEventListener("input", (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      query = e.target.value.trim().toLowerCase();
      render();
    }, 120);
  });

  // column headers sort (click again to reverse); the choice is remembered
  const SORT_COLS = { name: "name", state: "state", rs: "restarts", cpu: "cpu", mem: "mem", read: "read", write: "write", net: "net", up: "up", upd: "upd" };
  const heads = [...document.querySelectorAll(".cui-dk-table thead th")].filter((th) => SORT_COLS[th.className.replace(/.*cui-dk-c-(\w+).*/, "$1")]);
  function paintSort() {
    for (const th of heads) {
      const k = SORT_COLS[th.className.replace(/.*cui-dk-c-(\w+).*/, "$1")];
      th.classList.add("cui-dk-sortable");
      th.classList.toggle("cui-dk-sorted", sort.key === k);
      th.dataset.dir = sort.key === k ? sort.dir : "";
      th.setAttribute("aria-sort", sort.key === k ? (sort.dir === "asc" ? "ascending" : "descending") : "none");
    }
  }
  for (const th of heads) {
    th.addEventListener("click", () => {
      const k = SORT_COLS[th.className.replace(/.*cui-dk-c-(\w+).*/, "$1")];
      // numbers start with the biggest, names A to Z
      const first = k === "name" ? "asc" : "desc";
      sort = sort.key === k ? { key: k, dir: sort.dir === "asc" ? "desc" : "asc" } : { key: k, dir: k === "up" ? "asc" : first };
      store.set("cui-dk-sort", sort);
      paintSort();
      render();
    });
  }
  paintSort();

  const filterButtons = document.querySelectorAll(".cui-dk-filter button");
  const setFilter = (f) => {
    filter = f;
    store.set(LS_FILTER, f);
    for (const b of filterButtons) b.classList.toggle("active", b.dataset.filter === f);
    render();
  };
  for (const b of filterButtons) b.addEventListener("click", () => setFilter(b.dataset.filter));
  setFilter(filter);

  // toolbar too wide for its row: labels give way first (source and Collapse buttons show
  // their icons only; the names stay as tooltips), then the bar wraps onto more lines.
  // Measured, not a fixed breakpoint: the source buttons depend on what this server runs.
  function fitToolbar(tb) {
    if (!tb) return;
    tb.classList.remove("cui-dk-compact", "cui-dk-wrap");
    const over = () => tb.scrollWidth > tb.clientWidth + 1;
    if (over()) tb.classList.add("cui-dk-compact");
    if (over()) tb.classList.add("cui-dk-wrap");
    // the theme sizes the corner radius from the bar's height (taller when wrapped)
    tb.style.setProperty("--cui-dk-tb-h", `${tb.offsetHeight}px`);
  }
  function watchToolbar(tb) {
    if (!tb || !window.ResizeObserver) return;
    let w = -1;
    new ResizeObserver(() => {
      if (tb.clientWidth === w) return; // own height changes (wrapping) are not a reason
      w = tb.clientWidth;
      fitToolbar(tb);
    }).observe(tb);
    document.fonts?.ready.then(() => fitToolbar(tb)); // labels measured in the final font
  }
  const toolbar = document.querySelector("#cui-dk .cui-dk-toolbar");
  watchToolbar(toolbar);

  // source filter (All / Komodo / Compose / Pelican / Unraid ...): one button per source
  // present on this server, rebuilt only when that set changes
  const srcBox = $("cui-dk-srcfilter");
  let srcKey = "";
  function paintSources() {
    if (!srcBox || !data) return;
    const present = Object.keys(SOURCES).filter((k) => data.containers.some((c) => inView(c) && c.origin === k));
    if (source !== "all" && !present.includes(source)) {
      source = "all";
      store.set(LS_SOURCE, source);
    }
    const key = `${present.join()}|${source}`;
    if (key === srcKey) return;
    srcKey = key;
    srcBox.hidden = present.length < 2;
    srcBox.innerHTML =
      `<button type="button" data-source="all"${source === "all" ? ' class="active"' : ""}>All</button>` +
      present
        .map((k) => `<button type="button" data-source="${k}" title="${SOURCES[k].title}"${source === k ? ' class="active"' : ""}>${sourceIcon(k)}<span class="cui-dk-lbl">${SOURCES[k].short}</span></button>`)
        .join("");
    fitToolbar(toolbar); // the set of buttons changed: measure again
  }
  const setSource = (k) => {
    source = k;
    store.set(LS_SOURCE, k);
    paintSources();
    render();
  };
  srcBox?.addEventListener("click", (e) => {
    const b = e.target.closest("[data-source]");
    if (b) setSource(b.dataset.source);
  });

  $("cui-dk-toggle-all").addEventListener("click", (e) => {
    if (!data) return;
    const names = groups().map(([n]) => n);
    const allClosed = names.every((n) => collapsed.has(n));
    collapsed.clear();
    if (!allClosed) for (const n of names) collapsed.add(n);
    store.set(LS_COLLAPSED, [...collapsed]);
    const btn = e.currentTarget;
    const label = allClosed ? "Collapse All Stacks" : "Expand All Stacks";
    btn.title = label;
    btn.setAttribute("aria-label", label);
    btn.querySelector("i").className = `fa ${allClosed ? "fa-compress" : "fa-expand"}`;
    render();
  });

  // Show Hidden (eye icon, left of Collapse All): one setting for this view and the Networks
  // view. While hidden containers are hidden and one of them needs attention, the icon turns
  // the warning colour (its name stays out of the attention bar).
  const hiddenBtn = document.querySelector("#cui-dk .cui-dk-hidden-btn");
  function paintHiddenButton() {
    if (!hiddenBtn || !data) return;
    const alert = !showHidden && data.containers.some((c) => c.hidden && attention(c));
    const label = showHidden ? "Hide Hidden Containers" : alert ? "Show Hidden Containers (One Needs Attention)" : "Show Hidden Containers";
    hiddenBtn.classList.toggle("cui-dk-hidden-alert", alert);
    hiddenBtn.setAttribute("aria-pressed", String(showHidden));
    if (hiddenBtn.title !== label) {
      hiddenBtn.title = label;
      hiddenBtn.setAttribute("aria-label", label);
    }
    hiddenBtn.querySelector("i").className = `fa ${showHidden ? "fa-eye" : "fa-eye-slash"}`;
  }
  hiddenBtn?.addEventListener("click", () => {
    store.set(LS_SHOW_HIDDEN, !showHidden);
    document.dispatchEvent(new CustomEvent("cui-show-hidden", { detail: !showHidden }));
  });
  document.addEventListener("cui-show-hidden", (e) => {
    showHidden = e.detail === true;
    paintSources();
    render();
  });


  // ---- actions -------------------------------------------------------------------------
  // start / stop / restart / pause / resume go through Unraid's own endpoint (what its
  // Docker page uses: CSRF-checked, Tailscale/host checks included); console, logs, edit
  // and update open Unraid's own windows (its Docker page script is loaded on this page).
  const EVENTS = "/plugins/dynamix.docker.manager/include/Events.php";
  const VERB = { start: "starting…", stop: "stopping…", restart: "restarting…", pause: "pausing…", resume: "resuming…" };
  const byId = (id) => data?.containers.find((c) => c.id === id);

  async function control(action, ids) {
    for (const id of ids) busy.set(id, VERB[action] || "working…");
    render();
    for (const id of ids) {
      try {
        const body = new URLSearchParams({ action, container: id, csrf_token: window.csrf_token || "" });
        const r = await fetch(EVENTS, { method: "POST", body, credentials: "same-origin" });
        const j = await r.json().catch(() => ({}));
        if (j.error || (j.success !== undefined && j.success !== true && j.success !== 1)) {
          const msg = j.error || j.success;
          if (typeof swal === "function") swal({ title: byId(id)?.name || id, text: String(msg), type: "error" });
        }
      } catch (e) {
        console.warn("Custom UI docker", action, id, e);
      }
      busy.delete(id);
    }
    await load(true);
  }

  // stack / service actions through Komodo: the server starts it, then its progress is
  // followed (Komodo runs it in the background) until done; errors show Komodo's message
  const KVERB = { deploy: "deploying…", pull: "pulling…", restart: "restarting…", stop: "stopping…", start: "starting…" };
  const KDONE = { deploy: "Deployed", pull: "Pulled", restart: "Restarted", stop: "Stopped", start: "Started" };
  async function komodo(op, project, services, ids) {
    const verb = KVERB[op] || "working…";
    for (const id of ids) busy.set(id, verb);
    busyGroup.set(project, services.length ? `${verb} (${services.join(", ")})` : verb);
    render();
    const started = Date.now();
    const what = services.length ? `${project} › ${services.join(", ")}` : project;
    let ok = false;
    const fail = (msg) => {
      toast(`${what}: failed`, "bad");
      if (typeof swal === "function") swal({ title: `Komodo: ${project}`, text: String(msg), type: "error" });
    };
    try {
      const body = new URLSearchParams({ action: "komodo", op, project, csrf_token: window.csrf_token || "" });
      for (const s of services) body.append("services[]", s);
      const r = await fetch(cfg.api, { method: "POST", body, credentials: "same-origin" });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || j.error) {
        fail(r.status === 403 ? "The Komodo API key may not run actions on stacks (it needs Execute permission)." : j.error || r.status);
      } else if (j.update) {
        for (let i = 0; i < 400; i++) {
          await new Promise((res) => setTimeout(res, 1500));
          const u = await fetch(`${cfg.api}?action=komodo_update&id=${encodeURIComponent(j.update)}`, { credentials: "same-origin" })
            .then((x) => x.json())
            .catch(() => ({}));
          if (u.status === "Complete") {
            if (!u.success) fail(u.error || "failed");
            else ok = true;
            break;
          }
        }
      }
    } catch (e) {
      fail(e.message);
    }
    // keep the spinner up at least a moment: a 1 s pull would otherwise only flicker
    const left = 900 - (Date.now() - started);
    if (left > 0) await new Promise((res) => setTimeout(res, left));
    for (const id of ids) busy.delete(id);
    busyGroup.delete(project);
    if (ok) toast(`${what}: ${(KDONE[op] || "done").toLowerCase()}`, "ok");
    await load(true);
  }

  // small notice in the corner (above the footer): what finished, so a quick action is
  // not silent. One at a time, fades after a few seconds; click to dismiss.
  let toastEl = null;
  let toastTimer;
  function toast(text, tone = "ok") {
    toastEl?.remove();
    clearTimeout(toastTimer);
    toastEl = document.createElement("div");
    toastEl.className = `cui-dk-toast cui-dk-${tone}`;
    toastEl.setAttribute("role", "status");
    toastEl.innerHTML = `<i class="fa fa-${tone === "ok" ? "check-circle" : "times-circle"}"></i>${esc(text)}`;
    toastEl.addEventListener("click", () => toastEl?.remove());
    document.body.append(toastEl);
    toastTimer = setTimeout(() => {
      toastEl?.classList.add("cui-dk-toast-out");
      setTimeout(() => toastEl?.remove(), 400);
    }, 4000);
  }
  const groupIds = (name) => data.containers.filter((c) => groupName(c) === name).map((c) => c.id);
  const kAsk = (op, project, services, ids, title, text, ok) => confirmThen(title, text, ok, () => komodo(op, project, services, ids));

  const confirmThen = (title, text, ok, fn) => {
    if (typeof swal === "function") {
      swal({ title, text, type: "warning", showCancelButton: true, confirmButtonText: ok, cancelButtonText: "Cancel" }, (yes) => yes && fn());
    } else if (window.confirm(`${title}\n${text}`)) fn();
  };

  function rowItems(c) {
    const items = [];
    const term = typeof openTerminal === "function";
    const open = expanded.has(c.id);
    items.push({ icon: open ? "chevron-up" : "chevron-down", text: open ? "Hide Details" : "Details", run: () => toggleDetail(c.id) });
    items.push("-");
    if (c.url) items.push({ icon: "globe", text: "WebUI", run: () => window.open(c.url, "_blank", "noopener") });
    if (c.state === "running" && term) items.push({ icon: "terminal", text: "Console", run: () => openTerminal("docker", c.name, c.shell || "sh") });
    if (term) items.push({ icon: "align-left", text: "Logs", run: () => openTerminal("docker", c.name, ".log") });
    items.push("-");
    if (c.origin === "pelican") return [...items, ...pelicanItems(c)]; // through Pelican (Wings owns them)
    const ks = kSvc(c);
    if (ks) {
      // a Komodo stack's service: start / stop / restart / redeploy through Komodo
      const sv = [c.service];
      if (ks.update) items.push({ icon: "cloud-download", text: "Update", run: () => komodo("deploy", c.project, sv, [c.id]) });
      if (c.state === "running") {
        items.push({ icon: "refresh", text: "Restart", run: () => komodo("restart", c.project, sv, [c.id]) });
        items.push({ icon: "stop", text: "Stop", run: () => komodo("stop", c.project, sv, [c.id]) });
      } else {
        items.push({ icon: "play", text: "Start", run: () => komodo("start", c.project, sv, [c.id]) });
      }
      items.push({ icon: "rocket", text: "Redeploy", run: () => kAsk("deploy", c.project, sv, [c.id], `Redeploy ${c.name}?`, "Komodo recreates this service from its compose file.", "Redeploy") });
      items.push("-");
      items.push({ icon: "external-link", text: "Open In Komodo", run: () => openKomodo(c.project) });
      return items;
    }
    if (c.state === "running") {
      items.push({ icon: "refresh", text: "Restart", run: () => control("restart", [c.id]) });
      items.push({ icon: "pause", text: "Pause", run: () => control("pause", [c.id]) });
      items.push({ icon: "stop", text: "Stop", run: () => control("stop", [c.id]) });
    } else if (c.state === "paused") {
      items.push({ icon: "play", text: "Resume", run: () => control("resume", [c.id]) });
      items.push({ icon: "stop", text: "Stop", run: () => control("stop", [c.id]) });
    } else {
      items.push({ icon: "play", text: "Start", run: () => control("start", [c.id]) });
    }
    items.push("-");
    if (c.template && typeof editContainer === "function") items.push({ icon: "wrench", text: "Edit Template", run: () => editContainer(c.name, c.template) });
    if (c.update === "false" && typeof updateContainer === "function") items.push({ icon: "cloud-download", text: "Update", run: () => updateContainer(c.name) });
    return items;
  }

  const openKomodo = (project) => {
    const k = kStack(project);
    if (k && data.komodo.web) window.open(`${data.komodo.web}/stacks/${k.id}`, "_blank", "noopener");
  };
  function komodoGroupItems(name, k) {
    const ids = groupIds(name);
    const list = data.containers.filter((c) => groupName(c) === name);
    const running = list.some((c) => c.state === "running");
    const ups = kUpdates(name);
    const items = [{ icon: "external-link", text: "Open In Komodo", run: () => openKomodo(name) }, "-"];
    if (ups.length) items.push({ icon: "cloud-download", text: `Update (${ups.length})`, run: () => komodo("deploy", name, ups, ids.filter((id) => ups.includes(byId(id)?.service))) });
    items.push({ icon: "rocket", text: "Redeploy Stack", run: () => kAsk("deploy", name, [], ids, `Redeploy ${name}?`, "Komodo pulls the images and recreates the stack from its compose file.", "Redeploy") });
    items.push({ icon: "cloud-download", text: "Pull Images", run: () => komodo("pull", name, [], ids) });
    items.push("-");
    if (!running || list.some((c) => c.state !== "running")) items.push({ icon: "play", text: "Start Stack", run: () => komodo("start", name, [], ids) });
    if (running) {
      items.push({ icon: "refresh", text: "Restart Stack", run: () => kAsk("restart", name, [], ids, `Restart ${name}?`, "Komodo restarts every service of the stack.", "Restart") });
      items.push({ icon: "stop", text: "Stop Stack", run: () => kAsk("stop", name, [], ids, `Stop ${name}?`, "Komodo stops every service of the stack.", "Stop") });
    }
    return items;
  }

  // Compose Manager stack: its own actions (they open its progress window and confirm
  // where it asks); the plugin's script is loaded on the Docker page with its tab
  function composeGroupItems(name, path) {
    const fn = (f) => typeof window[f] === "function";
    const call = (f) => () => window[f](path);
    const items = [];
    if (fn("ComposeUp")) items.push({ icon: "arrow-up", text: "Compose Up", run: call("ComposeUp") });
    if (fn("UpdateStack")) items.push({ icon: "cloud-download", text: "Update Stack", run: call("UpdateStack") });
    if (fn("ComposePull")) items.push({ icon: "download", text: "Pull Images", run: call("ComposePull") });
    items.push("-");
    if (fn("ComposeRestart")) items.push({ icon: "refresh", text: "Restart Stack", run: call("ComposeRestart") });
    if (fn("ComposeStop")) items.push({ icon: "stop", text: "Stop Stack", run: call("ComposeStop") });
    if (fn("ComposeDown")) items.push({ icon: "arrow-down", text: "Compose Down", run: call("ComposeDown") });
    return items.length > 1 ? items : null; // plugin script missing: generic controls
  }
  // Unraid templates: separate containers, so "All" (not a stack); Update All uses Unraid's
  // own update window for the containers it reports outdated
  function unraidGroupItems(name) {
    const list = data.containers.filter((c) => groupName(c) === name);
    const stopped = list.filter((c) => c.state !== "running").map((c) => c.id);
    const running = list.filter((c) => c.state === "running").map((c) => c.id);
    const outdated = list.filter((c) => c.update === "false" && !pinned(c));
    const items = [];
    if (outdated.length && typeof openDocker === "function")
      items.push({ icon: "cloud-download", text: `Update All (${outdated.length})`, run: () => openDocker(`update_container ${outdated.map((c) => encodeURIComponent(c.name)).join("*")}`, `Updating ${outdated.length} container(s)`, "", "loadlist") }, "-");
    if (stopped.length) items.push({ icon: "play", text: "Start All", run: () => control("start", stopped) });
    if (running.length) {
      items.push({ icon: "refresh", text: "Restart All", run: () => confirmThen(`Restart ${name}?`, `${running.length} running container(s) will restart.`, "Restart", () => control("restart", running)) });
      items.push({ icon: "stop", text: "Stop All", run: () => confirmThen(`Stop ${name}?`, `${running.length} container(s) will stop.`, "Stop", () => control("stop", running)) });
    }
    return items;
  }
  // Pelican game servers: Wings owns their lifecycle; starting / stopping them here would
  // leave the panel out of step, so only a link to the panel
  const openPelican = (path = "") => data.pelican?.web && window.open(data.pelican.web + path, "_blank", "noopener");
  // with a Pelican key: start / stop / restart go through the panel (Wings stays in step)
  async function pelicanPower(c, signal) {
    const verb = { start: "starting…", stop: "stopping…", restart: "restarting…", kill: "killing…" }[signal];
    busy.set(c.id, verb);
    render();
    try {
      const body = new URLSearchParams({ action: "pelican", uuid: c.name, signal, csrf_token: window.csrf_token || "" });
      const r = await fetch(cfg.api, { method: "POST", body, credentials: "same-origin" });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || j.error) throw new Error(j.error || r.status);
      // Wings acts in the background: give it a moment before the list reloads
      await new Promise((res) => setTimeout(res, 2500));
      toast(`${pelSrv(c)?.name || c.name}: ${signal} sent`, "ok");
    } catch (e) {
      toast(`${pelSrv(c)?.name || c.name}: failed`, "bad");
      if (typeof swal === "function") swal({ title: "Pelican", text: String(e.message), type: "error" });
    }
    busy.delete(c.id);
    await load(true);
  }
  function pelicanItems(c) {
    const items = [];
    const s = c && pelSrv(c);
    if (s) {
      if (c.state === "running") {
        items.push({ icon: "refresh", text: "Restart", run: () => pelicanPower(c, "restart") });
        items.push({ icon: "stop", text: "Stop", run: () => confirmThen(`Stop ${s.name}?`, "Players on it are disconnected.", "Stop", () => pelicanPower(c, "stop")) });
      } else items.push({ icon: "play", text: "Start", run: () => pelicanPower(c, "start") });
      items.push("-");
      items.push({ icon: "external-link", text: "Open In Pelican", run: () => openPelican(`/server/${s.identifier}`) });
      return items;
    }
    if (data.pelican?.web) items.push({ icon: "external-link", text: "Open In Pelican", run: () => openPelican() });
    if (!data.pelican?.connected) items.push({ note: "Start, stop and restart these servers in Pelican: Wings manages them. (Add a Pelican API key in Settings → Custom UI to do it from here.)" });
    return items;
  }

  function groupItems(name) {
    const list0 = data.containers.filter((c) => groupName(c) === name);
    const origin = sourceOf(list0);
    const k = kStack(name);
    if (origin === "komodo" && k) return komodoGroupItems(name, k);
    if (origin === "compose" && data.compose?.[name]) {
      const items = composeGroupItems(name, data.compose[name]);
      if (items) return items;
    }
    if (origin === "unraid") return unraidGroupItems(name);
    if (origin === "pelican") return pelicanItems();
    const list = data.containers.filter((c) => groupName(c) === name);
    const stopped = list.filter((c) => c.state !== "running").map((c) => c.id);
    const running = list.filter((c) => c.state === "running").map((c) => c.id);
    const items = [];
    if (stopped.length) items.push({ icon: "play", text: `Start ${stopped.length === list.length ? "Stack" : `Stopped (${stopped.length})`}`, run: () => control("start", stopped) });
    if (running.length) {
      items.push({ icon: "refresh", text: "Restart Stack", run: () => confirmThen(`Restart ${name}?`, `${running.length} running container(s) will restart.`, "Restart", () => control("restart", running)) });
      items.push({ icon: "stop", text: "Stop Stack", run: () => confirmThen(`Stop ${name}?`, `${running.length} container(s) will stop.`, "Stop", () => control("stop", running)) });
    }
    return items;
  }

  // toolbar buttons (rows and stacks)
  function runAct(a, tr) {
    if (tr.dataset.group !== undefined && tr.classList.contains("cui-dk-group")) {
      const name = tr.dataset.group;
      if (a === "kupdate") {
        const ups = kUpdates(name);
        return komodo("deploy", name, ups, groupIds(name).filter((id) => ups.includes(byId(id)?.service)));
      }
      const list = data.containers.filter((c) => groupName(c) === name);
      const running = list.filter((c) => c.state === "running").map((c) => c.id);
      const stopped = list.filter((c) => c.state !== "running").map((c) => c.id);
      if (a === "start") return control("start", stopped);
      if (a === "stop") return confirmThen(`Stop ${name}?`, `${running.length} container(s) will stop.`, "Stop", () => control("stop", running));
      if (a === "restart") return confirmThen(`Restart ${name}?`, `${running.length} running container(s) will restart.`, "Restart", () => control("restart", running));
      return;
    }
    const c = byId(tr.dataset.id);
    if (!c) return;
    if (a === "kupdate") return komodo("deploy", c.project, [c.service], [c.id]);
    if (["start", "stop", "restart", "resume"].includes(a)) return control(a, [c.id]);
    if (a === "console") return openTerminal("docker", c.name, c.shell || "sh");
    if (a === "logs") return openTerminal("docker", c.name, ".log");
    if (a === "webui" && c.url) return window.open(c.url, "_blank", "noopener");
    if (a === "update" && typeof updateContainer === "function") return updateContainer(c.name);
  }

  // one floating menu, positioned under its button; Escape / outside click closes it
  let menuEl = null;
  // the row whose menu is open stays highlighted (also across list refreshes)
  let activeKey = null;
  const markActive = () => {
    for (const tr of body.querySelectorAll("tr.cui-dk-active")) tr.classList.remove("cui-dk-active");
    if (!activeKey) return;
    const tr = [...body.querySelectorAll("tr")].find((r) => (r.dataset.id || r.dataset.group) === activeKey);
    // its row / stack just got busy (an action started): no menu until the action ends
    if (menuEl && tr?.querySelector(".cui-dk-more-busy")) return closeMenu();
    tr?.classList.add("cui-dk-active");
  };
  const closeMenu = () => {
    menuEl?.remove();
    menuEl = null;
    activeKey = null;
    markActive();
  };
  function openMenu(btn, items, focus = true) {
    closeMenu();
    if (!items.length) return;
    menuEl = document.createElement("div");
    menuEl.className = "cui-dk-menu";
    menuEl.setAttribute("role", "menu");
    for (const it of items) {
      if (it.note) {
        const n = document.createElement("div");
        n.className = "cui-dk-menu-note";
        n.textContent = it.note;
        menuEl.append(n);
        continue;
      }
      if (it === "-") {
        if (menuEl.lastChild && menuEl.lastChild.tagName === "BUTTON") menuEl.append(document.createElement("hr"));
        continue;
      }
      const b = document.createElement("button");
      b.type = "button";
      b.setAttribute("role", "menuitem");
      b.innerHTML = `<i class="fa fa-fw fa-${it.icon}"></i>${esc(it.text)}`;
      b.addEventListener("click", () => {
        closeMenu();
        it.run();
      });
      menuEl.append(b);
    }
    if (menuEl.lastChild?.tagName === "HR") menuEl.lastChild.remove();
    document.body.append(menuEl);
    const r = btn.getBoundingClientRect();
    const w = menuEl.offsetWidth;
    const h = menuEl.offsetHeight;
    const top = r.bottom + 4 + h > window.innerHeight ? r.top - h - 4 : r.bottom + 4;
    menuEl.style.top = `${Math.max(4, top)}px`;
    menuEl.style.left = `${Math.max(4, r.right - w)}px`;
    if (focus) menuEl.querySelector("button")?.focus();
    // opened on hover: stays open while the pointer is on the menu
    menuEl.addEventListener("mouseenter", () => stayOpen());
      }
  document.addEventListener("click", (e) => {
    if (menuEl && !menuEl.contains(e.target) && !e.target.closest(".cui-dk-more")) closeMenu();
  });
  document.addEventListener("keydown", (e) => e.key === "Escape" && closeMenu());
  window.addEventListener("scroll", closeMenu, { passive: true });

  body.addEventListener("click", (e) => {
    if (e.target.closest("[data-detail]")) {
      e.stopPropagation();
      return toggleNet(e.target.closest("tr").dataset.id, "overview");
    }
    const netBtn = e.target.closest("[data-net]");
    if (netBtn) {
      e.stopPropagation();
      return toggleNet(netBtn.closest("tr").dataset.id);
    }
    const more = e.target.closest(".cui-dk-more:not(:disabled)");
    const act = !more && e.target.closest("[data-act]");
    if (!more && !act) return;
    e.stopPropagation();
    const tr = e.target.closest("tr");
    if (act) return runAct(act.dataset.act, tr);
    const key = tr.dataset.id || tr.dataset.group;
    if (menuEl && menuEl.dataset.for === key) {
      // a click on a menu the pointer just opened keeps it (and moves focus into it)
      if (menuEl.dataset.how === "hover") {
        menuEl.dataset.how = "click";
        return menuEl.querySelector("button")?.focus();
      }
      return closeMenu();
    }
    showMenu(more, tr, true);
  });

  function showMenu(more, tr, byClick) {
    const items = more.dataset.menu === "group" ? groupItems(tr.dataset.group) : rowItems(byId(tr.dataset.id) || {});
    openMenu(more, items, byClick);
    if (menuEl) {
      menuEl.dataset.for = tr.dataset.id || tr.dataset.group;
      menuEl.dataset.how = byClick ? "click" : "hover";
      activeKey = menuEl.dataset.for;
      markActive();
    }
  }

  // hover: the whale opens its menu after a short pause; leaving the button and the menu
  // closes it after a moment (time to cross the gap between them). A menu opened by a
  // click stays until a click elsewhere or Escape.
  let hoverTimer;
  let leaving = false;
  const stayOpen = () => {
    clearTimeout(hoverTimer);
    leaving = false;
  };
  function leaveSoon() {
    if (leaving) return; // already counting down
    clearTimeout(hoverTimer);
    leaving = true;
    hoverTimer = setTimeout(() => {
      leaving = false;
      if (menuEl?.dataset.how === "hover") closeMenu();
    }, 300);
  }
  body.addEventListener("mouseover", (e) => {
    const more = e.target.closest(".cui-dk-more:not(:disabled)");
    if (!more) return;
    stayOpen();
    const tr = more.closest("tr");
    if (menuEl && menuEl.dataset.for === (tr.dataset.id || tr.dataset.group)) return;
    if (menuEl?.dataset.how === "click") return; // another menu was opened on purpose
    hoverTimer = setTimeout(() => showMenu(more, tr, false), 150);
  });
  // closing is checked against where the pointer is now (not mouseout: the list refresh
  // can replace the button under the pointer, and a removed node never reports leaving)
  document.addEventListener("mousemove", (e) => {
    const more = e.target.closest?.(".cui-dk-more:not(:disabled)");
    if (!menuEl && !more) clearTimeout(hoverTimer); // left before the pause ended: don't open
    if (menuEl?.dataset.how !== "hover") return;
    const tr = more?.closest("tr");
    const onOwner = tr && (tr.dataset.id || tr.dataset.group) === menuEl.dataset.for;
    if (onOwner || menuEl.contains(e.target)) stayOpen();
    else if (!more) leaveSoon();
  }, { passive: true });


  // ---- networks: hover popup + expandable detail ----------------------------------------
  let popEl = null;
  const closePop = () => {
    popEl?.remove();
    popEl = null;
  };
  function openPop(btn, c) {
    closePop();
    popEl = document.createElement("div");
    popEl.className = "cui-dk-pop";
    popEl.innerHTML =
      `<div class="cui-dk-pop-title">${esc(c.name)} · ${c.networks.length} network${c.networks.length > 1 ? "s" : ""}</div>` +
      c.networks.map((n) => `<div class="cui-dk-pop-row"><span>${esc(n)}</span><span class="cui-dk-mono">${esc(c.ips?.[n] || "–")}</span></div>`).join("") +
      `<div class="cui-dk-pop-hint">Click for details</div>`;
    document.body.append(popEl);
    const r = btn.getBoundingClientRect();
    const h = popEl.offsetHeight;
    const top = r.bottom + 6 + h > window.innerHeight ? r.top - h - 6 : r.bottom + 6;
    popEl.style.top = `${Math.max(4, top)}px`;
    popEl.style.left = `${Math.max(4, Math.min(r.left, window.innerWidth - popEl.offsetWidth - 8))}px`;
  }
  body.addEventListener("mouseover", (e) => {
    const btn = e.target.closest("[data-net]");
    if (!btn || btn.contains(e.relatedTarget)) return;
    const c = byId(btn.closest("tr").dataset.id);
    if (c) openPop(btn, c);
  });
  body.addEventListener("mouseout", (e) => {
    const btn = e.target.closest("[data-net]");
    if (btn && !btn.contains(e.relatedTarget)) closePop();
  });
  window.addEventListener("scroll", closePop, { passive: true });

  const RATE_UNITS = ["B/s", "KB/s", "MB/s", "GB/s"];
  const fmtRate = (b) => {
    let i = 0;
    while (b >= 1000 && i < RATE_UNITS.length - 1) {
      b /= 1000;
      i++;
    }
    return `${b >= 100 || i === 0 ? Math.round(b) : b.toFixed(1)} ${RATE_UNITS[i]}`;
  };
  const chip = (on, yes, no, unknown) =>
    on === null || on === undefined
      ? `<span class="cui-dk-chip">${unknown}</span>`
      : `<span class="cui-dk-chip ${on ? "cui-dk-chip-on" : ""}">${on ? yes : no}</span>`;
  const rateMeter = (label, rate, peak) =>
    `<div class="cui-dk-rate"><span class="cui-dk-rate-label">${label}</span>` +
    `<div class="usage-disk"><span style="width:${pct(peak ? (rate / peak) * 100 : 0)};${rate > 0 ? "" : "visibility:hidden"}"></span><span>${fmtRate(rate)}</span></div></div>`;

  // "container:<full id>" -> "container: mc-router" (shares that container's network)
  const netMode = (mode) => {
    const m = /^container:([0-9a-f]{12})/.exec(mode || "");
    if (!m) return mode || "–";
    const other = byId(m[1]);
    return `shares the network of ${other ? other.name : m[1]}`;
  };
  function renderDetail(id, d) {
    const prev = netPrev.get(id);
    const dt = prev ? d.ts - prev.ts : 0;
    const now = {};
    let peak = netPeak.get(id) || 0;
    const rates = {};
    for (const n of d.networks) {
      if (n.rx === null) continue;
      now[n.name] = { rx: n.rx, tx: n.tx };
      const p = prev?.ifaces[n.name];
      const rx = p && dt > 0 ? Math.max(0, (n.rx - p.rx) / dt) : 0;
      const tx = p && dt > 0 ? Math.max(0, (n.tx - p.tx) / dt) : 0;
      rates[n.name] = { rx, tx };
      peak = Math.max(peak, rx, tx);
    }
    netPrev.set(id, { ts: d.ts, ifaces: now });
    netPeak.set(id, peak);

    const cards = d.networks
      .map((n) => {
        const r = rates[n.name];
        const facts = [
          ["Driver", esc(n.driver + (n.parent ? ` on ${n.parent}` : ""))],
          ["Subnet", esc(n.subnet || "–") + (n.range ? ` <span class="cui-dk-muted">range ${esc(n.range)}</span>` : "")],
          ["Gateway", esc(n.gateway || "–")],
          ["IPv4", n.ip ? `<span class="cui-dk-mono">${esc(n.ip)}${n.prefix ? `/${n.prefix}` : ""}</span> ${chip(n.ipStatic, "Static", "Dynamic")}` : "–"],
          ...(n.ipv6 ? [["IPv6", `<span class="cui-dk-mono">${esc(n.ipv6)}</span>`]] : []),
          ["MAC", n.mac ? `<span class="cui-dk-mono">${esc(n.mac)}</span> ${chip(n.macFixed, "Fixed", "Generated", "Unknown")}` : "–"],
          ...(n.iface ? [["Interface", esc(n.iface)]] : []),
          ["Names", esc(n.aliases.join(", ") || "–")],
        ];
        const traffic =
          n.rx === null
            ? `<div class="cui-dk-muted">${d.mode === "host" ? "Host network: shares the server's interfaces" : "No traffic counters"}</div>`
            : rateMeter("In", r.rx, peak) + rateMeter("Out", r.tx, peak) +
              `<div class="cui-dk-muted cui-dk-total">Since Start: ${fmtBytes(n.rx)} in · ${fmtBytes(n.tx)} out</div>`;
        return (
          `<div class="cui-dk-card"><div class="cui-dk-card-title"><i class="fa fa-sitemap"></i>${esc(n.name)}</div>` +
          `<div class="cui-dk-facts">${facts.map(([k, v]) => `<div class="cui-dk-k">${k}</div><div class="cui-dk-v">${v}</div>`).join("")}</div>${traffic}</div>`
        );
      })
      .join("");
    const ports = d.ports.length
      ? d.ports
          .map((p) =>
            p.host
              ? `<div class="cui-dk-port"><span class="cui-dk-mono">${esc(p.hostIp)}:${p.host}</span> → <span class="cui-dk-mono">${p.port}/${esc(p.proto)}</span></div>`
              : `<div class="cui-dk-port"><span class="cui-dk-mono">${p.port}/${esc(p.proto)}</span> <span class="cui-dk-muted">exposed, not published</span></div>`,
          )
          .join("")
      : `<div class="cui-dk-muted">No ports</div>`;
    // one full-width strip first: how the container is attached (network mode: a network,
    // host, or another container's) then its ports; the networks below, 4 per row
    const html =
      `<div class="cui-dk-card cui-dk-wide cui-dk-ports">` +
      `<div class="cui-dk-portgroup"><div class="cui-dk-card-title"><i class="fa fa-random"></i>Network Mode</div><span>${esc(netMode(d.mode))}</span></div>` +
      `<div class="cui-dk-portgroup cui-dk-portcol"><div class="cui-dk-card-title"><i class="fa fa-plug"></i>Ports</div><div class="cui-dk-portlist">${ports}</div></div></div>` +
      cards;
    netDetail.set(id, html);
    const box = body.querySelector(`tr.cui-dk-detail[data-for="${CSS.escape(id)}"] .cui-dk-netdetail`);
    if (box) box.innerHTML = html;
  }

  // ---- disk I/O card (Overview): read / write rates from the cgroup counters, polled
  // every 2 s while the Overview is open; two half-height graphs (Read over Write, each on
  // its own scale: reads and writes often differ by orders of magnitude) that together
  // match the CPU / Memory graphs' height. History kept while the Overview is open.
  const IO_EVERY = 2000;
  const IO_MAX = (HIST_MAX * HIST_EVERY) / IO_EVERY; // same time span as CPU / Memory
  const IO_FLOOR = 64 * 1024; // scale floor: idle noise stays a flat line near the bottom
  const ioState = new Map(); // id -> {prev, r, w, rh, wh, tot, none}
  function ioCard(c) {
    if (c.state !== "running") return "";
    const st = ioState.get(c.id);
    const n = st?.rh?.length || 0;
    const secs = n > 1 ? ((n - 1) * IO_EVERY) / 1000 : 0;
    const span = secs >= 60 ? `last ${Math.round(secs / 60)} min` : secs ? `last ${Math.round(secs)} s` : "";
    const inner = !st
      ? `<div class="cui-dk-muted">Measuring…</div>`
      : st.none
        ? `<div class="cui-dk-muted">No disk counters for this container</div>`
        : spark(st.rh, "cui-dk-spark-read", IO_FLOOR, null, `Read <b>${fmtRate(st.r || 0)}</b>`, true) +
          spark(st.wh, "cui-dk-spark-write", IO_FLOOR, null, `Write <b>${fmtRate(st.w || 0)}</b>`, true) +
          `<div class="cui-dk-muted cui-dk-total">Since Start <b>${fmtBytes(st.tot.rbytes)}</b> read · <b>${fmtBytes(st.tot.wbytes)}</b> written</div>`;
    return (
      `<div class="cui-dk-card cui-dk-res cui-dk-io" data-io="${esc(c.id)}"><div class="cui-dk-card-title"><i class="fa fa-hdd-o"></i>Disk I/O` +
      `<span class="cui-dk-muted cui-dk-res-span">${span}</span></div>${inner}</div>`
    );
  }
  // ---- network card (Overview): bytes in / out of the container's network namespace,
  // polled with the disk counters; two half graphs like Disk I/O. Host-network containers
  // have no counters of their own; a container on another's network shows that traffic.
  const netioState = new Map(); // id -> {prev, i, o, ih, oh, tot, mode, none}
  function netCard(c) {
    if (c.state !== "running") return "";
    const st = netioState.get(c.id);
    const n = st?.ih?.length || 0;
    const secs = n > 1 ? ((n - 1) * IO_EVERY) / 1000 : 0;
    const span = secs >= 60 ? `last ${Math.round(secs / 60)} min` : secs ? `last ${Math.round(secs)} s` : "";
    const shared = /^container:([0-9a-f]{12})/.exec(st?.mode || "");
    const other = shared && byId(shared[1]);
    const note = shared ? `<span class="cui-dk-muted">Shared with ${esc(other ? other.name : shared[1])}</span>` : "";
    const inner = !st
      ? `<div class="cui-dk-muted">Measuring…</div>`
      : st.none
        ? `<div class="cui-dk-muted">${st.mode === "host" ? "Uses the server's network: no separate counters" : "No network counters for this container"}</div>`
        : spark(st.ih, "cui-dk-spark-netin", IO_FLOOR, null, `In <b>${fmtRate(st.i || 0)}</b>`, true) +
          spark(st.oh, "cui-dk-spark-netout", IO_FLOOR, null, `Out <b>${fmtRate(st.o || 0)}</b>`, true) +
          `<div class="cui-dk-muted cui-dk-total">Since Start <b>${fmtBytes(st.tot.rx)}</b> in · <b>${fmtBytes(st.tot.tx)}</b> out</div>`;
    return (
      `<div class="cui-dk-card cui-dk-res cui-dk-netio" data-netio="${esc(c.id)}"><div class="cui-dk-card-title"><i class="fa fa-exchange"></i>Network ${note}` +
      `<span class="cui-dk-muted cui-dk-res-span">${span}</span></div>${inner}</div>`
    );
  }
  async function pollNetIo(id) {
    try {
      const r = await fetch(`${cfg.api}?action=netio&id=${encodeURIComponent(id)}`, { credentials: "same-origin" });
      if (!r.ok) return;
      const j = await r.json();
      const st = netioState.get(id) || { ih: [], oh: [] };
      st.mode = j.mode;
      st.none = !!j.none;
      if (!j.none) {
        if (st.prev) {
          const dt = Math.max(0.2, j.ts - st.prev.ts);
          st.i = Math.max(0, (j.rx - st.prev.rx) / dt);
          st.o = Math.max(0, (j.tx - st.prev.tx) / dt);
          st.ih.push(st.i);
          st.oh.push(st.o);
          if (st.ih.length > IO_MAX) {
            st.ih.shift();
            st.oh.shift();
          }
        }
        st.prev = j;
        st.tot = j;
      }
      netioState.set(id, st);
      const card = body.querySelector(`[data-netio="${CSS.escape(id)}"]`);
      const c = byId(id);
      if (card && c) card.outerHTML = netCard(c);
    } catch {}
  }
  async function pollIo(id) {
    pollNetIo(id);
    try {
      const r = await fetch(`${cfg.api}?action=io&id=${encodeURIComponent(id)}`, { credentials: "same-origin" });
      if (!r.ok) return;
      const j = await r.json();
      const st = ioState.get(id) || { rh: [], wh: [] };
      if (j.none) st.none = true;
      else if (st.prev) {
        const dt = Math.max(0.2, j.ts - st.prev.ts);
        st.r = Math.max(0, (j.rbytes - st.prev.rbytes) / dt);
        st.w = Math.max(0, (j.wbytes - st.prev.wbytes) / dt);
        st.rh.push(st.r);
        st.wh.push(st.w);
        if (st.rh.length > IO_MAX) {
          st.rh.shift();
          st.wh.shift();
        }
      }
      st.prev = j;
      st.tot = j;
      ioState.set(id, st);
      const card = body.querySelector(`[data-io="${CSS.escape(id)}"]`);
      const c = byId(id);
      if (card && c) card.outerHTML = ioCard(c);
    } catch {}
  }

  async function pollNet(id) {
    try {
      const r = await fetch(`${cfg.api}?action=net&id=${encodeURIComponent(id)}`, { credentials: "same-origin" });
      if (r.ok) renderDetail(id, await r.json());
    } catch {}
  }
  setInterval(() => {
    if (!shown()) return;
    for (const id of expanded) {
      const tab = tabOf.get(id) || "overview";
      if (tab === "network") pollNet(id);
      else if (tab === "logs") pollLogs(id);
      else if (tab === "overview") pollIo(id);
    }
  }, 2000);

  // open / close a container's detail row; opening from a specific place picks the tab
  // (network button -> Network, state pill / attention -> Overview); clicking the same
  // opener again closes it, another opener switches the tab
  function closeDetail(id) {
    expanded.delete(id);
    netPrev.delete(id);
    netPeak.delete(id);
    logBuf.delete(id);
    ioState.delete(id);
    render();
  }
  // details open / closed whatever tab is showing (row click, menu "Details")
  function toggleDetail(id) {
    if (expanded.has(id)) closeDetail(id);
    else toggleNet(id, "overview");
  }
  function toggleNet(id, tab = "network") {
    closePop();
    if (expanded.has(id) && (tabOf.get(id) || "overview") === tab) return closeDetail(id);
    const wasOpen = expanded.has(id);
    expanded.add(id);
    if (!wasOpen) render();
    openTab(id, tab);
  }


  // ---- detail tabs --------------------------------------------------------------------
  const TABS = [
    ["overview", "heartbeat", "Overview"],
    ["network", "sitemap", "Network"],
    ["volumes", "hdd-o", "Volumes"],
    ["env", "list-alt", "Environment"],
    ["labels", "tags", "Labels"],
    ["logs", "align-left", "Logs"],
    ["compose", "file-code-o", "Compose"],
  ];
  // the Compose tab: stacks whose files we can edit (Komodo through its API, Compose
  // Manager on disk)
  const canEdit = (c) => !!c.project && (!!kStack(c.project) || !!data.compose?.[c.project]);
  const loadingCard = (what) => `<div class="cui-dk-card cui-dk-muted">Loading ${what}…</div>`;
  function detailHtml(c) {
    const tab = tabOf.get(c.id) || "overview";
    const bar =
      `<div class="cui-dk-tabs" role="tablist">` +
      TABS.filter(([k]) => k !== "compose" || canEdit(c)).map(([k, icon, label]) => `<button type="button" role="tab" class="cui-dk-tab${k === tab ? " active" : ""}" data-tab="${k}" aria-selected="${k === tab}"><i class="fa fa-${icon}"></i>${label}</button>`).join("") +
      `</div>`;
    return `${bar}<div class="cui-dk-panel">${panelHtml(c, tab)}</div>`;
  }
  function panelHtml(c, tab) {
    const info = infoCache.get(c.id);
    if (tab === "overview") {
      const graphs = c.state === "running" ? `<div class="cui-dk-cards cui-dk-cards-ov">${resCard(c)}${ioCard(c)}${netCard(c)}</div>` : "";
      return `<div class="cui-dk-ov">${statusCard(c)}${graphs}</div>`;
    }
    if (tab === "network") return `<div class="cui-dk-cards cui-dk-cards-net"><div class="cui-dk-netdetail">${netDetail.get(c.id) || loadingCard("network details")}</div></div>`;
    if (tab === "logs") return logsHtml(c);
    if (tab === "compose") return editorHtml(c);
    if (!info) return loadingCard(tab === "env" ? "environment" : tab);
    if (tab === "volumes") {
      if (!info.mounts.length) return `<div class="cui-dk-card cui-dk-muted">No volumes or bind mounts</div>`;
      return (
        `<div class="cui-dk-card cui-dk-wide"><table class="cui-dk-kv"><thead><tr><th>Container Path</th><th>Host / Volume</th><th>Type</th><th>Access</th></tr></thead><tbody>` +
        info.mounts
          .map((m) => `<tr><td class="cui-dk-mono">${esc(m.target)}</td><td class="cui-dk-mono">${esc(m.source)}${m.type === "volume" && m.host ? `<div class="cui-dk-muted">${esc(m.host)}</div>` : ""}</td><td>${esc(m.type)}</td><td>${m.rw ? "read / write" : `<span class="cui-dk-chip">read only</span>`}</td></tr>`)
          .join("") +
        `</tbody></table></div>`
      );
    }
    if (tab === "env") {
      const masked = info.env.filter((e) => e.masked).length;
      return (
        `<div class="cui-dk-card cui-dk-wide"><table class="cui-dk-kv"><tbody>` +
        info.env.map((e) => `<tr><td class="cui-dk-mono cui-dk-key">${esc(e.key)}</td><td class="cui-dk-mono">${e.masked ? `<span class="cui-dk-masked">•••••••• hidden</span>` : esc(e.value)}</td></tr>`).join("") +
        `</tbody></table>${masked ? `<div class="cui-dk-muted cui-dk-total"><i class="fa fa-lock"></i> ${masked} environment value(s) that look like secrets hidden: masked on the server, never sent to the browser. Labels and the command are shown as they are.</div>` : ""}</div>`
      );
    }
    if (tab === "labels") {
      const entries = Object.entries(info.labels);
      if (!entries.length) return `<div class="cui-dk-card cui-dk-muted">No labels</div>`;
      return `<div class="cui-dk-card cui-dk-wide"><table class="cui-dk-kv"><tbody>${entries.map(([k, v]) => `<tr><td class="cui-dk-mono cui-dk-key">${esc(k)}</td><td class="cui-dk-mono">${esc(v)}</td></tr>`).join("")}</tbody></table></div>`;
    }
    return "";
  }

  // logs: last 200 lines, then new lines every 2 s; search filters + highlights, follow
  // keeps the newest line in view; stderr and error / warning lines are tinted
  const LEVEL = /\b(error|err|fatal|panic|exception|fail(ed|ure)?)\b/i;
  const WARN = /\b(warn(ing)?)\b/i;
  function logLine(l, q) {
    const cls = l.stream === "err" || LEVEL.test(l.text) ? " cui-dk-log-err" : WARN.test(l.text) ? " cui-dk-log-warn" : "";
    // highlight on the raw text, then escape each piece: matching inside the escaped text
    // broke &amp; / &lt; / &quot; (searching "amp", "lt") and never found "<" or "&"
    let text = esc(l.text);
    if (q) {
      const re = new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "gi");
      text = l.text
        .split(re)
        .map((part, i) => (i % 2 ? `<mark>${esc(part)}</mark>` : esc(part)))
        .join("");
    }
    const t = l.ts ? new Date(l.ts).toLocaleTimeString([], { hour12: false }) : "";
    return `<div class="cui-dk-log${cls}"><span class="cui-dk-log-ts">${t}</span>${text}</div>`;
  }
  function logsBody(id) {
    const b = logBuf.get(id);
    if (!b) return `<div class="cui-dk-muted">Loading logs…</div>`;
    const q = (b.query || "").toLowerCase();
    const lines = q ? b.lines.filter((l) => l.text.toLowerCase().includes(q)) : b.lines;
    if (!lines.length) return `<div class="cui-dk-muted">${q ? "No line matches." : "No log lines."}</div>`;
    return lines.map((l) => logLine(l, b.query)).join("");
  }
  function logsHtml(c) {
    const b = logBuf.get(c.id);
    const follow = logFollow.get(c.id) !== false;
    return (
      `<div class="cui-dk-card cui-dk-wide cui-dk-logs"><div class="cui-dk-logbar">` +
      `<input type="search" class="cui-dk-logq" placeholder="Search The Logs" value="${esc(b?.query || "")}">` +
      `<button type="button" class="cui-dk-logfollow${follow ? " active" : ""}" data-follow="1"><i class="fa fa-arrow-down"></i>${follow ? "Following" : "Follow"}</button>` +
      `<span class="cui-dk-muted cui-dk-logcount">${b ? `${b.lines.length} lines` : ""}</span></div>` +
      `<div class="cui-dk-logpre" data-logs="${esc(c.id)}">${logsBody(c.id)}</div></div>`
    );
  }
  const logBox = (id) => body.querySelector(`[data-logs="${CSS.escape(id)}"]`);
  function paintLogs(id, scrollEnd) {
    const box = logBox(id);
    if (!box) return;
    const b = logBuf.get(id);
    box.innerHTML = logsBody(id);
    const count = box.parentElement.querySelector(".cui-dk-logcount");
    if (count && b) count.textContent = `${b.lines.length} lines`;
    if (scrollEnd && logFollow.get(id) !== false) box.scrollTop = box.scrollHeight;
  }
  async function pollLogs(id) {
    const b = logBuf.get(id);
    const q = b ? `&since=${b.since}` : "&tail=200";
    try {
      const r = await fetch(`${cfg.api}?action=logs&id=${encodeURIComponent(id)}${q}`, { credentials: "same-origin" });
      if (!r.ok) return;
      const j = await r.json();
      const buf = b || { lines: [], since: 0, query: "" };
      if (j.lines.length || !b) {
        buf.lines = buf.lines.concat(j.lines).slice(-2000);
        const last = buf.lines.at(-1);
        if (last?.ts) buf.since = Date.parse(last.ts) / 1000 || buf.since;
        else if (!buf.since) buf.since = Date.now() / 1000;
        logBuf.set(id, buf);
        paintLogs(id, true);
      }
    } catch {}
  }
  async function loadInfo(id) {
    try {
      const r = await fetch(`${cfg.api}?action=info&id=${encodeURIComponent(id)}`, { credentials: "same-origin" });
      if (!r.ok) return;
      infoCache.set(id, await r.json());
      repaintPanel(id);
    } catch {}
  }
  function repaintPanel(id) {
    const c = byId(id);
    const panel = body.querySelector(`tr.cui-dk-detail[data-for="${CSS.escape(id)}"] .cui-dk-panel`);
    if (c && panel) panel.innerHTML = panelHtml(c, tabOf.get(id) || "overview");
    if ((tabOf.get(id) || "overview") === "logs") paintLogs(id, true);
  }
  // ---- compose / .env editor (per stack, shared by its containers' Compose tabs) -------
  const edits = new Map(); // project -> {source, path, files, active, text, orig, msg}
  const editState = (project) => edits.get(project);
  function repaintEditors(project) {
    for (const id of expanded) {
      const c = byId(id);
      if (c?.project !== project || tabOf.get(id) !== "compose") continue;
      const tr = body.querySelector(`tr.cui-dk-detail[data-for="${CSS.escape(id)}"] .cui-dk-panel`);
      if (tr) tr.innerHTML = editorHtml(c);
    }
    mountEditors();
  }
  async function loadCompose(project, reveal) {
    const prev = edits.get(project);
    try {
      const r = await fetch(`${cfg.api}?action=compose&project=${encodeURIComponent(project)}${reveal ? "&reveal=1" : ""}`, { credentials: "same-origin" });
      const j = await r.json();
      if (!r.ok || j.error) throw new Error(j.error || r.status);
      const st = { source: j.source, path: j.path, files: j.files, active: prev?.active || "compose", text: {}, orig: {}, msg: "" };
      for (const f of j.files) {
        // keep unsaved edits of the files that were not re-read masked
        st.orig[f.key] = f.content;
        st.text[f.key] = prev && prev.text[f.key] !== prev.orig[f.key] && !f.masked ? prev.text[f.key] : f.content;
      }
      edits.set(project, st);
      const entry = aceEds.get(project);
      if (entry) entry.sessions = {}; // fresh text (revealed or reloaded): new sessions
    } catch (e) {
      edits.set(project, { error: e.message });
    }
    repaintEditors(project);
  }
  function editorHtml(c) {
    const st = editState(c.project);
    if (!st) return loadingCard("compose files");
    if (st.error) return `<div class="cui-dk-card cui-dk-muted">Could not load the compose files: ${esc(st.error)}</div>`;
    const f = st.files.find((x) => x.key === st.active) || st.files[0];
    const dirty = (k) => st.text[k] !== st.orig[k];
    const any = st.files.some((x) => dirty(x.key));
    const where = st.source === "komodo" ? "Saved in Komodo (the stack's compose file and environment)" : `Saved on disk, previous version kept as .bak-custom-ui`;
    const deploy = st.source === "komodo" ? "Save & Redeploy" : "Save & Compose Up";
    return (
      `<div class="cui-dk-card cui-dk-wide cui-dk-editcard" data-project="${esc(c.project)}">` +
      `<div class="cui-dk-editbar">` +
      st.files.map((x) => `<button type="button" class="cui-dk-tab${x.key === f.key ? " active" : ""}" data-efile="${x.key}">${esc(x.label)}${dirty(x.key) ? " •" : ""}</button>`).join("") +
      `<span class="cui-dk-muted cui-dk-editwhere">${where}</span></div>` +
      (f.masked
        ? `<div class="cui-dk-editmask"><i class="fa fa-lock"></i> Secret values are hidden. <button type="button" class="cui-dk-tab" data-ereveal="1"><i class="fa fa-eye"></i>Reveal To Edit</button></div>`
        : "") +
      `<div class="cui-dk-ace-slot" data-project="${esc(c.project)}"></div>` +
      `<div class="cui-dk-editactions">` +
      `<button type="button" class="cui-dk-tab" data-esave="1"${any ? "" : " disabled"}><i class="fa fa-floppy-o"></i>Save</button>` +
      `<button type="button" class="cui-dk-tab" data-esave="deploy"${any ? "" : " disabled"}><i class="fa fa-rocket"></i>${deploy}</button>` +
      `<button type="button" class="cui-dk-tab" data-erevert="1"${dirty(f.key) ? "" : " disabled"}><i class="fa fa-undo"></i>Revert</button>` +
      `<span class="cui-dk-editmsg${st.msgBad ? " cui-dk-bad-text" : ""}">${esc(st.msg || "")}</span></div></div>`
    );
  }
  async function saveCompose(project, deploy) {
    const st = editState(project);
    if (!st) return;
    const changed = st.files.filter((f) => st.text[f.key] !== st.orig[f.key]);
    st.msg = "Saving…";
    st.msgBad = false;
    repaintEditors(project);
    for (const f of changed) {
      const body = new URLSearchParams({ action: "compose_save", project, file: f.key, content: st.text[f.key], csrf_token: window.csrf_token || "" });
      const r = await fetch(cfg.api, { method: "POST", body, credentials: "same-origin" });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || j.error) {
        st.active = f.key;
        st.msg = `${f.label}: ${j.error || r.status}`;
        st.msgBad = true;
        const m = /L(\d+)\.C(\d+)/.exec(j.error || "") || /line (\d+)(?:,? column (\d+))?/i.exec(j.error || "");
        st.mark = m ? { file: f.key, row: Number(m[1]) - 1, col: Number(m[2] || 1) - 1, text: j.error } : null;
        return repaintEditors(project);
      }
      st.orig[f.key] = st.text[f.key];
    }
    st.mark = null;
    st.msg = `Saved ${changed.map((f) => f.label).join(", ")}`;
    repaintEditors(project);
    toast(`${project}: ${st.msg.toLowerCase()}`, "ok");
    if (!deploy) return;
    if (st.source === "komodo") komodo("deploy", project, [], groupIds(project));
    else if (typeof window.ComposeUp === "function") window.ComposeUp(st.path);
  }
  // light update after an edit: dirty marks and buttons, no repaint (the editor keeps
  // its cursor and undo history)
  function markDirty(project) {
    const st = editState(project);
    const card = body.querySelector(`.cui-dk-editcard[data-project="${CSS.escape(project)}"]`);
    if (!st || !card) return;
    const dirty = (k) => st.text[k] !== st.orig[k];
    const any = st.files.some((x) => dirty(x.key));
    for (const b of card.querySelectorAll("[data-efile]")) {
      const f = st.files.find((x) => x.key === b.dataset.efile);
      b.textContent = f.label + (dirty(f.key) ? " •" : "");
    }
    for (const b of card.querySelectorAll("[data-esave]")) b.disabled = !any;
    card.querySelector("[data-erevert]").disabled = !dirty(st.active);
  }

  // Ace (Unraid ships it in /webGui/javascript/ace; Compose Manager's page loads it): line
  // numbers, YAML colours, Ctrl+/ comments, folding, search, YAML errors as you type. One
  // editor per stack, kept across list refreshes (moved into the new placeholder) so the
  // cursor and undo history survive; one session per file.
  const ACE = "/webGui/javascript/ace";
  let aceReady = null;
  function loadAce() {
    if (window.ace) return Promise.resolve(window.ace);
    aceReady ??= new Promise((res, rej) => {
      const sc = document.createElement("script");
      sc.src = `${ACE}/ace.js`;
      sc.onload = () => res(window.ace);
      sc.onerror = rej;
      document.head.append(sc);
    });
    return aceReady;
  }
  const aceEds = new Map(); // project -> {el, editor, sessions: {key: EditSession}}
  function aceSession(entry, project, f) {
    const st = editState(project);
    if (!entry.sessions[f.key] || entry.sessions[f.key].$cuiMasked !== !!f.masked) {
      const mode = f.key === "env" ? "ace/mode/properties" : "ace/mode/yaml";
      const ses = window.ace.createEditSession(st.text[f.key] ?? "", mode);
      ses.setUseSoftTabs(true);
      ses.setTabSize(2);
      ses.$cuiMasked = !!f.masked;
      ses.on("change", () => {
        st.text[f.key] = ses.getValue();
        markDirty(project);
      });
      entry.sessions[f.key] = ses;
    }
    return entry.sessions[f.key];
  }
  async function mountEditors() {
    const slots = body.querySelectorAll(".cui-dk-ace-slot");
    if (!slots.length) return;
    try {
      await loadAce();
    } catch {
      for (const sl of slots) sl.innerHTML = `<div class="cui-dk-muted">The editor could not load.</div>`;
      return;
    }
    window.ace.config.set("basePath", ACE);
    const used = new Set();
    for (const slot of body.querySelectorAll(".cui-dk-ace-slot")) {
      const project = slot.dataset.project;
      const st = editState(project);
      if (!st?.files) continue;
      if (used.has(project)) {
        slot.innerHTML = `<div class="cui-dk-muted">This stack's files are open in another row above.</div>`;
        continue;
      }
      used.add(project);
      let entry = aceEds.get(project);
      if (!entry) {
        const el = document.createElement("div");
        el.className = "cui-dk-ace";
        const editor = window.ace.edit(el, {
          theme: "ace/theme/tomorrow_night",
          showPrintMargin: false,
          fontSize: "12.5px",
          useWorker: true,
          highlightActiveLine: true,
          displayIndentGuides: true,
          scrollPastEnd: 0.2,
        });
        editor.commands.addCommand({
          name: "cuiSave",
          bindKey: { win: "Ctrl-S", mac: "Command-S" },
          exec: () => saveCompose(project, false),
        });
        entry = { el, editor, sessions: {} };
        aceEds.set(project, entry);
      }
      const f = st.files.find((x) => x.key === st.active) || st.files[0];
      const ses = aceSession(entry, project, f);
      if (ses.getValue() !== (st.text[f.key] ?? "")) ses.setValue(st.text[f.key] ?? ""); // revert / reload
      if (entry.editor.getSession() !== ses) entry.editor.setSession(ses);
      entry.editor.setReadOnly(!!f.masked);
      if (st.mark && st.mark.file === f.key) ses.setAnnotations([{ row: st.mark.row, column: st.mark.col, text: st.mark.text, type: "error" }]);
      if (entry.el.parentNode !== slot) slot.append(entry.el);
      entry.editor.resize();
    }
  }
  body.addEventListener("click", (e) => {
    const card = e.target.closest(".cui-dk-editcard");
    if (!card) return;
    const project = card.dataset.project;
    const st = editState(project);
    const fb = e.target.closest("[data-efile]");
    if (fb) {
      st.active = fb.dataset.efile;
      return repaintEditors(project);
    }
    if (e.target.closest("[data-ereveal]")) return loadCompose(project, true);
    if (e.target.closest("[data-erevert]")) {
      st.text[st.active] = st.orig[st.active];
      st.mark = null;
      st.msg = "";
      return repaintEditors(project);
    }
    const sv = e.target.closest("[data-esave]");
    if (sv) {
      const go = () => saveCompose(project, sv.dataset.esave === "deploy");
      if (sv.dataset.esave === "deploy") confirmThen(`Save and redeploy ${project}?`, st.source === "komodo" ? "Komodo saves the files, then redeploys the stack." : "The files are saved, then Compose Manager runs Compose Up.", "Save & Deploy", go);
      else go();
    }
  });

  function openTab(id, tab) {
    tabOf.set(id, tab);
    if (["volumes", "env", "labels"].includes(tab) && !infoCache.has(id)) loadInfo(id);
    if (tab === "network") pollNet(id);
    if (tab === "logs") pollLogs(id);
    if (tab === "overview") pollIo(id);
    if (tab === "compose") {
      const c = byId(id);
      if (c && !edits.has(c.project)) loadCompose(c.project, false);
    }
    const tr = body.querySelector(`tr.cui-dk-detail[data-for="${CSS.escape(id)}"]`);
    if (tr) tr.firstElementChild.innerHTML = detailHtml(byId(id));
    if (tab === "logs") paintLogs(id, true);
    if (tab === "compose") mountEditors();
  }

  body.addEventListener("click", (e) => {
    const t = e.target.closest("[data-tab]");
    if (t) return openTab(t.closest("tr").dataset.for, t.dataset.tab);
    const f = e.target.closest("[data-follow]");
    if (f) {
      const id = f.closest("tr").dataset.for;
      logFollow.set(id, logFollow.get(id) === false);
      f.classList.toggle("active", logFollow.get(id) !== false);
      f.innerHTML = `<i class="fa fa-arrow-down"></i>${logFollow.get(id) !== false ? "Following" : "Follow"}`;
      if (logFollow.get(id) !== false) paintLogs(id, true);
    }
  });
  body.addEventListener("input", (e) => {
    const q = e.target.closest(".cui-dk-logq");
    if (!q) return;
    const id = q.closest("tr").dataset.for;
    const b = logBuf.get(id);
    if (!b) return;
    b.query = q.value;
    paintLogs(id, false);
  });
  // scrolling up in the logs pauses follow; back at the bottom resumes it
  body.addEventListener(
    "scroll",
    (e) => {
      const box = e.target.closest?.("[data-logs]");
      if (!box) return;
      const atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 8;
      const id = box.dataset.logs;
      if (atEnd !== (logFollow.get(id) !== false)) {
        logFollow.set(id, atEnd);
        const f = box.parentElement.querySelector("[data-follow]");
        if (f) {
          f.classList.toggle("active", atEnd);
          f.innerHTML = `<i class="fa fa-arrow-down"></i>${atEnd ? "Following" : "Follow"}`;
        }
      }
    },
    true,
  );

  // ---- optional: hide Unraid's own "Docker Containers" tab ---------------------------------
  // (its page still loads: Compose Manager hooks into its list loader)
  // hide Unraid's "Docker Containers" and / or Compose Manager's "Compose" page tab (they
  // still load: their scripts serve our menus). If the hidden one was selected, ours opens.
  function hideUnraidTab() {
    const hide = [cfg.hideUnraid && "Docker Containers", cfg.hideCompose && "Compose"].filter(Boolean);
    const tabs = [...document.querySelectorAll('nav.tabs [role="tab"], .tabs [role="tab"]')].filter((t) => !t.closest(".cui-dk"));
    // two "Networks" tabs: ours (right after Containers) and the plugin's (always last)
    const nets = tabs.filter((t) => t.textContent.trim() === "Networks");
    const theirNet = cfg.hideNetworks && nets.length > 1 ? nets.at(-1) : null;
    if (!hide.length && !theirNet) return;
    for (const t of tabs) {
      if (!hide.includes(t.textContent.trim()) && t !== theirNet) continue;
      t.style.display = "none";
      if (t.getAttribute("aria-selected") === "true") tabs.find((x) => x.textContent.trim() === "Containers")?.click();
    }
  }

  // Unraid's own "Docker Containers" tab hidden: it still built its whole table (every
  // container, full-size icons) and updated it every second from dockerload, unseen. Stop
  // that: its loadlist() (also the callback of Unraid's update / remove / edit dialogs)
  // refreshes this list instead, and its two channel subscribers are stopped once started
  // (ours keeps the dockerload publisher running). Runs on jQuery ready, before Unraid's
  // own ready handler (this tab's script comes first on the page).
  if (cfg.hideUnraid && window.jQuery) {
    jQuery(() => {
      if (typeof window.loadlist === "function") window.loadlist = () => load(true);
      setTimeout(() => {
        for (const sub of [window.dockerload, window.tailscaleStatus]) {
          try {
            sub?.stop?.();
          } catch {}
        }
      }, 0);
    });
  }

  hideUnraidTab();
  load();
  subscribe();
  setInterval(() => {
    if (shown()) load();
  }, 10000);
  pollIoAll();
  setInterval(() => {
    if (shown()) pollIoAll();
  }, 3000);
  // back on screen (tab selected again, browser tab visible): catch up at once
  let wasShown = shown();
  const recheck = () => {
    const now = shown();
    if (now && !wasShown) {
      paintStats();
      load();
      pollIoAll();
    }
    wasShown = now;
  };
  document.addEventListener("visibilitychange", recheck);
  new IntersectionObserver(recheck).observe(root);
})();
