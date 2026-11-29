/*
 * Custom UI - Docker networks page (client). Vanilla JS, same look as the Containers tab
 * (its classes and the theme's styles): grouped rows, a menu per network, a detail row
 * with the containers on it, a create form. Reloads every 15 s; rebuilt only on change.
 */
(() => {
  const cfg = window.cuiNetworks || {};
  const $ = (id) => document.getElementById(id);
  const body = $("cui-nw-body");
  if (!body) return;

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
  // Escaping is the only defence here (a plugin cannot add a Content-Security-Policy to the
  // web UI): every value from the server goes through esc(), in text AND in attributes,
  // and querySelector keys through CSS.escape().
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const CHEV =
    '<span class="cui-dk-chev" aria-hidden="true"><svg viewBox="0 0 16 16" width="16" height="16">' +
    '<path d="M5.5 3 11 8 5.5 13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></span>';

  // groups in this order; stack networks are many, so they start collapsed
  const KINDS = [
    ["shared", "Shared Networks", "Created on their own and joined by several stacks (Traefik, mail, LDAP...)", "fa-share-alt"],
    ["stack", "Stack Networks", "Created by a compose stack for itself", "fa-cubes"],
    ["host", "Host Networks", "macvlan / ipvlan: containers get an address on your LAN or a VLAN", "fa-plug"],
    ["builtin", "Built In", "Docker's own networks", "fa-docker"],
  ];
  let data = null;
  let dataKey = "";
  let query = "";
  let filter = store.get("cui-nw-filter", "all");
  const collapsed = new Set(store.get("cui-nw-collapsed", ["stack", "builtin"]));
  // Show Hidden: the Containers view's setting (docker.js, same key). Off: containers labelled
  // custom-ui.hide=true leave the member lists, counts and stack chips, and a stack or shared
  // network used only by hidden containers is not listed.
  let showHidden = store.get("cui-dk-show-hidden", false) === true;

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
    for (const t of document.querySelectorAll("#cui-nw .cui-dk-table")) {
      const r = t.getBoundingClientRect();
      const h = t.tHead?.offsetHeight || 0;
      t.classList.toggle("cui-dk-stuck", r.height > 0 && r.top < stickyTop - 0.5 && r.bottom > stickyTop + h);
    }
  };
  window.addEventListener("scroll", () => (stuckFrame ||= requestAnimationFrame(markStuck)), { passive: true });
  const expanded = new Set();

  // ---- traffic: In / Out per network (api nw_io_all every 3 s while the tab is on screen),
  // rates from the difference; history kept for every network so a detail opens with its
  // graphs already drawn. Meters use the Containers tab's log scale (1 KB/s .. 1 GB/s).
  const IO_EVERY = 3000;
  const IO_MAX = 300; // 15 min
  const IO_FLOOR = 64 * 1024;
  const RATE_UNITS = ["B/s", "KB/s", "MB/s", "GB/s"];
  const fmtRate = (b) => {
    let i = 0;
    while (b >= 1000 && i < RATE_UNITS.length - 1) {
      b /= 1000;
      i++;
    }
    return `${b >= 100 || i === 0 ? Math.round(b) : b.toFixed(1)} ${RATE_UNITS[i]}`;
  };
  const fmtBytes = (b) => {
    const u = ["B", "KiB", "MiB", "GiB", "TiB"];
    let i = 0;
    while (b >= 1024 && i < u.length - 1) {
      b /= 1024;
      i++;
    }
    return `${b >= 100 || i === 0 ? Math.round(b) : b.toFixed(1)} ${u[i]}`;
  };
  const ioWidth = (b) => `${b > 1000 ? Math.min(100, (Math.log10(b / 1000) / 6) * 100).toFixed(1) : 0}%`;
  const meter = (key) =>
    `<div class="usage-disk"><span data-fill="${esc(key)}" style="width:0;visibility:hidden"></span><span data-text="${esc(key)}">–</span></div>`;
  const ioRate = new Map(); // id -> {i, o}
  const ioHist = new Map(); // id -> {ih: [], oh: []}
  let ioPrev = null;
  async function pollIo() {
    try {
      const r = await fetch(`${cfg.api}?action=nw_io_all`, { credentials: "same-origin" });
      if (!r.ok) return;
      const j = await r.json();
      if (ioPrev) {
        const dt = Math.max(0.2, j.ts - ioPrev.ts);
        ioRate.clear();
        for (const [id, [bi, bo]] of Object.entries(j.io)) {
          const p = ioPrev.io[id];
          if (!p) continue;
          const rate = { i: Math.max(0, (bi - p[0]) / dt), o: Math.max(0, (bo - p[1]) / dt) };
          ioRate.set(id, rate);
          let h = ioHist.get(id);
          if (!h) ioHist.set(id, (h = { ih: [], oh: [] }));
          h.ih.push(rate.i);
          h.oh.push(rate.o);
          if (h.ih.length > IO_MAX) {
            h.ih.shift();
            h.oh.shift();
          }
        }
      }
      ioPrev = j;
      paintIo();
      for (const id of expanded) {
        const card = body.querySelector(`[data-traffic="${CSS.escape(id)}"]`);
        const n = byId(id);
        if (card && n) card.outerHTML = trafficCard(n);
      }
    } catch {}
  }
  function paintIo() {
    if (!data || !ioPrev) return;
    const set = (key, rate, known) => {
      const f = body.querySelector(`[data-fill="${CSS.escape(key)}"]`);
      const t = body.querySelector(`[data-text="${CSS.escape(key)}"]`);
      if (f) {
        f.style.width = ioWidth(rate);
        f.style.visibility = rate > 1000 ? "" : "hidden";
      }
      const txt = known ? fmtRate(rate) : "–";
      if (t && t.textContent !== txt) t.textContent = txt;
    };
    const sums = new Map();
    for (const n of viewNets()) {
      const r = ioRate.get(n.id);
      set(`${n.id}:i`, r?.i || 0, !!r);
      set(`${n.id}:o`, r?.o || 0, !!r);
      const s = sums.get(n.kind) || { i: 0, o: 0, any: false };
      s.i += r?.i || 0;
      s.o += r?.o || 0;
      s.any ||= !!r;
      sums.set(n.kind, s);
    }
    for (const [k, s] of sums) {
      set(`g:${k}:i`, s.i, s.any);
      set(`g:${k}:o`, s.o, s.any);
    }
  }
  // the detail's Traffic card: In over Out, each on its own scale (same graphs as a
  // container's Network card)
  const spark = (vals, cls, label) => {
    const lab = `<span class="cui-dk-spark-label">${label}</span>`;
    if (vals.length < 2) return `<div class="cui-dk-sparkwell cui-dk-sparkwell-half cui-dk-spark-empty cui-dk-muted">${lab}collecting…</div>`;
    const max = Math.max(IO_FLOOR, ...vals) * 1.25;
    const step = 100 / (vals.length - 1);
    const pts = vals.map((v, i) => `${(i * step).toFixed(2)},${(40 - (v / max) * 38).toFixed(1)}`).join(" ");
    const g = `cui-nw-g-${cls}`;
    return (
      `<div class="cui-dk-sparkwell cui-dk-sparkwell-half">${lab}<svg class="cui-dk-spark ${cls}" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true">` +
      `<defs><linearGradient id="${g}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="currentColor" stop-opacity="0.85"/>` +
      `<stop offset="1" stop-color="currentColor" stop-opacity="0.18"/></linearGradient></defs>` +
      `<polygon points="0,40 ${pts} 100,40" fill="url(#${g})"/>` +
      `<polyline class="cui-dk-spark-line" points="${pts}"/><polyline class="cui-dk-spark-gloss" points="${pts}"/></svg></div>`
    );
  };
  function trafficCard(n) {
    const h = ioHist.get(n.id);
    const r = ioRate.get(n.id);
    const len = h?.ih.length || 0;
    const secs = len > 1 ? ((len - 1) * IO_EVERY) / 1000 : 0;
    const span = secs >= 60 ? `last ${Math.round(secs / 60)} min` : secs ? `last ${Math.round(secs)} s` : "";
    const how =
      n.driver === "bridge"
        ? "All its containers' traffic, between them included"
        : ["macvlan", "ipvlan"].includes(n.driver)
          ? `The whole VLAN through ${esc(n.parent || "its interface")}`
          : "";
    const inner =
      n.driver === "bridge" || ["macvlan", "ipvlan"].includes(n.driver)
        ? spark(h?.ih || [], "cui-dk-spark-netin", `In <b>${fmtRate(r?.i || 0)}</b>`) +
          spark(h?.oh || [], "cui-dk-spark-netout", `Out <b>${fmtRate(r?.o || 0)}</b>`) +
          `<div class="cui-dk-muted cui-dk-total">${how}</div>`
        : `<div class="cui-dk-muted">No traffic counters for a ${esc(n.driver)} network</div>`;
    return (
      `<div class="cui-dk-card cui-dk-res cui-nw-traffic" data-traffic="${esc(n.id)}"><div class="cui-dk-card-title"><i class="fa fa-exchange"></i>Traffic` +
      `<span class="cui-dk-muted cui-dk-res-span">${span}</span></div>${inner}</div>`
    );
  }

  async function load() {
    try {
      const r = await fetch(`${cfg.api}?action=networks`, { credentials: "same-origin" });
      if (!r.ok) throw new Error(r.status);
      const j = await r.json();
      const key = JSON.stringify(j);
      if (key === dataKey) return;
      dataKey = key;
      data = j;
      fillParents();
      render();
    } catch (e) {
      if (!data) body.innerHTML = `<tr><td colspan="9" class="cui-dk-empty">Could not load networks (${esc(e.message)}).</td></tr>`;
    }
  }

  // the networks as this view shows them (hidden members removed while Show Hidden is off)
  const viewNets = () => {
    if (showHidden) return data.networks;
    const out = [];
    for (const n of data.networks) {
      const containers = n.containers.filter((c) => !c.hidden);
      // a stack or shared network only hidden containers use is hidden too; Docker's own
      // networks and the host ones (macvlan / ipvlan) stay, with their member list filtered
      if (n.containers.length && !containers.length && (n.kind === "stack" || n.kind === "shared")) continue;
      if (containers.length === n.containers.length) {
        out.push(n);
        continue;
      }
      const users = [...new Set(containers.map((c) => c.project || c.name))].sort();
      out.push({ ...n, containers, users });
    }
    return out;
  };

  const matches = (n) => {
    if (filter === "used" && !n.containers.length) return false;
    if (filter === "unused" && n.containers.length) return false;
    if (!query) return true;
    return [n.name, n.driver, n.subnet, n.gateway, n.parent, n.project, ...n.containers.map((c) => c.name), ...n.containers.map((c) => c.ip)].some((v) => v && String(v).toLowerCase().includes(query));
  };
  const driverText = (n) => (n.parent ? `${n.driver} on ${n.parent}` : n.driver);
  const more = (title) => `<button type="button" class="cui-dk-ico cui-dk-more" data-menu="1" title="${esc(title)}" aria-label="${esc(title)}" aria-haspopup="menu"><i class="fa fa-sitemap"></i></button>`;

  function render() {
    if (!data) return;
    const rows = [];
    let shown = 0;
    const nets = viewNets();
    for (const [kind, label, hint, icon] of KINDS) {
      const all = nets.filter((n) => n.kind === kind);
      const list = all.filter(matches);
      if (!list.length) continue;
      shown += list.length;
      const open = !collapsed.has(kind) || query;
      const used = all.filter((n) => n.containers.length).length;
      rows.push(
        `<tr class="cui-dk-group${open ? " open" : ""}" data-group="${kind}">` +
          `<td class="cui-nw-c-name" colspan="4">${CHEV}<i class="fa ${icon} cui-nw-kind"></i><strong>${label}</strong>` +
          `<span class="cui-dk-badge">${all.length}</span><span class="cui-dk-muted cui-nw-hint">${hint}</span></td>` +
          `<td class="cui-nw-c-count">${used} in use</td>` +
          `<td class="cui-nw-c-in">${meter(`g:${kind}:i`)}</td><td class="cui-nw-c-out">${meter(`g:${kind}:o`)}</td><td colspan="2"></td></tr>`,
      );
      if (!open) continue;
      for (const n of list) {
        const run = n.containers.filter((c) => c.state === "running").length;
        const users = n.users.length ? n.users.map((u) => `<span class="cui-dk-chip">${esc(u)}</span>`).join(" ") : `<span class="cui-dk-muted">–</span>`;
        rows.push(
          `<tr class="cui-dk-row${expanded.has(n.id) ? " cui-dk-open" : ""}" data-id="${esc(n.id)}">` +
            `<td class="cui-nw-c-name"><span class="cui-nw-name">${esc(n.name)}</span>${n.internal ? ` <span class="cui-dk-chip">internal</span>` : ""}${n.ipv6 ? ` <span class="cui-dk-chip">IPv6</span>` : ""}</td>` +
            `<td class="cui-nw-c-driver">${esc(driverText(n))}</td>` +
            `<td class="cui-nw-c-subnet cui-dk-mono">${esc(n.subnet || "–")}</td>` +
            `<td class="cui-nw-c-gw cui-dk-mono">${esc(n.gateway || "–")}</td>` +
            `<td class="cui-nw-c-count">${n.containers.length ? `${run} / ${n.containers.length}` : `<span class="cui-dk-muted">0</span>`}</td>` +
            `<td class="cui-nw-c-in">${meter(`${n.id}:i`)}</td><td class="cui-nw-c-out">${meter(`${n.id}:o`)}</td>` +
            `<td class="cui-nw-c-users">${users}</td>` +
            `<td class="cui-dk-c-act">${more("Network Actions")}</td></tr>`,
        );
        if (expanded.has(n.id)) rows.push(`<tr class="cui-dk-detail" data-for="${esc(n.id)}"><td colspan="9">${detailHtml(n)}</td></tr>`);
      }
    }
    body.innerHTML = rows.length ? rows.join("") : `<tr><td colspan="9" class="cui-dk-empty">No networks match.</td></tr>`;
    markActive();
    paintIo();
  }

  function detailHtml(n) {
    const facts = [
      ["ID", `<span class="cui-dk-mono">${esc(n.id)}</span>`],
      ["Driver", esc(driverText(n))],
      ["Subnet", `<span class="cui-dk-mono">${esc(n.subnet || "–")}</span>${n.range ? ` <span class="cui-dk-muted">range ${esc(n.range)}</span>` : ""}`],
      ["Gateway", `<span class="cui-dk-mono">${esc(n.gateway || "–")}</span>`],
      ...(n.subnet6 ? [["IPv6", `<span class="cui-dk-mono">${esc(n.subnet6)}</span>`]] : []),
      ["Owner", esc(n.project ? `${n.project} stack` : n.kind === "builtin" ? "Docker" : n.kind === "host" ? "Unraid / host" : "None (created on its own)")],
      ["Created", esc(n.created ? new Date(n.created).toLocaleString() : "–")],
      ["Delete", n.protect ? `<span class="cui-dk-muted">${esc(n.protect)}</span>` : "Allowed (unused)"],
    ];
    const info =
      `<div class="cui-dk-card"><div class="cui-dk-card-title"><i class="fa fa-sitemap"></i>${esc(n.name)}</div>` +
      `<div class="cui-dk-facts">${facts.map(([k, v]) => `<div class="cui-dk-k">${k}</div><div class="cui-dk-v">${v}</div>`).join("")}</div></div>`;
    const members = n.containers.length
      ? `<table class="cui-dk-kv"><thead><tr><th>Container</th><th>State</th><th>IPv4</th><th>MAC</th><th>Aliases</th></tr></thead><tbody>` +
        n.containers
          .slice()
          .sort((a, b) => a.name.localeCompare(b.name))
          .map(
            (c) =>
              `<tr><td>${esc(c.name)}</td><td><span class="cui-dk-dot cui-dk-${c.state === "running" ? "ok" : "off"}"></span>${esc(c.state)}</td>` +
              `<td class="cui-dk-mono">${c.ip ? esc(c.ip + (c.prefix ? `/${c.prefix}` : "")) : "–"}</td><td class="cui-dk-mono">${esc(c.mac || "–")}</td>` +
              `<td>${esc(c.aliases.filter((a) => a !== c.id).join(", ") || "–")}</td></tr>`,
          )
          .join("") +
        `</tbody></table>`
      : `<div class="cui-dk-muted">No container uses this network.</div>`;
    return `<div class="cui-dk-cards cui-nw-cards">${info}${trafficCard(n)}<div class="cui-dk-card cui-nw-members"><div class="cui-dk-card-title"><i class="fa fa-cube"></i>Containers</div>${members}</div></div>`;
  }

  // ---- toolbar ----------------------------------------------------------------------------
  let searchTimer;
  $("cui-nw-search").addEventListener("input", (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      query = e.target.value.trim().toLowerCase();
      render();
    }, 120);
  });
  const filterButtons = document.querySelectorAll("#cui-nw-filter button");
  const setFilter = (f) => {
    filter = f;
    store.set("cui-nw-filter", f);
    for (const b of filterButtons) b.classList.toggle("active", b.dataset.filter === f);
    render();
  };
  for (const b of filterButtons) b.addEventListener("click", () => setFilter(b.dataset.filter));
  setFilter(filter);
  // toolbar too wide for its row: labels give way first (source and Collapse buttons show
  // their icons only; the names stay as tooltips), then the bar wraps onto more lines.
  // Measured, not a fixed breakpoint: same helper as docker.js.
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
  const toolbar = document.querySelector("#cui-nw .cui-dk-toolbar");
  watchToolbar(toolbar);

  $("cui-nw-toggle-all").addEventListener("click", (e) => {
    const allClosed = KINDS.every(([k]) => collapsed.has(k));
    collapsed.clear();
    if (!allClosed) for (const [k] of KINDS) collapsed.add(k);
    store.set("cui-nw-collapsed", [...collapsed]);
    const btn = e.currentTarget;
    const label = allClosed ? "Collapse All Networks" : "Expand All Networks";
    btn.title = label;
    btn.setAttribute("aria-label", label);
    btn.querySelector("i").className = `fa ${allClosed ? "fa-compress" : "fa-expand"}`;
    render();
  });

  // Show Hidden: the same eye as on the Containers view, one setting for both
  const hiddenBtn = document.querySelector("#cui-nw .cui-dk-hidden-btn");
  function paintHiddenButton() {
    if (!hiddenBtn) return;
    const label = showHidden ? "Hide Hidden Containers" : "Show Hidden Containers";
    hiddenBtn.title = label;
    hiddenBtn.setAttribute("aria-label", label);
    hiddenBtn.setAttribute("aria-pressed", String(showHidden));
    hiddenBtn.querySelector("i").className = `fa ${showHidden ? "fa-eye" : "fa-eye-slash"}`;
  }
  paintHiddenButton();
  hiddenBtn?.addEventListener("click", () => {
    store.set("cui-dk-show-hidden", !showHidden);
    document.dispatchEvent(new CustomEvent("cui-show-hidden", { detail: !showHidden }));
  });
  document.addEventListener("cui-show-hidden", (e) => {
    showHidden = e.detail === true;
    paintHiddenButton();
    render();
  });

  // ---- rows: group open / close, row click = details ----------------------------------------
  body.addEventListener("click", (e) => {
    const g = e.target.closest("tr.cui-dk-group");
    if (g && !e.target.closest("a, button")) {
      const k = g.dataset.group;
      if (collapsed.has(k)) collapsed.delete(k);
      else collapsed.add(k);
      store.set("cui-nw-collapsed", [...collapsed]);
      return render();
    }
    const more = e.target.closest(".cui-dk-more");
    if (more) {
      e.stopPropagation();
      const tr = more.closest("tr");
      if (menuEl && menuEl.dataset.for === tr.dataset.id) return closeMenu();
      return openMenu(more, tr.dataset.id);
    }
    const tr = e.target.closest("tr.cui-dk-row");
    if (tr && !e.target.closest("a, button, input") && !String(window.getSelection?.() || "")) toggle(tr.dataset.id);
  });
  function toggle(id) {
    if (expanded.has(id)) expanded.delete(id);
    else expanded.add(id);
    render();
  }

  // ---- menu -------------------------------------------------------------------------------
  let menuEl = null;
  let activeKey = null;
  function markActive() {
    for (const tr of body.querySelectorAll("tr.cui-dk-active")) tr.classList.remove("cui-dk-active");
    if (activeKey) body.querySelector(`tr.cui-dk-row[data-id="${CSS.escape(activeKey)}"]`)?.classList.add("cui-dk-active");
  }
  function closeMenu() {
    menuEl?.remove();
    menuEl = null;
    activeKey = null;
    markActive();
  }
  const byId = (id) => data?.networks.find((n) => n.id === id);
  // the Docker Networks plugin's tab (last "Networks" tab): attaching containers there keeps
  // Unraid templates in step; shown again for the moment if it was hidden
  function openPluginTab() {
    const tabs = [...document.querySelectorAll('nav.tabs [role="tab"], .tabs [role="tab"]')].filter((t) => t.textContent.trim() === "Networks");
    const theirs = tabs.length > 1 ? tabs.at(-1) : null;
    if (!theirs) return;
    theirs.style.display = "";
    theirs.click();
  }
  function items(n) {
    const out = [{ icon: expanded.has(n.id) ? "chevron-up" : "chevron-down", text: expanded.has(n.id) ? "Hide Details" : "Details", run: () => toggle(n.id) }, "-"];
    out.push({ icon: "clipboard", text: "Copy Name", run: () => navigator.clipboard?.writeText(n.name).then(() => toast(`Copied ${n.name}`, "ok")) });
    if (n.subnet) out.push({ icon: "clipboard", text: "Copy Subnet", run: () => navigator.clipboard?.writeText(n.subnet).then(() => toast(`Copied ${n.subnet}`, "ok")) });
    if (n.kind !== "builtin" && n.kind !== "stack" && hasPlugin()) out.push("-", { icon: "exchange", text: "Attach Containers", run: openPluginTab });
    out.push("-");
    if (n.protect) out.push({ note: `Can't delete: ${n.protect}.` });
    else out.push({ icon: "trash", text: "Delete Network", run: () => del(n) });
    return out;
  }
  const hasPlugin = () => [...document.querySelectorAll('nav.tabs [role="tab"], .tabs [role="tab"]')].filter((t) => t.textContent.trim() === "Networks").length > 1;
  function openMenu(btn, id) {
    closeMenu();
    const n = byId(id);
    if (!n) return;
    menuEl = document.createElement("div");
    menuEl.className = "cui-dk-menu";
    menuEl.setAttribute("role", "menu");
    menuEl.dataset.for = id;
    for (const it of items(n)) {
      if (it.note) {
        const d = document.createElement("div");
        d.className = "cui-dk-menu-note";
        d.textContent = it.note;
        menuEl.append(d);
        continue;
      }
      if (it === "-") {
        if (menuEl.lastChild?.tagName === "BUTTON") menuEl.append(document.createElement("hr"));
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
    const h = menuEl.offsetHeight;
    const top = r.bottom + 4 + h > window.innerHeight ? r.top - h - 4 : r.bottom + 4;
    menuEl.style.top = `${Math.max(4, top)}px`;
    menuEl.style.left = `${Math.max(4, r.right - menuEl.offsetWidth)}px`;
    activeKey = id;
    markActive();
  }
  document.addEventListener("click", (e) => {
    if (menuEl && !menuEl.contains(e.target) && !e.target.closest(".cui-dk-more")) closeMenu();
  });
  document.addEventListener("keydown", (e) => e.key === "Escape" && closeMenu());
  window.addEventListener("scroll", closeMenu, { passive: true });

  // ---- actions ------------------------------------------------------------------------------
  const post = async (fields) => {
    const body = new URLSearchParams({ ...fields, csrf_token: window.csrf_token || "" });
    const r = await fetch(cfg.api, { method: "POST", body, credentials: "same-origin" });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) throw new Error(j.error || r.status);
    return j;
  };
  function confirmThen(title, text, ok, fn) {
    if (typeof swal === "function") swal({ title, text, type: "warning", showCancelButton: true, confirmButtonText: ok, cancelButtonText: "Cancel" }, (yes) => yes && fn());
    else if (window.confirm(`${title}\n${text}`)) fn();
  }
  function del(n) {
    confirmThen(`Delete ${n.name}?`, "No container uses it. It can be created again later.", "Delete", async () => {
      try {
        await post({ action: "network_delete", id: n.id });
        toast(`${n.name}: deleted`, "ok");
        expanded.delete(n.id);
        await load();
      } catch (e) {
        toast(`${n.name}: ${e.message}`, "bad");
      }
    });
  }

  // create form
  const form = $("cui-nw-create");
  function fillParents() {
    const sel = form.elements.parent;
    if (sel.options.length) return;
    sel.innerHTML = (data.interfaces || []).map((i) => `<option>${esc(i)}</option>`).join("");
  }
  $("cui-nw-create-btn").addEventListener("click", () => {
    form.hidden = !form.hidden;
    if (!form.hidden) form.elements.name.focus();
  });
  $("cui-nw-create-cancel").addEventListener("click", () => {
    form.reset();
    form.hidden = true;
  });
  form.elements.driver.addEventListener("change", () => {
    form.querySelector(".cui-nw-parent").hidden = form.elements.driver.value === "bridge";
  });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const msg = $("cui-nw-create-msg");
    const f = Object.fromEntries(new FormData(form));
    msg.textContent = "Creating…";
    msg.classList.remove("cui-dk-bad-text");
    try {
      await post({ action: "network_create", ...f, internal: form.elements.internal.checked ? "1" : "" });
      toast(`${f.name}: created`, "ok");
      form.reset();
      form.hidden = true;
      msg.textContent = "";
      await load();
    } catch (err) {
      msg.textContent = err.message;
      msg.classList.add("cui-dk-bad-text");
    }
  });

  // notice in the corner (same as the Containers tab)
  let toastEl = null;
  let toastTimer;
  function toast(text, tone = "ok") {
    toastEl?.remove();
    clearTimeout(toastTimer);
    toastEl = document.createElement("div");
    toastEl.className = `cui-dk-toast cui-dk-${tone}`;
    toastEl.innerHTML = `<i class="fa fa-${tone === "ok" ? "check-circle" : "times-circle"}"></i>${esc(text)}`;
    toastEl.addEventListener("click", () => toastEl?.remove());
    document.body.append(toastEl);
    toastTimer = setTimeout(() => toastEl?.remove(), 4000);
  }

  // poll only while this tab is on screen (Unraid hides unselected tabs with display:none)
  const root = body.closest("table");
  const shown = () => !document.hidden && root.getClientRects().length > 0;
  load();
  setInterval(() => {
    if (shown() && !menuEl) load();
  }, 15000);
  pollIo();
  setInterval(() => {
    if (shown()) pollIo();
  }, IO_EVERY);
  let wasShown = shown();
  const recheck = () => {
    const now = shown();
    if (now && !wasShown) {
      if (!menuEl) load();
      pollIo();
    }
    wasShown = now;
  };
  document.addEventListener("visibilitychange", recheck);
  new IntersectionObserver(recheck).observe(root);
})();
