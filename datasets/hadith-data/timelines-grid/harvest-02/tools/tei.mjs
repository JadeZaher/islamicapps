import {readFileSync} from 'node:fs';
// usage: node tei.mjs file.xml "1.196,1.197" -> prints text by dotted ref (book.chapter.section or l n for poems)
export function parseTei(xml){
  xml=xml.replace(/<teiHeader[\s\S]*?<\/teiHeader>/,'').replace(/<note[\s\S]*?<\/note>/g,'');
  const out=new Map(); const stack=[]; const re=/<(\/?)(div|l|p)\b([^>]*)>|([^<]+)|<[^>]*>/g; let m;
  const dec=s=>s.replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&#(\d+);/g,(x,n)=>String.fromCharCode(+n));
  let lineNo=null;
  while((m=re.exec(xml))){
    if(m[4]!==undefined){const t=dec(m[4]).replace(/\s+/g,' ');if(!t.trim())continue;
      const key=stack.filter(s=>s.n&&s.n!=='pr'||s.n==='pr').map(s=>s.n).join('.')||'_';
      if(lineNo!==null){const k2=(key==='_'?'':key+'.')+'l'+lineNo;out.set(k2,(out.get(k2)||'')+t);} else out.set(key,(out.get(key)||'')+t);continue;}
    if(!m[2])continue;
    if(m[2]==='div'){ if(m[1]){stack.pop();} else {const a=m[3];const n=(/\bn="([^"]*)"/.exec(a)||[])[1];const tp=/type="textpart"/.test(a);stack.push({n:tp?n:null});}}
    else if(m[2]==='l'){ if(m[1])lineNo=null; else lineNo=(/\bn="(\d+)"/.exec(m[3])||[])[1]??lineNo;}
  }
  return out;
}
if((process.argv[1]||"").endsWith('tei.mjs')){
  const map=parseTei(readFileSync(process.argv[2],'utf8'));
  const want=process.argv[3].split(',');
  for(const w of want){let txt='';for(const [k,v] of map) if(k===w||k.startsWith(w+'.'))txt+=`[${k}] ${v.trim()}\n`;console.log(txt||'(none '+w+')');}
}
