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
