// Fails the build when a selector in dist/style.css tests the style attribute inside :has(),
// e.g. tr:has(> td[style*="bold"]). Chrome cannot tell which elements such a rule depends
// on, so every inline style change anywhere on the page restyles the whole document: on the
// Dashboard, Unraid animates the CPU bars with inline styles and the page froze for seconds
// (36 bar steps: ~300 ms with one such rule, ~2 ms without). [style] outside :has() is fine.
// Instead, mark the element from the theme's JS (a class) and select the class.
const fs = require("fs");
const path = require("path");
const postcss = require("postcss");

const file = path.join(__dirname, "..", "dist", "style.css");
const root = postcss.parse(fs.readFileSync(file, "utf8"));

// the arguments of every :has(...) in a selector (nested parentheses included)
const hasArgs = (sel) => {
  const out = [];
  let i = sel.indexOf(":has(");
  while (i !== -1) {
    let depth = 0;
    const start = i + 5;
    let j = start;
    for (; j < sel.length; j++) {
      if (sel[j] === "(") depth++;
      else if (sel[j] === ")") {
        if (depth === 0) break;
        depth--;
      }
    }
    out.push(sel.slice(start, j));
    i = sel.indexOf(":has(", j);
  }
  return out;
};

const bad = [];
root.walkRules((rule) => {
  if (hasArgs(rule.selector).some((a) => /\[\s*style\b/i.test(a)))
    bad.push(`dist/style.css:${rule.source.start.line}: ${rule.selector.replace(/\s+/g, " ")}`);
});
if (bad.length) {
  console.error("[style] inside :has() restyles the whole page on every inline style change:");
  for (const b of bad) console.error(`  ${b}`);
  console.error("Mark the element from js/ with a class and select the class instead.");
  process.exit(1);
}
console.log("check-has-style: ok");
