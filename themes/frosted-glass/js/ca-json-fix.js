// Apps (Community Applications) bug workaround: CA's exec.php answers every view with JSON,
// labelled application/json, except the Repositories view (get_content, category "repos"),
// which comes back as text/html. jQuery then hands CA's code a string, result.display is
// undefined and the view stays on the previous cards under a "Repositories" title.
// For CA's exec.php only: an answer labelled HTML that is really JSON is decoded as JSON.
// Harmless once CA fixes the header (the converter is then never used).
// (To report upstream to CA's author; found 2026-11-25.)
(() => {
  const $ = window.jQuery;
  if (!$?.ajaxPrefilter) return;
  const exec = "/plugins/community.applications/include/exec.php";
  $.ajaxPrefilter((options) => {
    if (!options.url?.includes(exec) || options.dataType) return;
    options.converters = {
      ...options.converters,
      "text html": (text) => {
        const t = typeof text === "string" ? text.trimStart() : "";
        if (t.startsWith("{")) {
          try {
            return JSON.parse(t);
          } catch {
            // not JSON after all: keep the text
          }
        }
        return text;
      },
    };
  });
})();
