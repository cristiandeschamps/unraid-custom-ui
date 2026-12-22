// Dialogs (SweetAlert2): with a Cancel button, Confirm is the highlighted choice
// (components/_forms). SweetAlert shows / hides Cancel with an inline style, so the row is
// marked here (.swal2-actions.fg-has-cancel) rather than in CSS: a [style] test inside
// :has() makes Chrome restyle the whole page on every inline style change anywhere (the
// Dashboard's animated CPU bars froze the page for seconds).
(() => {
  const sync = (actions) => {
    const cancel = actions.querySelector(".swal2-cancel");
    actions.classList.toggle(
      "fg-has-cancel",
      !!cancel && getComputedStyle(cancel).display !== "none",
    );
  };
  const watch = (root) => {
    for (const actions of root.querySelectorAll(".swal2-actions")) {
      if (!actions.dataset.fgCancel) {
        actions.dataset.fgCancel = "1";
        const cancel = actions.querySelector(".swal2-cancel");
        if (cancel)
          new MutationObserver(() => sync(actions)).observe(cancel, {
            attributes: true,
            attributeFilter: ["style", "class"],
          });
      }
      sync(actions);
    }
  };
  const start = () => {
    // SweetAlert adds its container to <body> when a dialog opens
    new MutationObserver((list) => {
      for (const m of list) for (const n of m.addedNodes) if (n.nodeType === 1) watch(n);
    }).observe(document.body, { childList: true });
    watch(document);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
