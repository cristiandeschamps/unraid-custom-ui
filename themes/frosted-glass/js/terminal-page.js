// Tools > Open Terminal (Terminal.page): Unraid opens the web terminal in a new tab, then
// sends this page back after 5 s. The page itself was only its title bar over an empty
// line. A short note says what happened; Unraid's own "Popup blocked" message (with its
// Open Terminal button) replaces it when the browser blocked the new tab.
(() => {
  const start = () => {
    const failed = document.getElementById("popupFailed");
    if (!failed || !/\/Terminal$/.test(location.pathname)) return;
    const note = document.createElement("div");
    note.className = "fg-terminal-note";
    note.innerHTML =
      '<i class="fa fa-terminal" aria-hidden="true"></i>' +
      "<strong>The terminal opened in a new tab</strong>" +
      "<span>Going back to the previous page in a few seconds…</span>";
    const line = failed.closest("p");
    line?.before(note);
    // Unraid's line (the hidden message) is hidden with it, here rather than in CSS: a
    // [style] test inside :has() makes Chrome restyle the whole page on every inline style
    // change anywhere
    const sync = () => {
      const blocked = getComputedStyle(failed).display !== "none";
      note.hidden = blocked;
      if (line) line.hidden = !blocked;
    };
    new MutationObserver(sync).observe(failed, { attributes: true, attributeFilter: ["style"] });
    sync();
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
