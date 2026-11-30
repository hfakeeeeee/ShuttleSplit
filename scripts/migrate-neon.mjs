import {readFile,writeFile} from 'node:fs/promises';
import pg from '../worker/node_modules/pg/lib/index.js';
import {canonical,digest,decode,project} from './firebase-export.mjs';
const [mode,file]=process.argv.slice(2);
if(!['dry-run','import','compare','backup'].includes(mode)||(!file&&mode!=='backup'))throw Error('Usage: migrate-neon.mjs dry-run|import|compare SNAPSHOT, or backup');
const target=JSON.parse(await readFile('neon/target.json','utf8'));
const url=new URL(process.env.NEON_DATABASE_URL);url.hostname=url.hostname.replace('-pooler','');
if(url.hostname!==target.hostname||url.pathname!=='/neondb')throw Error('Unexpected migration database');
url.searchParams.delete('sslmode');url.searchParams.delete('channel_binding');
const db=new pg.Client({connectionString:url.toString(),ssl:{rejectUnauthorized:true},connectionTimeoutMillis:30000});await db.connect();
try{
 if(mode==='backup'){
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const documents=(await db.query('SELECT * FROM shuttlesplit_private.documents ORDER BY path')).rows;
  const accounts=(await db.query('SELECT * FROM shuttlesplit_private.accounts ORDER BY uid')).rows;
  const sessions=(await db.query('SELECT * FROM shuttlesplit_private.sessions')).rows;
  await db.query('COMMIT');const out='.migration/neon-'+Date.now()+'.json';await writeFile(out,JSON.stringify({documents,accounts,sessions}),{flag:'wx'});console.log(JSON.stringify({backup:out,documents:documents.length}));
 }else{
  const source=JSON.parse(await readFile(file,'utf8'));const {sha256,...payload}=source;
  if(source.project!==project||digest(payload)!==sha256)throw Error('Invalid source snapshot');
  if(source.documents.some(d=>d.path.split('/').length!==2||canonical(decode({mapValue:{fields:d.fields}}))!==canonical(d.data)))throw Error('Unsupported path or field mismatch');
  await db.query('BEGIN');
  try{
   if(mode!=='compare'){
    await db.query(await readFile('neon/001_storage.sql','utf8'));
    await db.query("SELECT pg_advisory_xact_lock(hashtext('shuttlesplit-migration'))");
    if(Number((await db.query('SELECT count(*) n FROM shuttlesplit_private.documents')).rows[0].n))throw Error('Import refuses to overwrite existing Neon data');
    await db.query('INSERT INTO shuttlesplit_private.documents(path,data,source_fields) SELECT x.path,x.data,x.fields FROM jsonb_to_recordset($1::jsonb) AS x(path text,data jsonb,fields jsonb)',[JSON.stringify(source.documents)]);
    await db.query('INSERT INTO shuttlesplit_private.accounts(uid,email,disabled) SELECT x.uid,x.email,x.disabled FROM jsonb_to_recordset($1::jsonb) AS x(uid text,email text,disabled boolean)',[JSON.stringify(source.accounts)]);
    await db.query('INSERT INTO shuttlesplit_private.imports(checksum,document_count) VALUES($1,$2)',[sha256,source.documents.length]);
   }
   const rows=(await db.query('SELECT path,data,source_fields AS fields FROM shuttlesplit_private.documents ORDER BY path')).rows;
   if(canonical(rows.slice().sort((a,b)=>a.path.localeCompare(b.path)))!==canonical(source.documents))throw Error('Neon document comparison failed');
   const accounts=(await db.query('SELECT uid,email,disabled FROM shuttlesplit_private.accounts ORDER BY uid')).rows;
   if(canonical(accounts.sort((a,b)=>a.uid.localeCompare(b.uid)))!==canonical(source.accounts.slice().sort((a,b)=>a.uid.localeCompare(b.uid))))throw Error('Account mapping mismatch');
   await db.query(mode==='dry-run'?'ROLLBACK':'COMMIT');
   console.log(JSON.stringify({mode,verified:true,documents:rows.length,rawFieldsPreserved:true,sourceUnchanged:true,sha256}));
  }catch(e){await db.query('ROLLBACK');throw e;}
 }
}finally{await db.end();}
