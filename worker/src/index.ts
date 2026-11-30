import {neon} from '@neondatabase/serverless';
import {applyDispatchAction, type DispatchAction} from '../../src/dispatch';
import {decodeSession,encodeSessionUpdate,type StoredSession} from '../../src/services/sessionStorage';
import type {Player} from '../../src/types';
interface Env { NEON_DATABASE_URL:string; ADMIN_PASSWORD:string; FIREBASE_WEB_API_KEY:string; FIREBASE_PROJECT_ID:string; ALLOWED_ORIGINS:string; HUB:DurableObjectNamespace }
const collections=['players','teams','sessions','billingMonths','plannedSessions','meta','systemLogs'];
class HTTPError extends Error {constructor(public status:number,message:string){super(message);}}
const hash=async(s:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),b=>b.toString(16).padStart(2,'0')).join('');
async function body(request:Request){
 if(!request.body)throw new HTTPError(400,'Missing body');
 const reader=request.body.getReader();const decoder=new TextDecoder();let n=0,text='';
 for(;;){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>1_000_000){await reader.cancel();throw new HTTPError(413,'Request too large');}text+=decoder.decode(value,{stream:true});}
 try{return JSON.parse(text+decoder.decode());}catch{throw new HTTPError(400,'Invalid JSON');}
}
function validPath(path:unknown):asserts path is string {
 if(typeof path!=='string'||!/^([A-Za-z]+)\/[^/\u0000-\u001f]{1,160}$/.test(path)||!collections.includes(path.split('/')[0]))throw new HTTPError(400,'Invalid document path');
 if(path.startsWith('meta/')&&!['meta/settings','meta/sessionSettings'].includes(path))throw new HTTPError(400,'Unknown settings document');
}
function validData(data:unknown){if(!data||typeof data!=='object'||Array.isArray(data))throw new HTTPError(400,'Invalid document data');}
function monthOf(data:Record<string,any>,planned=false){
 if(!planned&&data.monthId)return data.monthId;
 const match=String(data.date||'').match(/^(\d{4}-\d{2})/);if(match)return match[1];
 const d=data.date?new Date(data.date):new Date();if(Number.isNaN(d.getTime()))return new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Ho_Chi_Minh'}).slice(0,7);
 return d.toLocaleDateString('en-CA',{timeZone:'Asia/Ho_Chi_Minh'}).slice(0,7);
}
export class ShuttleHub {
 private pending:Promise<unknown>=Promise.resolve();
 constructor(private ctx:DurableObjectState,private env:Env){ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping','pong'));}
 private async rate(request:Request,auth=false){
  const window=Math.floor(Date.now()/60000);const key='rate:'+await hash(request.headers.get('CF-Connecting-IP')||'unknown')+':'+(auth?'auth':'api');
  const old=await this.ctx.storage.get<{window:number;count:number}>(key);const count=old?.window===window?old.count+1:1;
  if(count>(auth?10:600))throw new HTTPError(429,'Too many requests. Try again in a minute.');
  await this.ctx.storage.put(key,{window,count});
 }
 private async session(request:Request,kind:'editor'|'diagnostics'){
  const token=request.headers.get('Authorization')?.replace(/^Bearer /,'');if(!token||!/^[a-f0-9]{64}$/.test(token))throw new HTTPError(401,'Unlock Settings first.');
  const sql=neon(this.env.NEON_DATABASE_URL);const rows=await sql`SELECT kind,uid,email FROM shuttlesplit_private.sessions WHERE token_hash=${await hash(token)} AND expires_at>now()`;
  if(!rows.length||rows[0].kind!==kind)throw new HTTPError(403,kind==='diagnostics'?'Sign in to diagnostics first.':'Unlock Settings first.');return rows[0];
 }
 private async issue(kind:'editor'|'diagnostics',uid:string|null=null,email:string|null=null){
  const token=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');
  const sql=neon(this.env.NEON_DATABASE_URL);
  await sql`INSERT INTO shuttlesplit_private.sessions(token_hash,kind,uid,email,expires_at) VALUES(${await hash(token)},${kind},${uid},${email},now()+interval '8 hours')`;
  return {token,...(uid?{user:{uid,email}}:{})};
 }
 private notify(changed:string[]){for(const ws of this.ctx.getWebSockets()){try{ws.send(JSON.stringify({changed:[...new Set(changed)]}));}catch{ws.close();}}}
 async fetch(request:Request):Promise<Response>{
  const work=this.pending.then(()=>this.handle(request));this.pending=work.catch(()=>{});return work;
 }
 private async handle(request:Request):Promise<Response>{
  try{
   const url=new URL(request.url);const path=url.pathname;
   if(path==='/api/health')return Response.json({ok:true,backend:'neon',project:'purple-firefly-76091418',realtime:'websocket',diagnosticsIdentity:'firebase-server-bridge'});
   await this.rate(request,path.startsWith('/api/auth/'));
   const sql=neon(this.env.NEON_DATABASE_URL);
   if(path==='/api/stream'&&request.headers.get('Upgrade')==='websocket'){
    if(this.ctx.getWebSockets().length>=200)throw new HTTPError(429,'Connection limit reached');
    const pair=new WebSocketPair();this.ctx.acceptWebSocket(pair[1]);pair[1].send(JSON.stringify({connected:true}));return new Response(null,{status:101,webSocket:pair[0]});
   }
   if(path==='/api/auth/unlock'&&request.method==='POST'){
    const value=await body(request);if(typeof value.password!=='string'||!this.env.ADMIN_PASSWORD||await hash(value.password)!==await hash(this.env.ADMIN_PASSWORD))throw new HTTPError(403,'Incorrect password');
    return Response.json(await this.issue('editor'));
   }
   if(path==='/api/auth/diagnostics'&&request.method==='POST'){
    const value=await body(request);
    if(typeof value.email!=='string'||typeof value.password!=='string'||value.email.length>254||value.password.length>4096)throw new HTTPError(400,'Invalid credentials');
    const accounts=await sql`SELECT uid,email FROM shuttlesplit_private.accounts WHERE lower(email)=lower(${value.email.trim()}) AND NOT disabled`;
    if(!accounts.length)throw new HTTPError(401,'Invalid email or password');
    // Preserve the existing identity provider/passwords. Only the Worker calls
    // Firebase Auth; no Firebase request or credential is sent to the browser.
    const signed=await fetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key='+encodeURIComponent(this.env.FIREBASE_WEB_API_KEY),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:value.email.trim(),password:value.password,returnSecureToken:true}),signal:AbortSignal.timeout(15000)});
    const result=await signed.json() as {localId?:string;email?:string;error?:{message?:string}};
    if(!signed.ok&&!['INVALID_LOGIN_CREDENTIALS','EMAIL_NOT_FOUND','INVALID_PASSWORD','USER_DISABLED','INVALID_EMAIL'].includes(result.error?.message||''))throw new HTTPError(signed.status===429?429:503,'Diagnostics sign-in is temporarily unavailable. Please try again.');
    if(!signed.ok||result.localId!==accounts[0].uid||result.email?.toLowerCase()!==accounts[0].email.toLowerCase())throw new HTTPError(401,'Invalid email or password');
    return Response.json(await this.issue('diagnostics',accounts[0].uid,accounts[0].email));
   }
   if(path==='/api/auth/logout'&&request.method==='POST'){
    const token=request.headers.get('Authorization')?.replace(/^Bearer /,'');if(token)await sql`DELETE FROM shuttlesplit_private.sessions WHERE token_hash=${await hash(token)}`;
    return Response.json({ok:true});
   }
   if(path==='/api/documents'&&request.method==='GET'){
    const collection=url.searchParams.get('collection');if(!collection||!collections.includes(collection))throw new HTTPError(400,'Invalid collection');
    if(collection==='systemLogs')await this.session(request,'diagnostics');
    const rows=await sql`SELECT path,data,version FROM shuttlesplit_private.documents WHERE split_part(path,'/',1)=${collection} AND array_length(string_to_array(path,'/'),1)=2 ORDER BY path`;
    return Response.json({documents:rows});
   }
   if(path==='/api/mutate'&&request.method==='POST'){
    const value=await body(request);validPath(value.path);const collection=value.path.split('/')[0];await this.session(request,collection==='systemLogs'?'diagnostics':'editor');
    if(value.operation==='delete')await sql`DELETE FROM shuttlesplit_private.documents WHERE path=${value.path}`;
    else if(value.operation==='set'||value.operation==='merge'){
     validData(value.data);
     if(collection==='sessions'&&Object.prototype.hasOwnProperty.call(value.data,'dispatch'))throw new HTTPError(400,'Use the match action endpoint to update dispatch');
     if(value.operation==='merge')await sql`INSERT INTO shuttlesplit_private.documents(path,data) VALUES(${value.path},${JSON.stringify(value.data)}::jsonb) ON CONFLICT(path) DO UPDATE SET data=shuttlesplit_private.documents.data||EXCLUDED.data,version=shuttlesplit_private.documents.version+1,updated_at=now()`;
     else await sql`INSERT INTO shuttlesplit_private.documents(path,data) VALUES(${value.path},${JSON.stringify(value.data)}::jsonb) ON CONFLICT(path) DO UPDATE SET data=EXCLUDED.data,version=shuttlesplit_private.documents.version+1,updated_at=now()`;
    }else throw new HTTPError(400,'Unknown operation');
    this.notify([collection]);return Response.json({ok:true});
   }
   if(path==='/api/dispatch'&&request.method==='POST'){
    await this.session(request,'editor');const value=await body(request);if(!Number.isSafeInteger(value.sessionId)||value.sessionId<=0||!value.action||typeof value.action.type!=='string')throw new HTTPError(400,'Invalid match action');
    if(!['attendance','courts','start','delete','reset','edit','finish','cancel'].includes(value.action.type))throw new HTTPError(400,'Unknown match action');
    const document='sessions/'+value.sessionId;
    for(let i=0;i<5;i++){
     const [current,roster]=await sql.transaction([sql`SELECT data,version FROM shuttlesplit_private.documents WHERE path=${document}`,sql`SELECT data FROM shuttlesplit_private.documents WHERE split_part(path,'/',1)='players'`]);
     if(!current.length)throw new HTTPError(404,'This session no longer exists.');
     const updates=encodeSessionUpdate(applyDispatchAction(decodeSession(current[0].data as StoredSession),roster.map(x=>x.data as Player),value.action as DispatchAction,Date.now()));
     const saved=await sql`UPDATE shuttlesplit_private.documents SET data=data||${JSON.stringify(updates)}::jsonb,version=version+1,updated_at=now() WHERE path=${document} AND version=${current[0].version} RETURNING version`;
     if(saved.length){this.notify(['sessions']);return Response.json({ok:true});}
    }throw new HTTPError(409,'Session changed. Please try again.');
   }
   if(path==='/api/delete-month'&&request.method==='POST'){
    await this.session(request,'editor');const value=await body(request);if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(value.monthId))throw new HTTPError(400,'Invalid month');
    // All application mutations run through this single serialized hub. One
    // atomic delete preserves the other months and diagnostics.
    const rows=await sql`SELECT path,data FROM shuttlesplit_private.documents WHERE split_part(path,'/',1) IN ('sessions','plannedSessions')`;
    const paths=[...rows.filter(x=>monthOf(x.data,x.path.startsWith('plannedSessions/'))===value.monthId).map(x=>x.path),'billingMonths/'+value.monthId];
    await sql`DELETE FROM shuttlesplit_private.documents WHERE path=ANY(${paths}::text[])`;
    this.notify(['sessions','plannedSessions','billingMonths']);return Response.json({ok:true});
   }
   throw new HTTPError(404,'Not found');
  }catch(error){const status=error instanceof HTTPError?error.status:400;return Response.json({error:status>=500?'Service unavailable':error instanceof Error?error.message:'Request failed'},{status});}
 }
 webSocketMessage(ws:WebSocket,message:string|ArrayBuffer){if(message==='ping')ws.send('pong');else ws.close(1008,'Unsupported message');}
 webSocketClose(ws:WebSocket,code:number){ws.close(code);}
 webSocketError(ws:WebSocket){ws.close(1011,'Connection error');}
}
export default {
 async fetch(request:Request,env:Env):Promise<Response>{
  const origin=request.headers.get('Origin');const allowed=env.ALLOWED_ORIGINS.split(',');
  if(origin&&!allowed.includes(origin))return Response.json({error:'Origin not allowed'},{status:403});
  const headers={'Access-Control-Allow-Origin':origin||allowed[0],Vary:'Origin','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'Access-Control-Allow-Methods':'GET,POST,OPTIONS','Access-Control-Allow-Headers':'Authorization,Content-Type'}});
  const response=await env.HUB.get(env.HUB.idFromName('production')).fetch(request);
  if(response.status===101)return response;
  return new Response(response.body,{status:response.status,headers:{...Object.fromEntries(response.headers),...headers}});
 },
 async scheduled(_event:ScheduledController,env:Env){const sql=neon(env.NEON_DATABASE_URL);await sql`DELETE FROM shuttlesplit_private.sessions WHERE expires_at<now()`;},
} satisfies ExportedHandler<Env>;
