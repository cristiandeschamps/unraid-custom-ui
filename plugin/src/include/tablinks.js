/*
 * Custom UI - page tabs as links. Unraid's page tabs (nav.tabs, MainContentTabbed.php) are
 * buttons and remember the open tab in a cookie only, so a tab can't be opened in a new
 * browser tab. Each tab gets a transparent link over it (<page>#tabN):
 * - plain click: the link does nothing, Unraid's own button handler switches the tab
 * - Ctrl / Cmd / Shift / middle click, right-click > Open link in new tab / window: the
 *   browser opens <page>#tabN, and this page stays where it is
 * - a page opened at #tabN selects that tab once Unraid has set its tabs up, then the
 *   address bar is tidied (Unraid itself keeps the choice in its cookie as usual)
 */
(() => {
  const ready = (fn) => (document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", fn) : fn());
  ready(() => {
    const tabs = [...document.querySelectorAll('nav.tabs [role="tab"][id^="tab"]')];
    if (!tabs.length) return;
    const base = location.pathname + location.search;
    const style = document.createElement("style");
    style.textContent =
      'nav.tabs [role="tab"]{position:relative}' +
      "nav.tabs a.cui-tablink{position:absolute;inset:0;border-radius:inherit;z-index:1;-webkit-user-drag:element}";
    document.head.appendChild(style);
    for (const t of tabs) {
      if (t.querySelector(":scope > a.cui-tablink")) continue;
      const a = document.createElement("a");
      a.className = "cui-tablink";
      a.href = `${base}#${t.id}`;
      a.tabIndex = -1; // keyboard focus stays on Unraid's buttons
      a.setAttribute("aria-hidden", "true");
      a.addEventListener("click", (e) => {
        if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) {
          e.stopPropagation(); // the browser opens it elsewhere; this page keeps its tab
          return;
        }
        e.preventDefault(); // plain click: bubbles to the button, Unraid switches the tab
      });
      t.appendChild(a);
    }
    // opened at #tabN (new tab), or the address changed to #tabN on this page
    const fromHash = () => {
      const m = /^#(tab\d+)$/.exec(location.hash);
      if (!m) return;
      const t = document.getElementById(m[1]);
      if (t && t.matches('nav.tabs [role="tab"]') && t.style.display !== "none" && t.getAttribute("aria-selected") !== "true") t.click();
      history.replaceState(history.state, "", base);
    };
    fromHash();
    window.addEventListener("hashchange", fromHash);
  });
})();
