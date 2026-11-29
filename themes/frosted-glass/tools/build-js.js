// Concatenate js/*.js (sorted) into dist/theme.js, each file kept as its own IIFE.
const fs = require("fs");
const path = require("path");
const dir = path.join(__dirname, "..", "js");
const files = fs.readdirSync(dir).filter((f) => f.endsWith(".js")).sort();
const out = [`/* Frosted Glass - theme JS (built from js/, do not edit) */`];
for (const f of files) out.push(`\n/* ---- ${f} ---- */\n` + fs.readFileSync(path.join(dir, f), "utf8"));
fs.writeFileSync(path.join(__dirname, "..", "dist", "theme.js"), out.join("\n"));
console.log(`dist/theme.js: ${files.length} file(s)`);
