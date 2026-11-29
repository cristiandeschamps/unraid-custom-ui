// Sticky table headers: a table panel's header row stays right under the nav bar while the
// page scrolls (components/_sticky-headers). Only where it cannot get in the way:
// - nothing visible follows the table on the page (a header pinned over content that is not
//   its table would be confusing),
// - the table fits its width (a table that scrolls sideways keeps its scroll box, which would
//   hold the header inside it) and the page wrapper has nothing wider than the window,
// - one header row (several would pin on top of each other).
// Custom UI's Containers / Networks views pin their own headers (#cui-dk, #cui-nw).
// Classes: fg-sticky (table), fg-sticky-box (its panel: clips instead of scrolling),
// fg-sticky-host (Unraid's .content wrapper, a scroll box otherwise), fg-stuck (pinned now).
(() => {
  const PANELS = "div.TableContainer, div.TableContainer--no-min-width, #zfs_master_div";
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
    if (el.matches("script, style, template, link, input[type=hidden]")) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  // nothing visible after the panel, up to the page content (#displaybox)
  const lastOnPage = (panel) => {
    for (
      let node = panel;
      node && node.id !== "displaybox" && node !== document.body;
      node = node.parentElement
    ) {
      for (let s = node.nextElementSibling; s; s = s.nextElementSibling)
        if (visible(s)) return false;
    }
    return true;
  };

  // the ancestors that are scroll boxes (Unraid's .content wrappers: overflow-x auto for old wide
  // pages): a sticky header would stick inside them. null when one cannot stop being one
  // (content wider than it, its own vertical scrolling, or overflow: hidden, often clipping
  // rounded corners)
  const scrollers = (panel) => {
    const out = [];
    for (let el = panel.parentElement; el && el !== document.body; el = el.parentElement) {
      const cs = getComputedStyle(el);
      const ov = `${cs.overflowX} ${cs.overflowY}`;
      if (/hidden/.test(ov)) return null;
      if (/auto|scroll/.test(ov)) {
        // content wider than it, or a box that scrolls vertically on its own (unlocking it
        // would break its scrolling): leave the table as it is
        if (el.scrollWidth > el.clientWidth + 1) return null;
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
      if (panel.closest("#cui-dk, #cui-nw")) continue;
      const table = panel.querySelector(":scope > table");
      const rows = table?.tHead?.rows.length || 0;
      const fits =
        !!table &&
        rows === 1 &&
        visible(panel) &&
        panel.scrollWidth <= panel.clientWidth + 1 &&
        lastOnPage(panel);
      const hosts = fits ? scrollers(panel) : null;
      const ok = hosts !== null;
      table?.classList.toggle("fg-sticky", ok);
      panel.classList.toggle("fg-sticky-box", ok);
      if (ok) for (const h of hosts) h.classList.add("fg-sticky-host");
    }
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
    // another tab shows other tables: check again once it is displayed
    document.addEventListener("click", (e) => {
      if (e.target.closest("nav.tabs, .tabs, [id^='tab']")) setTimeout(update, 50);
    });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
