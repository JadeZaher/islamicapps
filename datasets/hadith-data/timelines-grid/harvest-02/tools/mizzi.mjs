import {readFileSync} from 'node:fs';
const F='C:/Users/atooz/Programming/experiments/islamicapps/datasets/sources/external/openiti-0742Mizzi.TahdhibKamal/0742Mizzi.TahdhibKamal.Shamela0003722-ara1.mARkdown';
const txt=readFileSync(F,'utf8').split('\n');
const entries=[];let cur=null;
txt.forEach((l,i)=>{if(l.startsWith('### $ ')){cur={line:i+1,lines:[l]};entries.push(cur);}else if(cur){if(l.startsWith('### '))cur=null;else cur.lines.push(l);}});
export function find(re){return entries.filter(e=>{const h=e.lines.slice(0,2).join(' ').replace(/~~/g,'').replace(/PageV\d+P\d+/g,'');return re.test(h)});}
export function clean(s){return s.replace(/~~/g,'').replace(/PageV\d+P\d+/g,'').replace(/ms\d+/g,'').replace(/\s+/g,' ');}
const q=process.argv.slice(2);
for(const p of q){
  const hits=find(new RegExp(p));
  console.log('#### '+p+' -> '+hits.length);
  for(const e of hits.slice(0,2)){
    const body=clean(e.lines.join(' '));
    const head=body.slice(0,260);
    console.log("  L"+e.line+" "+head.slice(0,300));
    const ms=[...body.matchAll(/(?:^|[\s#])[^#]{0,70}?(?:مات|توفي|ومات|وتوفي|نزل|سكن|ونزل|وسكن|ولد|قدم|ولي)\s+(?:ب|في|إلى|الى)\s*\S+[^#]{0,70}/g)].map(m=>m[0].trim());
    for(const t of [...new Set(ms)].slice(0,5))console.log('     - '+t);
  }
}
