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
