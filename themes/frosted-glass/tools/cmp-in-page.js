// Paste into the Unraid tab (OpenTabs browser_execute_script, or DevTools console).
// Compares every element's computed style (+ ::before/::after) under style.css (live)
// vs style-next.css (preview) on the SAME DOM by swapping the custom.css <link>.
// Live data (CPU bars, pies, blinking orbs, refreshed spans) shows up as noise.
(async () => {
  const link = [...document.querySelectorAll('link[rel=stylesheet]')].find(l => /\/plugins\/custom\.css\/style(-next)?\.css/.test(l.href));
  const orig = link.href;
  const SKIP = /^(--|transition|animation|will-change|cursor|caret|perspective-origin|transform-origin|-webkit-locale|inline-size|block-size|min-inline|min-block|max-inline|max-block|inset-|margin-block|margin-inline|padding-block|padding-inline|border-block|border-inline|border-start|border-end)/;
  const label = el => { let s = el.tagName.toLowerCase(); if (el.id) s += '#' + el.id; if (el.classList.length) s += '.' + [...el.classList].slice(0, 3).join('.'); return s; };
  const els = [...document.querySelectorAll('body *')].filter(e => !['SCRIPT','STYLE','LINK','META','BR'].includes(e.tagName));
  const snap = () => els.map(el => { if (!el.isConnected) return null; const out = {}; for (const ps of [null, '::before', '::after']) { const cs = getComputedStyle(el, ps); if (ps && (cs.content === 'none' || cs.content === 'normal')) { out[ps || ''] = null; continue; } const o = {}; for (let i = 0; i < cs.length; i++) { const p = cs[i]; if (!SKIP.test(p)) o[p] = cs.getPropertyValue(p); } out[ps || ''] = o; } return out; });
  const swap = href => new Promise(res => { link.onload = () => setTimeout(res, 1500); link.href = href; });
  const base = orig.replace(/style(-next)?\.css.*$/, '');
  await swap(base + 'style.css?v=' + Date.now()); const A = snap();
  await swap(base + 'style-next.css?v=' + Date.now()); const B = snap();
  await swap(orig);
  const diffs = {};
  els.forEach((el, i) => { if (!A[i] || !B[i] || !el.isConnected) return; for (const ps of ['', '::before', '::after']) { const a = A[i][ps], b = B[i][ps]; if (!a && !b) continue; if (!a || !b) { const k = label(el) + ps + ' | (pseudo ' + (a ? 'removed' : 'added') + ')'; (diffs[k] = diffs[k] || { n: 0 }).n++; continue; } for (const p in a) if (a[p] !== b[p] && b[p] !== '') { const k = label(el) + ps + ' | ' + p; if (!diffs[k]) diffs[k] = { n: 0, live: a[p].slice(0, 100), next: b[p].slice(0, 100) }; diffs[k].n++; } } });
  return { page: location.pathname, w: innerWidth, distinct: Object.keys(diffs).length, diffs };
})()
