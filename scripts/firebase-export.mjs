import {createRequire} from 'node:module';
import {join} from 'node:path';
import {mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const require=createRequire(import.meta.url);
const auth=require(join(process.env.APPDATA,'npm/node_modules/firebase-tools/lib/auth.js'));
const account=auth.getGlobalDefaultAccount();
if(!account?.tokens?.refresh_token)throw Error('Run firebase login --reauth');
const {access_token}=await auth.getAccessToken(account.tokens.refresh_token,['https://www.googleapis.com/auth/cloud-platform']);
export const project='shuttersplit-cccfe';
export async function request(url,body,method=body?'POST':'GET'){
 const r=await fetch(url,{method,headers:{Authorization:'Bearer '+access_token,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(60000)});
 const data=await r.json();if(!r.ok)throw Error('Firebase HTTP '+r.status+': '+(data.error?.message||'request failed'));return data;
}
export const base=`https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents`;
export function decode(v){
 if('nullValue'in v)return null;
 if('stringValue'in v)return v.stringValue;
 if('booleanValue'in v)return v.booleanValue;
 if('integerValue'in v){const n=Number(v.integerValue);if(!Number.isSafeInteger(n))throw Error('Unsafe integer');return n;}
 if('doubleValue'in v&&Number.isFinite(Number(v.doubleValue)))return Number(v.doubleValue);
 if('timestampValue'in v){const ms=Date.parse(v.timestampValue);if(!Number.isFinite(ms))throw Error('Invalid timestamp');return {seconds:Math.floor(ms/1000),nanoseconds:Number((v.timestampValue.match(/\.(\d+)/)?.[1]||'').padEnd(9,'0'))};}
 if('mapValue'in v)return Object.fromEntries(Object.entries(v.mapValue.fields||{}).map(([k,x])=>[k,decode(x)]));
 if('arrayValue'in v)return (v.arrayValue.values||[]).map(decode);
 throw Error('Unsupported Firestore type '+Object.keys(v).join(','));
}
export const canonical=v=>Array.isArray(v)?'['+v.map(canonical).join(',')+']':v&&typeof v==='object'?'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}':JSON.stringify(v);
export const digest=v=>createHash('sha256').update(canonical(v)).digest('hex');
export async function snapshot(){
 const read=await request(base+':runQuery',{structuredQuery:{from:[{collectionId:'players'}],limit:1}});
 const readTime=read.at(-1)?.readTime;if(!readTime)throw Error('Missing read timestamp');
 async function ids(parent=''){let pageToken;const all=[];do{const r=await request(base+(parent?'/'+parent:'')+':listCollectionIds',{pageSize:1000,readTime,...(pageToken?{pageToken}:{})});all.push(...r.collectionIds||[]);pageToken=r.nextPageToken;}while(pageToken);return all;}
 const roots=await ids();
 const allowed=['players','teams','sessions','plannedSessions','billingMonths','meta','systemLogs'];
 if(roots.some(x=>!allowed.includes(x)))throw Error('Unknown root collection');
 const documents=[];
 async function walk(path){let pageToken;do{
 const u=new URL(base+'/'+path);u.searchParams.set('pageSize','1000');u.searchParams.set('showMissing','true');u.searchParams.set('readTime',readTime);if(pageToken)u.searchParams.set('pageToken',pageToken);
 const r=await request(u);for(const d of r.documents||[]){const rel=d.name.slice(base.split('/v1/')[1].length+1);if(!d.name.startsWith(base.split('/v1/')[1]+'/'))throw Error('Invalid document path');if(d.createTime)documents.push({path:rel,fields:d.fields||{},data:decode({mapValue:{fields:d.fields||{}}})});for(const child of await ids(rel))await walk(rel+'/'+child);}pageToken=r.nextPageToken;
 }while(pageToken);}
 for(const collection of roots)await walk(collection);
 const accounts=[];let pageToken;do{const u=new URL(`https://identitytoolkit.googleapis.com/v1/projects/${project}/accounts:batchGet`);u.searchParams.set('maxResults','1000');if(pageToken)u.searchParams.set('nextPageToken',pageToken);const r=await request(u);accounts.push(...(r.users||[]).map(x=>({uid:x.localId,email:x.email||null,disabled:!!x.disabled})));pageToken=r.nextPageToken;}while(pageToken);
 const payload={project,readTime,documents:documents.sort((a,b)=>a.path.localeCompare(b.path)),accounts};return {...payload,sha256:digest(payload)};
}
if(process.argv[1]?.endsWith('firebase-export.mjs')){
 const data=await snapshot();await mkdir('.migration',{recursive:true});const file='.migration/firebase-'+Date.now()+'.json';await writeFile(file,JSON.stringify(data),{flag:'wx'});
 console.log(JSON.stringify({file,sha256:data.sha256,readTime:data.readTime,documents:data.documents.length,collections:Object.fromEntries([...new Set(data.documents.map(d=>d.path.split('/')[0]))].map(c=>[c,data.documents.filter(d=>d.path.startsWith(c+'/')).length])),emailAccounts:data.accounts.filter(x=>x.email).length,subcollections:data.documents.filter(x=>x.path.split('/').length>2).length}));
}
