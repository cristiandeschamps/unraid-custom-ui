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
