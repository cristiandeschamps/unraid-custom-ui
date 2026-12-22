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
