// Stats (dynamix.system.stats): the plugin sizes its Highcharts charts from the tab bar's
// width, but here the content sits in a padded glass panel, so two half-width charts
// (graph3) no longer fit side by side and wrap under each other. Resize each chart to its
// panel: graph3 = half of the row (minus the plugin's 6px gap), the others = full row.
// Charts are rebuilt on each tab switch, so new ones are fitted as they appear.
(() => {
  const start = () => {
    if (!document.querySelector('script[src*="dynamix.system.stats"]')) return;
    let busy = false;
    const fit = () => {
      busy = false;
      const H = window.Highcharts;
      if (!H?.charts) return;
      for (const el of document.querySelectorAll("[data-highcharts-chart]")) {
        if (!el.getClientRects().length) continue;
        const chart = H.charts[+el.dataset.highchartsChart];
        const row = el.parentElement?.clientWidth;
        if (!chart || !row) continue;
        const w = Math.floor(el.classList.contains("graph3") ? (row - 6) / 2 : row);
        if (Math.abs(chart.chartWidth - w) > 1) chart.setSize(w, chart.chartHeight, false);
      }
    };
    const later = () => {
      if (!busy) {
        busy = true;
        requestAnimationFrame(fit);
      }
    };
    new MutationObserver(later).observe(document.getElementById("displaybox") || document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-highcharts-chart"],
    });
    for (const t of document.querySelectorAll('nav.tabs [role="tab"]'))
      t.addEventListener("click", () => setTimeout(later, 50));
    later();
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
