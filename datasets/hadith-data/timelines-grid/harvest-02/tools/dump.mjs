import {readFileSync} from 'node:fs';
const F='C:/Users/atooz/Programming/experiments/islamicapps/datasets/sources/external/openiti-0742Mizzi.TahdhibKamal/0742Mizzi.TahdhibKamal.Shamela0003722-ara1.mARkdown';
const L=readFileSync(F,'utf8').split('\n');
const clean=s=>s.replace(/~~/g,'').replace(/PageV\d+P\d+/g,'').replace(/ms\d+/g,'').replace(/\s+/g,' ');
for(const a of process.argv.slice(2)){
  const i=+a-1; let end=i+1; while(end<L.length&&!L[end].startsWith('### '))end++;
  const body=clean(L.slice(i,end).join(' '));
  const h=body.indexOf('روى عن');
  console.log('=== L'+a+'\nHEAD: '+body.slice(0,Math.min(h>0?h:400,500)));
  const sents=body.split(/ # /).filter(s=>/(مات|توفي|ومات|وتوفي|قتله|ولد|ولي القضاء|قاضي|نزل|سكن|استوطن)/.test(s)&&/(بالمدينة|بمكة|بالبصرة|بالكوفة|ببغداد|بواسط|بدمشق|بمصر|بنيسابور|بمرو|ببلخ|بالطائف|بصنعاء|باليمن|بالشام|بالرقة|بهيت|بالري|بقزوين|ببخارى|بسمرقند|بالرملة|بحمص|بالفسطاط|بالإسكندرية|بأيلة|بالأهواز|بالموصل|بخراسان|بالعراق|بالعقيق|بالجحفة|بالبقيع|بالأبواء|بالسوس|بالهند|بأصبهان|بهمذان|ببيت المقدس|بالقدس|بالمصيصة|بالثغر)/.test(s)&&s.length<420);
  for(const s of sents.slice(0,9))console.log('  - '+s.slice(0,300));
}
