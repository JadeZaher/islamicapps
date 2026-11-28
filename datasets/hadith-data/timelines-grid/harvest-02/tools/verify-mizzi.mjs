import {readFileSync} from 'node:fs';
import {MIZZI_ENTRIES} from './spec-narrators.mjs';
const F='C:/Users/atooz/Programming/experiments/islamicapps/datasets/sources/external/openiti-0742Mizzi.TahdhibKamal/0742Mizzi.TahdhibKamal.Shamela0003722-ara1.mARkdown';
const L=readFileSync(F,'utf8').split('\n');
export const norm=s=>s.replace(/~~|#/g,' ').replace(/PageV\d+P\d+/g,' ').replace(/\bms\d+\b/g,' ').replace(/\(\d+\)/g,' ').replace(/[\u200b\u200e\u200f]/g,'').replace(/\s+([\u060c,:.])/g,'$1').replace(/\s+/g,' ').trim();
let bad=0;
for(const e of MIZZI_ENTRIES){
  const i=e.line-1; if(!L[i].startsWith('### ')){console.log('NOT HEADER',e.key,L[i].slice(0,40));bad++;continue;}
  let end=i+1;while(end<L.length&&!L[end].startsWith('### '))end++;
  const body=norm(L.slice(i,end).join(' '));
  for(const s of e.segments){ if(!body.includes(norm(s))){bad++;console.log('MISSING',e.key,'::',s.slice(0,70));} }
}
console.log('bad',bad,'of',MIZZI_ENTRIES.length,'entries');
