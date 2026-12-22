/* Frosted Glass - theme JS (built from js/, do not edit) */

/* ---- ca-json-fix.js ---- */
// Apps (Community Applications) bug workaround: CA's exec.php answers every view with JSON,
// labelled application/json, except the Repositories view (get_content, category "repos"),
// which comes back as text/html. jQuery then hands CA's code a string, result.display is
// undefined and the view stays on the previous cards under a "Repositories" title.
// For CA's exec.php only: an answer labelled HTML that is really JSON is decoded as JSON.
// Harmless once CA fixes the header (the converter is then never used).
// (To report upstream to CA's author; found 2026-11-25.)
(() => {
  const $ = window.jQuery;
  if (!$?.ajaxPrefilter) return;
  const exec = "/plugins/community.applications/include/exec.php";
  $.ajaxPrefilter((options) => {
    if (!options.url?.includes(exec) || options.dataType) return;
    options.converters = {
      ...options.converters,
      "text html": (text) => {
        const t = typeof text === "string" ? text.trimStart() : "";
        if (t.startsWith("{")) {
          try {
            return JSON.parse(t);
          } catch {
            // not JSON after all: keep the text
          }
        }
        return text;
      },
    };
  });
})();


/* ---- ca-menu-open.js ---- */
// Apps (Community Applications): the parent of an open sub-menu reads as open
// (plugins/_community-applications). CA opens / closes a sub-menu with an inline style on
// the li.subCategory after it, so the parent is marked here (li.caMenuItem.fg-ca-open)
// rather than in CSS: a [style] test inside :has() makes Chrome restyle the whole page on
// every inline style change anywhere.
(() => {
  const start = () => {
    const menu = document.querySelector("#mobileMenu .menuItems");
    if (!menu) return;
    const sync = () => {
      for (const sub of menu.querySelectorAll("li.subCategory")) {
        const parent = sub.previousElementSibling;
        if (!parent?.matches("li.caMenuItem")) continue;
        const open = !(sub.getAttribute("style") || "").includes("none");
        parent.classList.toggle("fg-ca-open", open);
      }
    };
    new MutationObserver(sync).observe(menu, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["style"],
    });
    sync();
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();


/* ---- ca-search.js ---- */
// Apps (Community Applications): the search field sat alone in a bar above the page panel.
// It moves to the top of the left menu, inside the panel (same element, so CA's own
// handlers keep working). The bar keeps CA's other tools (Results Per Page, the view's
// name: moving those broke CA's view switch); CSS lays it over the panel's top right, and
// it is hidden while it has nothing to show (home page).
// The view's name is shown as a title at the top left of the cards' area, above Sort By:
// a copy (.fg-ca-title), kept in sync with CA's label, which stays in the bar but hidden.
(() => {
  const visible = (e) =>
    getComputedStyle(e).display !== "none" &&
    !e.classList.contains("ca_hide") &&
    e.textContent.trim();

  const start = () => {
    const filter = document.getElementById("searchFilter");
    const menu = document.querySelector("#mobileMenu .menuItems");
    const holder = document.querySelector(".searchAreaHolder");
    const area = holder?.querySelector(".searchArea");
    if (!filter || !menu || !area) return;
    const box = document.createElement("div");
    box.className = "fg-ca-search";
    box.appendChild(filter);
    menu.prepend(box);

    // Sort By options in one glass segmented bar (like the Top Processes CPU / MEM switch):
    // CA binds them directly by class and toggles .enabledIcon, so wrapping them is safe
    const sortLinks = document.querySelectorAll("#sortIconArea > a.sortIcons");
    if (sortLinks.length) {
      const seg = document.createElement("span");
      seg.className = "fg-ca-sort";
      sortLinks[0].before(seg);
      seg.append(...sortLinks);
    }

    // Results Per Page menu: Unraid opens it at the click point (clamped 168px from the
    // window's edge); placed directly under the button instead, right edges lined up
    document.addEventListener("click", (e) => {
      const btn = e.target.closest?.("#maxPerPage");
      if (!btn) return;
      requestAnimationFrame(() => {
        const menu = document.getElementById("dropdown-maxPerPage");
        if (!menu) return;
        const b = btn.getBoundingClientRect();
        menu.classList.remove("right", "dropdown-context-up");
        // (not displayed yet, so no width to read: CSS shifts it back by its own width)
        menu.style.left = `${Math.round(b.right + window.scrollX)}px`;
        menu.style.top = `${Math.round(b.bottom + window.scrollY)}px`;
      });
    });

    const title = document.createElement("h2");
    title.className = "fg-ca-title";
    const sort = document.getElementById("sortIconArea");
    const main = sort?.parentElement ?? document.querySelector(".ca_display_area > .mainArea");
    main?.prepend(title);

    const sync = () => {
      const shown = [...area.children].filter(visible);
      holder.classList.toggle("fg-ca-empty", shown.length === 0);
      const label = shown.find((e) => e.classList.contains("category"));
      const text = label ? label.textContent.trim() : "";
      if (title.textContent !== text) title.textContent = text;
      // CA shows Sort By as soon as a view is clicked and fills in its name ~0.4s later
      // (with the results): the title's line is kept from the start, so nothing jumps
      const sortShown = sort && getComputedStyle(sort).display !== "none";
      title.hidden = !text && !sortShown;
      // the bar sits on the title's line, else on the Sort By line; with neither (a view
      // without a name or sort) the cards keep a free line for it
      document.documentElement.classList.toggle(
        "fg-ca-bar-line",
        shown.length > 0 && !text && !sortShown,
      );
    };
    new MutationObserver(sync).observe(area, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["class", "style"],
    });
    if (sort)
      new MutationObserver(sync).observe(sort, {
        attributes: true,
        attributeFilter: ["style", "class"],
      });
    sync();

    // CA's alternate view (Change Log, Credits, Statistics) becomes a modal: moved to the
    // end of <body> (inside the page panel it stayed under the nav); CA finds it by id and
    // binds Close directly, so the move is safe. A click on the backdrop closes it.
    const sheet = document.getElementById("alternateView");
    if (sheet) {
      document.body.appendChild(sheet);
      // CA reuses the same scrolling box: each opening starts at the top, not where the
      // previous view was left
      let open = false;
      new MutationObserver(() => {
        const shown = getComputedStyle(sheet).display !== "none";
        if (shown && !open) {
          const area = sheet.querySelector(".alternateViewContent");
          if (area) area.scrollTop = 0;
        }
        open = shown;
      }).observe(sheet, { attributes: true, attributeFilter: ["style", "class"] });
      // (the dialog box is the layer's ::before: a click in its 12px edge, around the
      // scrolling area, also targets the layer, so check the point against the box)
      sheet.addEventListener("click", (e) => {
        if (e.target !== sheet) return;
        const r = sheet.querySelector(".alternateViewContent")?.getBoundingClientRect();
        const inset = 12;
        const inBox =
          r &&
          e.clientX >= r.left - inset &&
          e.clientX <= r.right + inset &&
          e.clientY >= r.top - inset &&
          e.clientY <= r.bottom + inset;
        if (!inBox) sheet.querySelector(".alternateViewClose")?.click();
      });
    }
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();


/* ---- dialog-buttons.js ---- */
// Dialogs (SweetAlert2): with a Cancel button, Confirm is the highlighted choice
// (components/_forms). SweetAlert shows / hides Cancel with an inline style, so the row is
// marked here (.swal2-actions.fg-has-cancel) rather than in CSS: a [style] test inside
// :has() makes Chrome restyle the whole page on every inline style change anywhere (the
// Dashboard's animated CPU bars froze the page for seconds).
(() => {
  const sync = (actions) => {
    const cancel = actions.querySelector(".swal2-cancel");
    actions.classList.toggle(
      "fg-has-cancel",
      !!cancel && getComputedStyle(cancel).display !== "none",
    );
  };
  const watch = (root) => {
    for (const actions of root.querySelectorAll(".swal2-actions")) {
      if (!actions.dataset.fgCancel) {
        actions.dataset.fgCancel = "1";
        const cancel = actions.querySelector(".swal2-cancel");
        if (cancel)
          new MutationObserver(() => sync(actions)).observe(cancel, {
            attributes: true,
            attributeFilter: ["style", "class"],
          });
      }
      sync(actions);
    }
  };
  const start = () => {
    // SweetAlert adds its container to <body> when a dialog opens
    new MutationObserver((list) => {
      for (const m of list) for (const n of m.addedNodes) if (n.nodeType === 1) watch(n);
    }).observe(document.body, { childList: true });
    watch(document);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();


/* ---- disk-location-layout.js ---- */
// Disk Location > Layout (page_layout.php): every group was a column of one table row, with
// a column of huge icon buttons (delete, swap with the next group; after the last group:
// add a group, save) between them. The row ran off the page, and a group with many trays
// (its bypass preview is one cell per tray) left a wide gap. Rebuilt as cards that wrap:
// - each group's fields in a card (.fg-dl-card), delete + swap as small icon buttons in
//   its top right corner (.fg-dl-card-actions);
// - Add Group / Save as labelled buttons under the cards (.fg-dl-layout-actions).
// Same elements, moved inside the same form (the buttons are plain submit buttons with a
// name / value: they keep working). No plugin script depends on this markup.
(() => {
  const LABELS = { group_add: "Add Group", save_groupsettings: "Save" };
  const start = () => {
    const first = document.querySelector('input[name^="group_name["]');
    const inner = first?.closest("table");
    if (!inner || inner.dataset.lgDone) return;
    inner.dataset.lgDone = "1";
    const grid = document.createElement("div");
    grid.className = "fg-dl-layout";
    const actions = document.createElement("div");
    actions.className = "fg-dl-layout-actions";
    let card = null;
    for (const cell of [...(inner.rows[0]?.cells ?? [])]) {
      if (cell.querySelector('input[name^="group_name["]')) {
        card = document.createElement("div");
        card.className = "fg-dl-card";
        card.append(...cell.childNodes);
        grid.append(card);
        continue;
      }
      // a buttons column: delete / swap belong to the group before it
      const bar = document.createElement("div");
      bar.className = "fg-dl-card-actions";
      for (const btn of cell.querySelectorAll("button")) {
        const label = LABELS[btn.name];
        if (label) {
          const span = document.createElement("span");
          span.textContent = label;
          btn.append(span);
          actions.append(btn);
        } else {
          if (btn.name === "group_swap") btn.title = "Swap with the next group";
          bar.append(btn);
        }
      }
      if (card && bar.children.length) card.prepend(bar);
    }
    inner.replaceWith(grid);
    if (actions.children.length) grid.after(actions);
    // the plugin's outer tables shrank to the widest card (cards stacked in one column):
    // full width (their padding kept: the title sits where the other tabs' titles sit)
    for (let t = grid.closest("table"); t; t = t.parentElement.closest("table"))
      t.classList.add("fg-dl-layout-outer");
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();


/* ---- disk-location.js ---- */
// Disk Location (Tools page): an icon before each drive group's title, chosen from its
// name (the groups are named in the plugin's settings): parity, cache / NVMe / m2 pools,
// unassigned drives, anything else = an enclosure / server.
(() => {
  const ICONS = [
    [/parity/i, "fa-shield"],
    [/cache|nvme|m\.?2|ssd|pool/i, "fa-bolt"],
    [/unassigned/i, "fa-inbox"],
  ];
  const start = () => {
    if (!document.querySelector(".dl-group-wrap")) return;
    document.documentElement.classList.add("fg-dl-page");
    // the colour legends (a cell with the plugin's red, inline): marked for their spacing
    // (plugins/_disk-location), not matched in CSS: a [style] test inside :has() makes
    // Chrome restyle the whole page on every inline style change anywhere
    for (const td of document.querySelectorAll('table > tbody > tr > td[style*="#EB4F41" i]'))
      td.closest("table")?.classList.add("fg-dl-legend");
    // Tray Allocations: the 20-column table (2200px) widened the whole page. It scrolls
    // sideways in its own box, and the tables around it take the panel's width.
    // The History table (re-add / delete buttons) gets the same box.
    // The History and Information tables (sortable columns) get the same box.
    const tables = new Set([
      document.querySelector("input.diskLocation")?.closest("table"),
      document.querySelector('button[name="hash_delete"]')?.closest("table"),
      ...[...document.querySelectorAll('button[name="sort"]')].map((b) => b.closest("table")),
    ]);
    for (const table of tables) {
      if (!table || table.parentElement.classList.contains("fg-dl-scroll")) continue;
      const box = document.createElement("div");
      box.className = "fg-dl-scroll";
      table.before(box);
      box.append(table);
      // Information: its title ("Disk Information") sits outside, above the legend: into
      // the box, like "Allocations"
      const title = table.closest("td")?.querySelector(":scope > h2");
      if (title && !title.closest(".fg-dl-scroll") && !table.querySelector("h2")) {
        title.classList.add("fg-dl-box-title");
        box.prepend(title);
      }
      for (let t = box.parentElement.closest("table"); t; t = t.parentElement.closest("table"))
        t.classList.add("fg-dl-outer");
      // the plugin's tables have no <thead>: the column names are a plain row (many cells,
      // no colour: drive rows always have one), titles and notes a single spanning cell
      for (const r of table.rows) {
        if (r.cells.length === 1) r.classList.add("fg-dl-note");
        else if (r.cells.length > 5 && !/background/i.test(r.getAttribute("style") || ""))
          r.classList.add("fg-dl-head");
      }
    }
    // System: the database backups list (checkbox, File, Type, Size, restore; a Total row)
    // was a bare table: the same glass box (as wide as the table), the column names as the
    // header band, a hairline above the total. Its outer tables keep their padding.
    const backups = document.querySelector('input[name="backup_file_list[]"]')?.closest("table");
    if (backups && !backups.parentElement.classList.contains("fg-dl-scroll")) {
      const box = document.createElement("div");
      box.className = "fg-dl-scroll fg-dl-backups";
      backups.before(box);
      box.append(backups);
      const head = backups.rows[0];
      head?.classList.add("fg-dl-head");
      // the header row lacks the restore column's cell: the band stopped short of it
      const cols = Math.max(...[...backups.rows].map((r) => r.cells.length));
      const last = head?.cells[head.cells.length - 1];
      if (last && head.cells.length < cols) last.colSpan += cols - head.cells.length;
      if (/Total size/.test(backups.rows[backups.rows.length - 1]?.textContent || ""))
        backups.rows[backups.rows.length - 1].classList.add("fg-dl-total");
    }
    // save errors: a red <h2>, the messages, a red <hr> and empty lines, straight in the
    // tab: gathered into one alert box (styled in plugins/_disk-location.scss)
    for (const h of document.querySelectorAll('section.tab-content > h2[style*="#FF0000" i]')) {
      const box = document.createElement("div");
      box.className = "fg-dl-alert";
      h.before(box);
      const icon = document.createElement("i");
      icon.className = "fa fa-exclamation-triangle";
      icon.setAttribute("aria-hidden", "true");
      h.prepend(icon);
      let n = h;
      while (n && n.tagName !== "HR") {
        const next = n.nextSibling;
        box.append(n);
        n = next;
      }
      while (
        n &&
        (n.tagName === "HR" || n.tagName === "BR" || (n.nodeType === 3 && !n.textContent.trim()))
      ) {
        const next = n.nextSibling;
        n.remove();
        n = next;
      }
    }
    // drive trays: the plugin writes "<b>Data</b> disk1 sdo 6.0TB 5700 RPM [serial]<br>
    // model<br>role" as one run of text. Rebuilt into labelled lines (the tray element, its
    // id and colour stay: Locate and the status colours keep working):
    //   type + name + role chip / model / device · size · speed · serial
    for (const mid of document.querySelectorAll(".flex-container_h .flex-container-middle_h")) {
      if (mid.dataset.lg) continue;
      mid.dataset.lg = "1";
      const title = mid.querySelector('span[style*="x-large"]');
      if (!title) continue; // an empty bay: nothing to rebuild
      const serialEl = mid.querySelector('span[style*="color"]');
      const serial = serialEl ? serialEl.textContent.trim().replace(/^\[|\]$/g, "") : "";
      // text split on <br>, without the title and serial
      const parts = [""];
      for (const n of mid.childNodes) {
        if (n === title || n === serialEl) continue;
        if (n.nodeName === "BR") parts.push("");
        else parts[parts.length - 1] += n.textContent;
      }
      const [spec = "", model = "", role = ""] = parts.map((t) => t.replace(/\s+/g, " ").trim());
      const m = /^(\S+)\s+(\S+)\s*(.*)$/.exec(spec); // "disk1 sdo 6.0TB 5700 RPM"
      const name = m ? m[1] : spec;
      // "6.0TB 5700 RPM 3.5\"" / "1.0TB NVMe SSD": split before each number, and keep
      // "NVMe SSD" together
      const meta = m ? [m[2], ...m[3].split(/\s+(?=\d|NVMe)/)].filter(Boolean) : [];
      if (serial) meta.push(serial);
      const el = (cls, text) => {
        const e = document.createElement("span");
        e.className = cls;
        e.textContent = text;
        return e;
      };
      const l1 = document.createElement("div");
      l1.className = "fg-dl-l1";
      l1.append(el("fg-dl-type", title ? title.textContent.trim() : ""), el("fg-dl-name", name));
      if (role) l1.append(el("fg-dl-role", role));
      mid.replaceChildren(l1);
      if (model) mid.append(el("fg-dl-model", model));
      if (meta.length) mid.append(el("fg-dl-meta", meta.join(" · ")));
      const tray = mid.closest(".flex-container_h > div");
      tray?.classList.add("fg-dl-tray");
      // status row: the bay number as a badge, then each light with a short label (the
      // plugin's full text stays as the light's tooltip)
      const start = tray?.querySelector(":scope > .flex-container-start");
      if (start) {
        const num = start.querySelector(":scope > b")?.textContent.trim() || "";
        const lights = [...start.querySelectorAll(":scope > a.info")];
        const row = [];
        if (num) row.push(el("fg-dl-bay", num));
        for (const a of lights) {
          const full = a.querySelector("span")?.textContent.trim() || "";
          const short = /active/i.test(full)
            ? "Active"
            : /standby|spun-down/i.test(full)
              ? "Standby"
              : /S\.M\.A\.R\.T:?\s*(\w+)/i.test(full)
                ? `SMART ${full.match(/S\.M\.A\.R\.T:?\s*(\w+)/i)[1]}`
                : /°/.test(full)
                  ? full
                  : /temperature unavailable/i.test(full)
                    ? "No Temp"
                    : full;
          const item = document.createElement("span");
          item.className = "fg-dl-light";
          item.append(a, el("fg-dl-light-t", short));
          row.push(item);
        }
        start.replaceChildren(...row);
      }
    }
    // Configuration: its two columns (Common Configuration / Visible Frontpage Information +
    // Sorting of tables) are bare table cells: each one's content in a glass box
    for (const h of document.querySelectorAll("section.tab-content td > h2")) {
      if (!/^(Common Configuration|Visible Frontpage Information)$/.test(h.textContent.trim()))
        continue;
      const td = h.parentElement;
      if (td.querySelector(":scope > .fg-dl-cfg")) continue;
      const box = document.createElement("div");
      box.className = "fg-dl-cfg";
      box.append(...td.childNodes);
      td.append(box);
      td.classList.add("fg-dl-cfg-cell");
    }
    for (const h of document.querySelectorAll(".dl-group-wrap > h2")) {
      if (h.querySelector(".fg-dl-icon")) continue;
      const name = h.textContent.trim();
      const icon = ICONS.find(([re]) => re.test(name))?.[1] || "fa-server";
      const i = document.createElement("i");
      i.className = `fa ${icon} fg-dl-icon`;
      i.setAttribute("aria-hidden", "true");
      h.prepend(i);
    }
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();


/* ---- nav-scroll.js ---- */
// Pages bar: keep the neighbouring pages reachable when they don't all fit.
// - hovering a page scrolls its cut-off neighbour into view (moving right keeps revealing
//   the next page, moving left the previous one)
// - the mouse wheel scrolls the pages sideways (no Shift needed)
// - leaving the bar brings the current page back into view if it is hidden
// Everything else in the theme is CSS; this needs measurements CSS cannot do.
(() => {
  const EDGE = 48; // the CSS edge fade: treat the faded part as hidden

  const init = () => {
    const menu = document.getElementById("menu");
    const bar = menu?.querySelector(".nav-tile:not(.right)");
    if (!bar || bar.dataset.lgNavScroll) return;
    bar.dataset.lgNavScroll = "1";

    const scrollable = () => bar.scrollWidth > bar.clientWidth + 1;

    // scroll just enough to show `item` clear of the faded edges
    const reveal = (item) => {
      if (!item) return;
      const b = bar.getBoundingClientRect();
      const r = item.getBoundingClientRect();
      if (r.right > b.right - EDGE) {
        bar.scrollBy({ left: r.right - (b.right - EDGE), behavior: "smooth" });
      } else if (r.left < b.left + EDGE) {
        bar.scrollBy({ left: r.left - (b.left + EDGE), behavior: "smooth" });
      }
    };

    bar.addEventListener("pointerover", (e) => {
      const item = e.target.closest(".nav-item");
      if (!item || !scrollable()) return;
      // reveal the next page first; at the end of the list fall back to the previous one
      const next = item.nextElementSibling;
      const prev = item.previousElementSibling;
      const b = bar.getBoundingClientRect();
      if (next && next.getBoundingClientRect().right > b.right - EDGE) reveal(next);
      else if (prev && prev.getBoundingClientRect().left < b.left + EDGE) reveal(prev);
      else reveal(item);
    });

    bar.addEventListener(
      "wheel",
      (e) => {
        if (!scrollable() || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
        e.preventDefault();
        bar.scrollBy({ left: e.deltaY, behavior: "auto" });
      },
      { passive: false },
    );

    menu.addEventListener("pointerleave", () => {
      if (scrollable()) reveal(bar.querySelector(".nav-item.active"));
    });

    // on load, make sure the current page is visible
    if (scrollable()) {
      const active = bar.querySelector(".nav-item.active");
      if (active) {
        const b = bar.getBoundingClientRect();
        const r = active.getBoundingClientRect();
        if (r.right > b.right - EDGE) bar.scrollLeft += r.right - (b.right - EDGE);
      }
    }
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();


/* ---- page-flags.js ---- */
// Page flags on <html> for CSS that would otherwise need html:has(...): an html:has()
// rule makes the browser re-check the whole document on every DOM change (the Docker list
// spent seconds in style recalculation). Set once; the pages are server-rendered.
// - fg-file-manager: File Manager page (Browse.page, #dfm_filter) -> its nav tool selected
// - fg-page-tools: a Tools page (the Tools nav item is the active one) -> forms in boxes
// - fg-auto-update: CA Auto Update Applications (either tab's frequency select) -> its
//   two floated option tables as boxes
(() => {
  const flag = () => {
    document.documentElement.classList.toggle(
      "fg-file-manager",
      !!document.getElementById("dfm_filter"),
    );
    document.documentElement.classList.toggle(
      "fg-page-tools",
      !!document.querySelector('#menu .nav-item.active > a[href="/Tools"]'),
    );
    document.documentElement.classList.toggle(
      "fg-auto-update",
      !!document.querySelector("#pluginCronFrequency, #dockerCronFrequency"),
    );
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", flag);
  else flag();
})();


/* ---- page-title.js ---- */
// Page title in the tab bar of tabbed sub-pages (Settings > Custom UI, Settings > Network
// Settings, Tools > ...): Unraid shows the tabs but not the page's own name, which only
// exists on the parent index page's tile (a[href="/Settings/X"] > span > icon + .PanelText).
// The tile is read once from the parent page (fetched in the background) and remembered per
// browser (localStorage), then "icon Name |" is put at the start of the tab bar. No tile
// found: no title (rather than a guessed name).
(() => {
  const KEY = "fg-page-titles";
  const PARENTS = ["Settings", "Tools"];

  const load = () => {
    try {
      return JSON.parse(localStorage.getItem(KEY)) || {};
    } catch {
      return {};
    }
  };
  const save = (cache) => {
    try {
      localStorage.setItem(KEY, JSON.stringify(cache));
    } catch {
      // private window / blocked storage: the title is fetched again next time
    }
  };

  const render = (bar, title) => {
    let label = bar.querySelector(":scope > .fg-tabs-title");
    if (!label) {
      label = document.createElement("span");
      label.className = "fg-tabs-title";
      bar.prepend(label);
    }
    label.textContent = "";
    if (title.img) {
      const img = document.createElement("img");
      img.src = title.img;
      img.alt = "";
      label.append(img);
    } else if (title.icon) {
      const i = document.createElement("i");
      i.className = title.icon;
      label.append(i);
    }
    label.append(document.createTextNode(title.name));
  };

  const run = async () => {
    const parts = location.pathname.split("/").filter(Boolean);
    if (parts.length < 2 || !PARENTS.includes(parts[0])) return;
    const bar = document.querySelector("#displaybox > nav.tabs > .tabs-container");
    if (!bar) return; // not a tabbed page
    const path = `/${parts[0]}/${parts[1]}`;
    const cache = load();
    if (cache[path]) {
      render(bar, cache[path]);
      return;
    }
    try {
      const res = await fetch(`/${parts[0]}`, { credentials: "same-origin" });
      if (!res.ok) return;
      const doc = new DOMParser().parseFromString(await res.text(), "text/html");
      const tile = doc.querySelector(`.Panel > a[href="${path}"]`);
      const name = tile?.querySelector(".PanelText")?.textContent.trim();
      if (!name) return;
      const img = tile.querySelector("img.PanelImg");
      const icon = tile.querySelector("i.PanelIcon");
      const title = {
        name,
        img: img ? img.getAttribute("src") : "",
        icon: icon ? icon.className.replace("PanelIcon", "").trim() : "",
      };
      cache[path] = title;
      save(cache);
      render(bar, title);
    } catch {
      // offline / unexpected markup: no title
    }
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", run);
  else run();
})();


/* ---- stats-fit.js ---- */
// Stats (dynamix.system.stats): the plugin sizes its Highcharts charts from the tab bar's
// width, but here the content sits in a padded glass panel, so two half-width charts
// (graph3) no longer fit side by side and wrap under each other. Resize each chart to its
// panel: graph3 = half of the row (minus the plugin's 6px gap), the others = full row.
// Charts are rebuilt on each tab switch, so new ones are fitted as they appear.
(() => {
  const start = () => {
    if (!document.querySelector('script[src*="dynamix.system.stats"]')) return;
    let busy = false;
    const fit = () => {
      busy = false;
      const H = window.Highcharts;
      if (!H?.charts) return;
      for (const el of document.querySelectorAll("[data-highcharts-chart]")) {
        if (!el.getClientRects().length) continue;
        const chart = H.charts[+el.dataset.highchartsChart];
        const row = el.parentElement?.clientWidth;
        if (!chart || !row) continue;
        const w = Math.floor(el.classList.contains("graph3") ? (row - 6) / 2 : row);
        if (Math.abs(chart.chartWidth - w) > 1) chart.setSize(w, chart.chartHeight, false);
      }
    };
    const later = () => {
      if (!busy) {
        busy = true;
        requestAnimationFrame(fit);
      }
    };
    new MutationObserver(later).observe(document.getElementById("displaybox") || document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-highcharts-chart"],
    });
    for (const t of document.querySelectorAll('nav.tabs [role="tab"]'))
      t.addEventListener("click", () => setTimeout(later, 50));
    later();
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();


/* ---- sticky-headers.js ---- */
// Sticky table headers: a table panel's header row stays right under the nav bar while the
// page scrolls (components/_sticky-headers). Only where it cannot get in the way:
// - little follows the table on the page (related buttons, a small table: at most AFTER_MAX
//   px; a header pinned over a long stretch of other content would make no sense),
// - a table wider than the window scrolls with the page (page scrollbar, html.fg-sticky-wide),
//   not inside its own box (a scroll box would hold the header inside it),
// - at most two header rows (a filter row under the titles: each pins under the one above).
// Tablesorter's own sticky header (a fixed clone, e.g. System Drivers) is hidden where this
// one runs.
// Custom UI's Containers / Networks views pin their own headers (#cui-dk, #cui-nw); Unraid's
// Docker Containers list (#docker_containers) keeps its own sideways scrolling.
// Classes: fg-sticky (table), fg-sticky-box (its panel: clips instead of scrolling),
// fg-sticky-host (Unraid's .content wrapper, a scroll box otherwise), fg-stuck (pinned now),
// fg-sticky-wide (panel as wide as its table, which is wider than the space it has).
(() => {
  const PANELS = "div.TableContainer, div.TableContainer--no-min-width, #zfs_master_div";
  const AFTER_MAX = 480; // px of visible content allowed after the table (Shares: buttons + the small Disk Shares table)
  let top = 0;

  // under the nav bar: the bottom of #menu's content (without its bottom padding), measured
  // from the element that sticks; 0 when nothing does
  const measure = () => {
    top = 0;
    const menu = document.getElementById("menu");
    for (let el = menu; el && el !== document.body; el = el.parentElement) {
      const cs = getComputedStyle(el);
      if (cs.position === "sticky" || cs.position === "fixed") {
        const pad = parseFloat(getComputedStyle(menu).paddingBottom) || 0;
        top = Math.round(
          (parseFloat(cs.top) || 0) +
            menu.getBoundingClientRect().bottom -
            pad -
            el.getBoundingClientRect().top,
        );
        break;
      }
    }
    document.documentElement.style.setProperty("--fg-sticky-top", `${top}px`);
  };

  const visible = (el) => {
    if (
      el.matches("script, style, template, link, input[type=hidden], .tablesorter-sticky-wrapper")
    )
      return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  // height of the visible content after the panel, up to the page content (#displaybox)
  const contentAfter = (panel) => {
    let total = 0;
    for (
      let node = panel;
      node && node.id !== "displaybox" && node !== document.body;
      node = node.parentElement
    ) {
      for (let s = node.nextElementSibling; s; s = s.nextElementSibling)
        if (visible(s)) total += s.getBoundingClientRect().height;
    }
    return total;
  };

  // the ancestors that are scroll boxes (Unraid's .content wrappers: overflow-x auto for old wide
  // pages): a sticky header would stick inside them. null when one cannot stop being one
  // (its own vertical scrolling, or overflow: hidden, often clipping rounded corners)
  const scrollers = (panel) => {
    const out = [];
    for (let el = panel.parentElement; el && el !== document.body; el = el.parentElement) {
      const cs = getComputedStyle(el);
      const ov = `${cs.overflowX} ${cs.overflowY}`;
      if (/hidden/.test(ov)) return null;
      if (/auto|scroll/.test(ov)) {
        // a box that scrolls vertically on its own (unlocking it would break its scrolling):
        // leave the table as it is. Wider content is fine: it goes to the page's scrollbar
        if (/auto|scroll/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 1) return null;
        out.push(el);
      }
    }
    return out;
  };

  const update = () => {
    measure();
    // start from Unraid's own state, then unlock what each sticky table needs
    for (const el of document.querySelectorAll(".fg-sticky-host"))
      el.classList.remove("fg-sticky-host");
    for (const panel of document.querySelectorAll(PANELS)) {
      if (panel.closest("#cui-dk, #cui-nw") || panel.querySelector("#docker_containers")) continue;
      const table = panel.querySelector(":scope > table:not(.tablesorter-stickyHeader)");
      const head = table?.tHead;
      const rows = head?.rows.length || 0;
      const fits =
        !!table && rows >= 1 && rows <= 2 && visible(panel) && contentAfter(panel) <= AFTER_MAX;
      const hosts = fits ? scrollers(panel) : null;
      const ok = hosts !== null;
      table?.classList.toggle("fg-sticky", ok);
      panel.classList.toggle("fg-sticky-box", ok);
      // wider than its space: the panel takes the table's width (measured, in px: a
      // max-content width would loop with the table's width: 100%) and the page scrolls sideways
      panel.style.removeProperty("min-width");
      const wide = ok && table.offsetWidth > panel.clientWidth + 1;
      if (wide) panel.style.minWidth = `${table.offsetWidth}px`;
      panel.classList.toggle("fg-sticky-wide", wide);
      if (ok) for (const h of hosts) h.classList.add("fg-sticky-host");
      // each header row pins under the rows above it
      if (ok) {
        let offset = 0;
        for (const tr of head.rows) {
          tr.style.setProperty("--fg-row-top", `${offset}px`);
          offset += tr.offsetHeight;
        }
      }
      // tablesorter's own sticky header (fixed clone of the header): hidden while this one runs
      const clone = table?.id ? document.getElementById(`${table.id}-sticky`) : null; // ("" would throw below)
      clone?.closest(".tablesorter-sticky-wrapper")?.classList.toggle("fg-sticky-clone", ok);
    }
    document.documentElement.classList.toggle(
      "fg-sticky-wide",
      !!document.querySelector(".fg-sticky-wide"),
    );
    markStuck();
  };

  // pinned now: the table's top has scrolled under the bar and its header is still on screen
  let frame = 0;
  function markStuck() {
    frame = 0;
    for (const t of document.querySelectorAll("table.fg-sticky")) {
      const r = t.getBoundingClientRect();
      const h = t.tHead?.offsetHeight || 0;
      t.classList.toggle("fg-stuck", r.height > 0 && r.top < top - 0.5 && r.bottom > top + h);
    }
  }

  const start = () => {
    update();
    window.addEventListener("scroll", () => (frame ||= requestAnimationFrame(markStuck)), {
      passive: true,
    });
    window.addEventListener("resize", update, { passive: true });
    window.addEventListener("load", update); // tables filled after the first paint
    // tables built later (rows and header from a request, e.g. System Drivers): check again
    // when tablesorter is ready (a jQuery event), and once more a little later
    let soon = 0;
    const later = () => {
      clearTimeout(soon);
      soon = setTimeout(update, 100);
    };
    window.jQuery?.(document).on("tablesorter-initialized", later);
    setTimeout(update, 2000);
    // another tab shows other tables: check again once it is displayed
    document.addEventListener("click", (e) => {
      if (e.target.closest("nav.tabs, .tabs, [id^='tab']")) setTimeout(update, 50);
    });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();


/* ---- system-profiler.js ---- */
// Tools > System Profiler (dynamix.system.info): section rows ("Port eth0 Information",
// an inline bold cell) are marked .fg-sp-section for their lighter band
// (plugins/_system-profiler), rather than matched in CSS: a [style] test inside :has()
// makes Chrome restyle the whole page on every inline style change anywhere. The rows
// arrive after load (each tab fills its table from a request), so new rows are checked too.
(() => {
  const SECTION = 'td[style*="font-weight:bold"]';
  const mark = (table) => {
    for (const tr of table.tBodies[0]?.rows || [])
      tr.classList.toggle("fg-sp-section", !!tr.querySelector(`:scope > ${SECTION}`));
  };
  const start = () => {
    const tables = document.querySelectorAll("table.share_status.small");
    for (const table of tables) {
      new MutationObserver(() => mark(table)).observe(table, { childList: true, subtree: true });
      mark(table);
    }
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();


/* ---- task-tray.js ---- */
// Task tray (#opTray: minimised plugin install / update dialogs): the whole card opens the
// task, like its "Show" button. Left alone: the row buttons themselves (Show / Dismiss),
// the header (Clear finished / Collapse), and the collapsed mobile stack, where Unraid
// already uses a tap to expand the list. Cards without a Show button do nothing.
(() => {
  document.addEventListener("click", (e) => {
    const card = e.target.closest?.("#opTray .op-task");
    if (!card || e.target.closest(".op-act, .op-stack-badge")) return;
    if (card.closest("#opTray.op-collapsed")) return;
    card.querySelector('.op-act[onclick*="foregroundTask"]')?.click();
  });
})();


/* ---- terminal-page.js ---- */
// Tools > Open Terminal (Terminal.page): Unraid opens the web terminal in a new tab, then
// sends this page back after 5 s. The page itself was only its title bar over an empty
// line. A short note says what happened; Unraid's own "Popup blocked" message (with its
// Open Terminal button) replaces it when the browser blocked the new tab.
(() => {
  const start = () => {
    const failed = document.getElementById("popupFailed");
    if (!failed || !/\/Terminal$/.test(location.pathname)) return;
    const note = document.createElement("div");
    note.className = "fg-terminal-note";
    note.innerHTML =
      '<i class="fa fa-terminal" aria-hidden="true"></i>' +
      "<strong>The terminal opened in a new tab</strong>" +
      "<span>Going back to the previous page in a few seconds…</span>";
    const line = failed.closest("p");
    line?.before(note);
    // Unraid's line (the hidden message) is hidden with it, here rather than in CSS: a
    // [style] test inside :has() makes Chrome restyle the whole page on every inline style
    // change anywhere
    const sync = () => {
      const blocked = getComputedStyle(failed).display !== "none";
      note.hidden = blocked;
      if (line) line.hidden = !blocked;
    };
    new MutationObserver(sync).observe(failed, { attributes: true, attributeFilter: ["style"] });
    sync();
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();


/* ---- tools-forms.js ---- */
// Tools pages: forms sit in an inset glass box (scss/pages/_tools.scss boxes the <form>
// elements). Some pages have their controls without a <form> (Diagnostics: Anonymize +
// Download / Done; Docker Safe New Perms: Start / Done + confirmation; Language: URL field
// + Install). Their last block holding controls gets the same box (.fg-tools-controls). Only blocks
// with a field and at least two controls, never a table or a code block, only on pages
// without a boxed form.
(() => {
  const controls =
    'input[type="button"], input[type="submit"], input[type="checkbox"], input[type="text"], select, button, textarea';
  const start = () => {
    if (!document.documentElement.classList.contains("fg-page-tools")) return;
    const panel = document.querySelector("#displaybox > .content");
    if (!panel || panel.querySelector(":scope > form")) return;
    const blocks = [...panel.children].filter(
      (e) =>
        !/^(SCRIPT|STYLE|TABLE|PRE|INPUT)$/.test(e.tagName) &&
        !e.classList.contains("title") &&
        e.getClientRects().length > 0 &&
        e.querySelector(controls),
    );
    const last = blocks.at(-1);
    if (!last || last.querySelector("table, pre, .TableContainer")) return;
    const shown = [...last.querySelectorAll(controls)].filter((c) => c.getClientRects().length);
    // a form has a field (a row of buttons alone is not one: System Log's Download /
    // Refresh / Done, Hardware Profile's Upload / Done stay as they are)
    const field = shown.some((c) => !/^(button|submit)$/.test(c.type) && c.tagName !== "BUTTON");
    if (shown.length >= 2 && field) last.classList.add("fg-tools-controls");
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();


/* ---- user-scripts-editor.js ---- */
// User Scripts > Edit Script: the theme shows the plugin's editor block (.editing) as a
// dialog over a backdrop (scss/plugins/_user-scripts.scss). Inside the page's glass panel
// its z-index only counts within the panel, so the header, nav and footer stayed above
// the backdrop. Moved to the end of <body> the first time it is shown: the plugin finds it
// by class / id (jQuery ".editing", ace.edit("itemEditor")), so nothing else changes.
// Escape outside the editor's text closes it like Cancel.
(() => {
  const start = () => {
    const block = document.querySelector(".content > .editing");
    if (!block || !document.querySelector("#itemEditor")) return;
    const lift = () => {
      if (block.style.display === "block" && block.parentElement !== document.body) {
        document.body.append(block);
        window.ace?.edit("itemEditor")?.resize();
      }
    };
    new MutationObserver(lift).observe(block, { attributes: true, attributeFilter: ["style"] });
    lift();
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || block.style.display !== "block") return;
      if (e.target.closest?.(".ace_editor")) return; // Ace uses Escape itself
      window.cancelEdit?.();
    });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();


/* ---- user-scripts-menu.js ---- */
// User Scripts: the script cog's menu (Edit Name / Description / Script, Delete) is a
// Tooltipster tip on .ca_nameEdit. The plugin opens it on the top side, on hover after 1s
// (and closes it on mouse leave): centred on a cog at the panel's left edge, the ~580px tip
// got pushed against the window edge and covered the row above, and it popped up whenever
// the pointer crossed a cog. Changed on the existing instance, the first time the pointer
// reaches a cog (before any click): opens on the right of the cog (bottom / top when there
// is no room), on a click / tap only, at once; closes on a click / tap (on the cog or
// outside), not when the pointer leaves. The plugin's other options stay as they are.
(() => {
  const options = {
    side: ["right", "bottom", "top"],
    distance: 8,
    delay: 0,
    triggerOpen: { click: true, tap: true },
    triggerClose: { click: true, tap: true, scroll: false, mouseleave: false },
  };
  const setUp = (e) => {
    const cog = e.target.closest?.(".ca_nameEdit.tooltipstered");
    const $ = window.jQuery;
    if (!cog || cog.dataset.fgMenu || !$?.fn?.tooltipster) return;
    try {
      const tip = $(cog).tooltipster("instance");
      if (!tip) return;
      for (const [name, value] of Object.entries(options)) tip.option(name, value);
      cog.dataset.fgMenu = "1";
    } catch {
      // not a Tooltipster origin (yet): the plugin's default behaviour
    }
  };
  for (const type of ["pointerover", "mouseover", "touchstart", "focusin"])
    document.addEventListener(type, setUp, { capture: true, passive: true });
})();
