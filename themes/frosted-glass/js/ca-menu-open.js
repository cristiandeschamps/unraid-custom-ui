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
