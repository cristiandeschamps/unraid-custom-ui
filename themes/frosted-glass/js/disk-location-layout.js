// Disk Location > Layout (page_layout.php): every group was a column of one table row, with
// a column of huge icon buttons (delete, swap with the next group; after the last group:
// add a group, save) between them. The row ran off the page, and a group with many trays
// (its bypass preview is one cell per tray) left a wide gap. Rebuilt as cards that wrap:
// - each group's fields in a card (.fg-dl-card), delete + swap as small icon buttons in
//   its top right corner (.fg-dl-card-actions);
// - Add Group / Save as labelled buttons under the cards (.fg-dl-layout-actions).
// Same elements, moved inside the same form (the buttons are plain submit buttons with a
// name / value: they keep working). No plugin script depends on this markup.
(() => {
  const LABELS = { group_add: "Add Group", save_groupsettings: "Save" };
  const start = () => {
    const first = document.querySelector('input[name^="group_name["]');
    const inner = first?.closest("table");
    if (!inner || inner.dataset.lgDone) return;
    inner.dataset.lgDone = "1";
    const grid = document.createElement("div");
    grid.className = "fg-dl-layout";
    const actions = document.createElement("div");
    actions.className = "fg-dl-layout-actions";
    let card = null;
    for (const cell of [...(inner.rows[0]?.cells ?? [])]) {
      if (cell.querySelector('input[name^="group_name["]')) {
        card = document.createElement("div");
        card.className = "fg-dl-card";
        card.append(...cell.childNodes);
        grid.append(card);
        continue;
      }
      // a buttons column: delete / swap belong to the group before it
      const bar = document.createElement("div");
      bar.className = "fg-dl-card-actions";
      for (const btn of cell.querySelectorAll("button")) {
        const label = LABELS[btn.name];
        if (label) {
          const span = document.createElement("span");
          span.textContent = label;
          btn.append(span);
          actions.append(btn);
        } else {
          if (btn.name === "group_swap") btn.title = "Swap with the next group";
          bar.append(btn);
        }
      }
      if (card && bar.children.length) card.prepend(bar);
    }
    inner.replaceWith(grid);
    if (actions.children.length) grid.after(actions);
    // the plugin's outer tables shrank to the widest card (cards stacked in one column):
    // full width (their padding kept: the title sits where the other tabs' titles sit)
    for (let t = grid.closest("table"); t; t = t.parentElement.closest("table"))
      t.classList.add("fg-dl-layout-outer");
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
