// node crop.js in.png out.png x y w h scale   (css px; dpr applied)
const fs=require('fs'),{PNG}=require('pngjs');
const [,,inp,out,x,y,w,h,scale,dprArg]=process.argv; const dpr=+(dprArg||1.5);
const src=PNG.sync.read(fs.readFileSync(inp));
const X=Math.round(x*dpr),Y=Math.round(y*dpr),W=Math.round(w*dpr),H=Math.round(h*dpr),S=+scale;
const o=new PNG({width:W*S,height:H*S});
for(let j=0;j<H*S;j++)for(let i=0;i<W*S;i++){const sx=X+Math.floor(i/S),sy=Y+Math.floor(j/S);const si=(sy*src.width+sx)*4,di=(j*W*S+i)*4;for(let c=0;c<4;c++)o.data[di+c]=src.data[si+c];}
fs.writeFileSync(out,PNG.sync.write(o)); console.log(src.width+'x'+src.height,'->',o.width+'x'+o.height);
