// User Scripts: the script cog's menu (Edit Name / Description / Script, Delete) is a
// Tooltipster tip on .ca_nameEdit, opened on the top side by default: centred on a cog
// at the panel's left edge, the ~580px tip got pushed against the window edge and covered
// the row above. Opened on the right of the cog instead (bottom / top when there is no
// room), so it sits on its own row next to the cog. Set just before it opens, on the
// existing Tooltipster instance: the plugin's own options stay as they are.
(() => {
  const sides = ["right", "bottom", "top"];
  const place = (e) => {
    const cog = e.target.closest?.(".ca_nameEdit.tooltipstered");
    const $ = window.jQuery;
    if (!cog || !$?.fn?.tooltipster) return;
    try {
      const tip = $(cog).tooltipster("instance");
      if (tip && tip.option("side")?.[0] !== "right") {
        tip.option("side", sides);
        tip.option("distance", 8);
      }
    } catch {
      // not a Tooltipster origin (yet): the plugin's default placement
    }
  };
  for (const type of ["mouseover", "click", "touchstart"])
    document.addEventListener(type, place, { capture: true, passive: true });
})();
