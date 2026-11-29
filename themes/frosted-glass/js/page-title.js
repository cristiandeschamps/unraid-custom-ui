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
