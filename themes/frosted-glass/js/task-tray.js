// Task tray (#opTray: minimised plugin install / update dialogs): the whole card opens the
// task, like its "Show" button. Left alone: the row buttons themselves (Show / Dismiss),
// the header (Clear finished / Collapse), and the collapsed mobile stack, where Unraid
// already uses a tap to expand the list. Cards without a Show button do nothing.
(() => {
  document.addEventListener("click", (e) => {
    const card = e.target.closest?.("#opTray .op-task");
    if (!card || e.target.closest(".op-act, .op-stack-badge")) return;
    if (card.closest("#opTray.op-collapsed")) return;
    card.querySelector('.op-act[onclick*="foregroundTask"]')?.click();
  });
})();
