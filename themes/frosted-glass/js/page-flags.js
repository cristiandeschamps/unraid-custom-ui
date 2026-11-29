// Page flags on <html> for CSS that would otherwise need html:has(...): an html:has()
// rule makes the browser re-check the whole document on every DOM change (the Docker list
// spent seconds in style recalculation). Set once; the pages are server-rendered.
// - fg-file-manager: File Manager page (Browse.page, #dfm_filter) -> its nav tool selected
// - fg-page-tools: a Tools page (the Tools nav item is the active one) -> forms in boxes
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
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", flag);
  else flag();
})();
