// Usage: node analyze.js <src-dir> [--fingerprint out.json] [--report]
// Parses each src/*.css in order, builds a cascade map keyed by
// (at-rule chain | selector | property) and reports overridden declarations,
// syntax problems and unknown properties.
const fs = require('fs');
const path = require('path');
const postcss = require('postcss');
const csstree = require('css-tree');

const dir = process.argv[2];
const args = process.argv.slice(3);
const files = fs.readdirSync(dir).filter(f => f.endsWith('.css')).sort();

const norm = s => s.replace(/\s+/g, ' ').replace(/\s*([>+~,])\s*/g, '$1').trim();
const map = new Map(); // key -> [{value, important, file, line, order}]
const problems = [];
let order = 0;

for (const f of files) {
  const css = fs.readFileSync(path.join(dir, f), 'utf8');
  let root;
  try { root = postcss.parse(css, { from: f }); }
  catch (e) { problems.push(`${f}: PARSE ERROR ${e.message}`); continue; }
  // css-tree syntax validation of values
  try {
    const ast = csstree.parse(css, { positions: true, onParseError: e => problems.push(`${f}:${e.line}: syntax: ${e.formattedMessage || e.message}`) });
  } catch (e) { problems.push(`${f}: csstree ${e.message}`); }

  root.walkDecls(d => {
    if (d.prop.startsWith('--')) { /* custom props: still track */ }
    const chain = [];
    let p = d.parent, sel = null;
    while (p && p.type !== 'root') {
      if (p.type === 'rule' && sel === null) sel = p.selector;
      else if (p.type === 'rule') chain.unshift('&' + norm(p.selector));
      else if (p.type === 'atrule') chain.unshift('@' + p.name + ' ' + norm(p.params));
      p = p.parent;
    }
    if (sel === null) return; // e.g. @font-face / @page decls
    if (chain.some(c => c.startsWith('@keyframes'))) return;
    const prop = d.prop.toLowerCase();
    // validate property/value (skip custom props & var() values)
    if (!prop.startsWith('--') && !/var\(|env\(/.test(d.value)) {
      const m = csstree.lexer.matchProperty(prop, d.value);
      if (m.error && !/Unknown property/.test(m.error.message || '')) {
        problems.push(`${f}:${d.source.start.line}: invalid value  ${prop}: ${d.value}`);
      } else if (m.error) {
        if (!/^-(webkit|moz|ms)-/.test(prop) && !['corner-shape','field-sizing','interpolate-size','text-wrap'].some(x=>prop.startsWith(x)))
          problems.push(`${f}:${d.source.start.line}: unknown property  ${prop}`);
      }
    }
    for (const s of sel.split(/,(?![^(]*\))/)) {
      const key = chain.join(' ') + ' | ' + norm(s) + ' | ' + prop;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push({ value: d.value.trim(), important: !!d.important, file: f, line: d.source.start.line, order: order++ });
    }
  });
}

function winner(list) {
  const imp = list.filter(x => x.important);
  const pool = imp.length ? imp : list;
  return pool[pool.length - 1];
}

if (args.includes('--fingerprint')) {
  const out = args[args.indexOf('--fingerprint') + 1];
  const fp = {};
  for (const [k, list] of map) { const w = winner(list); fp[k] = (w.important ? '!' : '') + w.value.replace(/\s+/g, ' '); }
  fs.writeFileSync(out, JSON.stringify(fp, null, 0));
  console.log(`fingerprint: ${Object.keys(fp).length} keys -> ${out}`);
}

if (args.includes('--report')) {
  console.log(`== problems (${problems.length})`);
  problems.forEach(p => console.log(p));
  const dead = [];
  for (const [k, list] of map) {
    if (list.length < 2) continue;
    const w = winner(list);
    for (const x of list) if (x !== w) dead.push({ k, x, w });
  }
  console.log(`\n== overridden declarations (same selector+prop+context, never win): ${dead.length}`);
  const byFile = {};
  dead.forEach(d => { byFile[d.x.file] = (byFile[d.x.file] || 0) + 1; });
  console.log(byFile);
  if (args.includes('--dead')) dead.forEach(d => console.log(`${d.x.file}:${d.x.line}  ${d.k}  = ${d.x.value}${d.x.important?' !':''}   [wins: ${d.w.file}:${d.w.line} ${d.w.value}${d.w.important?' !':''}]`));
}
