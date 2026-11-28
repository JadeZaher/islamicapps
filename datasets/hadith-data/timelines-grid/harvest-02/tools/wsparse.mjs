import {writeFileSync,existsSync} from 'node:fs';
const UA='islamicapps-research-harvest/1.0';
const lang=process.argv[2]; const titles=process.argv.slice(3);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function strip(h){
  h=h.replace(/<style[\s\S]*?<\/style>/g,'').replace(/<sup[^>]*class="reference"[\s\S]*?<\/sup>/g,'').replace(/<(br|\/p|\/div|\/li|\/h\d|\/tr)[^>]*>/g,'\n').replace(/<[^>]+>/g,'');
  return h.replace(/&#160;|&nbsp;/g,' ').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#(\d+);/g,(m,n)=>String.fromCharCode(+n)).replace(/\n{3,}/g,'\n\n');
}
for(const t of titles){
  const file='ws/'+lang+'__'+t.replace(/[^A-Za-z0-9؀-ۿ]+/g,'_')+'.txt';
  if(existsSync(file)&&process.env.FORCE!=='1')continue;
  for(let a=0;a<6;a++){
    const u=`https://${lang}.wikisource.org/w/api.php?action=parse&page=${encodeURIComponent(t)}&prop=text&redirects=1&format=json&formatversion=2`;
    const tx=await (await fetch(u,{headers:{'User-Agent':UA}})).text();
    try{const d=JSON.parse(tx);const body=strip(d.parse.text);
      writeFileSync(file,`# TITLE: ${d.parse.title}\n# URL: https://${lang}.wikisource.org/wiki/${encodeURIComponent(d.parse.title.replace(/ /g,'_'))}\n---\n${body}\n`);console.log('ok',t,body.length);break;}
    catch(e){console.log('retry',t,tx.slice(0,60));await sleep(10000*(a+1));}
  }
  await sleep(3000);
}
