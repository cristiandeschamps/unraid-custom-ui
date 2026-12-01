// User Scripts: the script cog's menu (Edit Name / Description / Script, Delete) is a
// Tooltipster tip on .ca_nameEdit. The plugin opens it on the top side, on hover after 1s
// (and closes it on mouse leave): centred on a cog at the panel's left edge, the ~580px tip
// got pushed against the window edge and covered the row above, and it popped up whenever
// the pointer crossed a cog. Changed on the existing instance, the first time the pointer
// reaches a cog (before any click): opens on the right of the cog (bottom / top when there
// is no room), on a click / tap only, at once; closes on a click / tap (on the cog or
// outside), not when the pointer leaves. The plugin's other options stay as they are.
(() => {
  const options = {
    side: ["right", "bottom", "top"],
    distance: 8,
    delay: 0,
    triggerOpen: { click: true, tap: true },
    triggerClose: { click: true, tap: true, scroll: false, mouseleave: false },
  };
  const setUp = (e) => {
    const cog = e.target.closest?.(".ca_nameEdit.tooltipstered");
    const $ = window.jQuery;
    if (!cog || cog.dataset.fgMenu || !$?.fn?.tooltipster) return;
    try {
      const tip = $(cog).tooltipster("instance");
      if (!tip) return;
      for (const [name, value] of Object.entries(options)) tip.option(name, value);
      cog.dataset.fgMenu = "1";
    } catch {
      // not a Tooltipster origin (yet): the plugin's default behaviour
    }
  };
  for (const type of ["pointerover", "mouseover", "touchstart", "focusin"])
    document.addEventListener(type, setUp, { capture: true, passive: true });
})();
