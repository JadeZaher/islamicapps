const path='C:/Users/atooz/Programming/experiments/islamicapps/';
require(path+'node_modules/dotenv').config({path:path+'.env.local'});
const postgres=require(path+'node_modules/postgres').default||require(path+'node_modules/postgres');
const sql=postgres(process.env.DATABASE_URL_PRODUCTION,{max:1,ssl:'require'});
(async()=>{
 const q=process.argv[2];
 const r=await sql.unsafe(q);
 for(const x of r) console.log(JSON.stringify(x));
 await sql.end();
})().catch(e=>{console.error(e.message);process.exit(1)});
