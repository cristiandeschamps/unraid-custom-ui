// Tools pages: forms sit in an inset glass box (scss/pages/_tools.scss boxes the <form>
// elements). Some pages have their controls without a <form> (Diagnostics: Anonymize +
// Download / Done; Docker Safe New Perms: Start / Done + confirmation; Language: URL field
// + Install). Their last block holding controls gets the same box (.fg-tools-controls). Only blocks
// with a field and at least two controls, never a table or a code block, only on pages
// without a boxed form.
(() => {
  const controls =
    'input[type="button"], input[type="submit"], input[type="checkbox"], input[type="text"], select, button, textarea';
  const start = () => {
    if (!document.documentElement.classList.contains("fg-page-tools")) return;
    const panel = document.querySelector("#displaybox > .content");
    if (!panel || panel.querySelector(":scope > form")) return;
    const blocks = [...panel.children].filter(
      (e) =>
        !/^(SCRIPT|STYLE|TABLE|PRE|INPUT)$/.test(e.tagName) &&
        !e.classList.contains("title") &&
        e.getClientRects().length > 0 &&
        e.querySelector(controls),
    );
    const last = blocks.at(-1);
    if (!last || last.querySelector("table, pre, .TableContainer")) return;
    const shown = [...last.querySelectorAll(controls)].filter((c) => c.getClientRects().length);
    // a form has a field (a row of buttons alone is not one: System Log's Download /
    // Refresh / Done, Hardware Profile's Upload / Done stay as they are)
    const field = shown.some((c) => !/^(button|submit)$/.test(c.type) && c.tagName !== "BUTTON");
    if (shown.length >= 2 && field) last.classList.add("fg-tools-controls");
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
