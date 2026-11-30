import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID,createHash} from 'node:crypto';
import pg from '../worker/node_modules/pg/lib/index.js';
const base='https://shuttlesplit-api.huynguyenquoc-work.workers.dev';
const secrets=JSON.parse(await readFile('.migration/worker-secrets.json','utf8'));
const target=JSON.parse(await readFile('neon/target.json','utf8'));
const url=new URL(process.env.NEON_DATABASE_URL);url.hostname=url.hostname.replace('-pooler','');if(url.hostname!==target.hostname)throw Error('Wrong test target');url.searchParams.delete('sslmode');url.searchParams.delete('channel_binding');
const db=new pg.Client({connectionString:url.toString(),ssl:{rejectUnauthorized:true}});await db.connect();
let token,ws;const id=Date.now(),path='sessions/'+id,team='teams/migration_'+randomUUID();
async function call(path,value,auth=token){const r=await fetch(base+path,{method:value===undefined?'GET':'POST',headers:{Origin:'https://hfakeeeeee.github.io',...(value===undefined?{}:{'Content-Type':'application/json'}),...(auth?{Authorization:'Bearer '+auth}:{})},...(value===undefined?{}:{body:JSON.stringify(value)})});return {status:r.status,data:await r.json()};}
try{
 const future=await db.query("SELECT path FROM shuttlesplit_private.documents WHERE path LIKE 'billingMonths/2099-12' OR (split_part(path,'/',1) IN ('sessions','plannedSessions') AND (data->>'monthId'='2099-12' OR data->>'date' LIKE '2099-12%'))");
 if(future.rowCount)throw Error('Fixture month already has data; refusing destructive test');
 assert.equal((await call('/api/health')).data.backend,'neon');
 assert.equal((await call('/api/documents?collection=systemLogs',undefined,'')).status,401);
 assert.equal((await call('/api/mutate',{path:team,operation:'set',data:{id:team.split('/')[1],name:'Temporary migration fixture'}},'')).status,401);
 assert.equal((await call('/api/auth/unlock',{password:'invalid-'+randomUUID()},'')).status,403);
 const unlocked=await call('/api/auth/unlock',{password:secrets.ADMIN_PASSWORD},'');assert.equal(unlocked.status,200);token=unlocked.data.token;
 ws=new WebSocket(base.replace('https:','wss:')+'/api/stream');await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;setTimeout(()=>reject(Error('WS timeout')),10000).unref();});
 const changed=new Promise((resolve,reject)=>{ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.changed?.includes('teams'))resolve();};setTimeout(()=>reject(Error('No realtime invalidation')),10000).unref();});
 assert.equal((await call('/api/mutate',{path:team,operation:'set',data:{id:team.split('/')[1],name:'Temporary migration fixture'}})).status,200);await changed;
 const roster=(await call('/api/documents?collection=players')).data.documents.map(x=>x.data).slice(0,4);assert.equal(roster.length,4);
 assert.equal((await call('/api/mutate',{path,operation:'set',data:{id,name:'Temporary migration fixture',date:'2099-12-01',monthId:'2099-12',participants:[]}})).status,200);
 for(const player of roster)assert.equal((await call('/api/dispatch',{sessionId:id,action:{type:'attendance',playerId:player.id,present:true}})).status,200);
 const sides=[roster.slice(0,2).map(x=>x.id),roster.slice(2).map(x=>x.id)];
 const starts=await Promise.all([1,2].map(n=>call('/api/dispatch',{sessionId:id,action:{type:'start',court:1,sides,id:'fixture-match-'+n}})));
 assert.deepEqual(starts.map(x=>x.status).sort(),[200,400]);
 let data=(await db.query('SELECT data FROM shuttlesplit_private.documents WHERE path=$1',[path])).rows[0].data;
 assert.equal(data.dispatch.matches.length,1);assert.deepEqual(data.participants.sort(),roster.map(x=>x.id).sort());
 assert.equal((await call('/api/mutate',{path,operation:'merge',data:{name:'Temporary migration fixture',waterFee:1000}})).status,200);
 data=(await db.query('SELECT data FROM shuttlesplit_private.documents WHERE path=$1',[path])).rows[0].data;assert.equal(data.dispatch.matches.length,1);
 assert.equal((await call('/api/dispatch',{sessionId:id,action:{type:'finish',matchId:data.dispatch.matches[0].id}})).status,200);
 assert.equal((await call('/api/delete-month',{monthId:'2099-12'})).status,200);
 assert.equal((await db.query('SELECT 1 FROM shuttlesplit_private.documents WHERE path=$1',[path])).rowCount,0);
 await call('/api/auth/logout',{});assert.equal((await call('/api/mutate',{path:team,operation:'delete'})).status,403);
 console.log(JSON.stringify({api:true,realtime:true,lockedWritesDenied:true,privateLogsDenied:true,concurrentMatchStartsSafe:true,feeEditPreservesDispatch:true,deleteMonth:true,revokedSessionDenied:true}));
}finally{
 ws?.close();
 const owned=await db.query('SELECT path,data FROM shuttlesplit_private.documents WHERE path=ANY($1::text[])',[[path,team]]);
 if(owned.rows.some(x=>x.data.name!=='Temporary migration fixture'))throw Error('Refuse cleanup of non-fixture data');
 await db.query('DELETE FROM shuttlesplit_private.documents WHERE path=ANY($1::text[])',[[path,team]]);
 if(token)await db.query('DELETE FROM shuttlesplit_private.sessions WHERE token_hash=$1',[createHash('sha256').update(token).digest('hex')]);
 await db.end();console.log('Generated fixtures cleaned');
}
