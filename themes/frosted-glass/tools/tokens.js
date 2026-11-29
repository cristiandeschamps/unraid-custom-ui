// node tools/tokens.js src  -> class/id tokens used in selectors of src/*.css
const fs=require('fs'),path=require('path'),postcss=require('postcss');
const dir=process.argv[2]; const toks=new Set();
for(const f of fs.readdirSync(dir).filter(f=>f.endsWith('.css')).sort())
  postcss.parse(fs.readFileSync(path.join(dir,f),'utf8')).walkRules(r=>{
    for(const m of r.selector.replace(/\[[^\]]*\]/g,' ').matchAll(/[.#](-?[_a-zA-Z][\w-]*)/g)) toks.add(m[1]);
  });
console.log([...toks].sort().join('\n'));
