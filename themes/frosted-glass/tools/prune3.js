// node tools/prune3.js src deadtokens.txt [--write]
// drop selectors that reference a class/id token absent from the Unraid sources
const fs=require('fs'),path=require('path'),postcss=require('postcss');
const [dir,tokfile]=process.argv.slice(2), write=process.argv.includes('--write');
const dead=fs.readFileSync(tokfile,'utf8').split('\n').filter(Boolean);
const re=new RegExp('[.#]('+dead.map(t=>t.replace(/[-]/g,'\\-')).join('|')+')(?![\\w-])');
const split=s=>s.split(/,(?![^(]*\))/);
let dropped=0,removed=0;
for(const f of fs.readdirSync(dir).filter(f=>f.endsWith('.css')).sort()){
  const root=postcss.parse(fs.readFileSync(path.join(dir,f),'utf8'));
  root.walkRules(r=>{ const sels=split(r.selector); const keep=sels.filter(s=>!re.test(s.replace(/\[[^\]]*\]/g,'')));
    if(keep.length===sels.length) return;
    sels.filter(s=>!keep.includes(s)).forEach(s=>console.log(`${f}: drop ${s.trim().replace(/\s+/g,' ')}`));
    dropped+=sels.length-keep.length;
    if(!keep.length){ r.remove(); removed++; } else r.selector=keep.map(s=>s.trim()).join(',\n'); });
  root.walkAtRules(a=>{ if(a.nodes&&!a.nodes.some(n=>n.type!=='comment')) a.remove(); });
  if(write) fs.writeFileSync(path.join(dir,f),root.toString());
}
console.log(`dropped ${dropped} selectors, removed ${removed} rules`);
