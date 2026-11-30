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
