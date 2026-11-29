// node tools/corner.js ref.png shot.png x y right bottom [dpr]
// mean |diff| vs ref in the 4 outer corner triangles of a box (css px), region outside a 34px curve
const fs=require('fs'),{PNG}=require('pngjs');
const [,,a,b,x,y,r,bo,d]=process.argv; const dpr=+(d||1.5);
const A=PNG.sync.read(fs.readFileSync(a)),B=PNG.sync.read(fs.readFileSync(b));
const corners={tl:[+x,+y,1,1],tr:[+r,+y,-1,1],bl:[+x,+bo,1,-1],br:[+r,+bo,-1,-1]}; const out={};
for(const [k,[cx,cy,sx,sy]] of Object.entries(corners)){let s=0,n=0;
 for(let dy=0.5;dy<6;dy+=1/dpr)for(let dx=0.5;dx<6;dx+=1/dpr){ if(dx+dy>=5)continue; const px=Math.round((cx+sx*dx)*dpr),py=Math.round((cy+sy*dy)*dpr); const i=(py*A.width+px)*4; let t=0;for(let c=0;c<3;c++)t+=B.data[i+c]-A.data[i+c]; s+=t/3;n++;}
 out[k]=(s/n).toFixed(2);}
console.log(b.split('/').pop().padEnd(16),JSON.stringify(out));
