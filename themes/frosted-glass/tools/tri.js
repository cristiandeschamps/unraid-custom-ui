// node tri.js ref.png shot.png cx cy -> mean |diff| in outer corner triangle (dx+dy<6 css px from box corner)
const fs=require('fs'),{PNG}=require('pngjs'); const dpr=1.5;
const [,,a,b,cx,cy]=process.argv; const A=PNG.sync.read(fs.readFileSync(a)),B=PNG.sync.read(fs.readFileSync(b));
let s=0,n=0; for(let y=Math.round((+cy-6)*dpr);y<Math.round(+cy*dpr)-1;y++)for(let x=Math.round(+cx*dpr)+1;x<Math.round((+cx+6)*dpr);x++){const dx=x/dpr-cx,dy=cy-y/dpr; if(dx+dy>=5)continue; const i=(y*A.width+x)*4; let d=0;for(let c=0;c<3;c++)d+=Math.abs(A.data[i+c]-B.data[i+c]); s+=d/3;n++;}
console.log(b.split('/').pop(), 'triangle mean diff', (s/n).toFixed(2), 'n', n);
