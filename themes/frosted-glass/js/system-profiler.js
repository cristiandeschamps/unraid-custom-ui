// Tools > System Profiler (dynamix.system.info): section rows ("Port eth0 Information",
// an inline bold cell) are marked .fg-sp-section for their lighter band
// (plugins/_system-profiler), rather than matched in CSS: a [style] test inside :has()
// makes Chrome restyle the whole page on every inline style change anywhere. The rows
// arrive after load (each tab fills its table from a request), so new rows are checked too.
(() => {
  const SECTION = 'td[style*="font-weight:bold"]';
  const mark = (table) => {
    for (const tr of table.tBodies[0]?.rows || [])
      tr.classList.toggle("fg-sp-section", !!tr.querySelector(`:scope > ${SECTION}`));
  };
  const start = () => {
    const tables = document.querySelectorAll("table.share_status.small");
    for (const table of tables) {
      new MutationObserver(() => mark(table)).observe(table, { childList: true, subtree: true });
      mark(table);
    }
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
