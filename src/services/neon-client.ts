export const apiBase = (process.env.REACT_APP_NEON_API_URL || '').replace(/\/$/,'');
let editorToken='',diagnosticsToken='';
export function setEditorToken(token:string){editorToken=token;}
export function setDiagnosticsToken(token:string){diagnosticsToken=token;}
export async function request<T>(path:string,value?:unknown,kind:'public'|'editor'|'diagnostics'='public'):Promise<T>{
 if(!/^https:\/\/shuttlesplit-api\.[a-z0-9-]+\.workers\.dev$/.test(apiBase))throw Error('Neon API is not configured.');
 const token=kind==='editor'?editorToken:kind==='diagnostics'?diagnosticsToken:'';
 const response=await fetch(apiBase+path,{method:value===undefined?'GET':'POST',headers:{...(token?{Authorization:'Bearer '+token}:{}),...(value===undefined?{}:{'Content-Type':'application/json'})},...(value===undefined?{}:{body:JSON.stringify(value)})});
 const result=await response.json();if(!response.ok)throw Error(result.error||'Unable to load data. Please try again.');return result as T;
}
export async function revoke(kind:'editor'|'diagnostics'){
 try{await request('/api/auth/logout',{},kind);}finally{if(kind==='editor')editorToken='';else diagnosticsToken='';}
}
interface Row {path:string;data:any;version:number}
const listeners=new Map<string,Set<(rows:Row[])=>void>>();
const inflight=new Map<string,Promise<void>>();
const dirty=new Set<string>();
let socket:WebSocket|undefined,heartbeat:ReturnType<typeof setInterval>|undefined,reconnect:ReturnType<typeof setTimeout>|undefined,delay=1000;
export function reportError(error:string){window.dispatchEvent(new CustomEvent('shuttlesplit:backend-error',{detail:error}));}
async function reload(collection:string){
 if(inflight.has(collection)){dirty.add(collection);return inflight.get(collection);}
 if(!listeners.get(collection)?.size)return;
 const work=(async()=>{try{
  const result=await request<{documents:Row[]}>('/api/documents?collection='+encodeURIComponent(collection),undefined,collection==='systemLogs'?'diagnostics':'public');
  listeners.get(collection)?.forEach(cb=>cb(result.documents));
 }catch(error){reportError(error instanceof Error?error.message:'Unable to load data.');}})();
 inflight.set(collection,work);await work;inflight.delete(collection);if(dirty.delete(collection))void reload(collection);
}
function connect(){
 if(!listeners.size||socket||reconnect)return;
 socket=new WebSocket(apiBase.replace(/^https:/,'wss:')+'/api/stream');
 socket.onopen=()=>{delay=1000;listeners.forEach((_,name)=>void reload(name));heartbeat=setInterval(()=>{if(socket?.readyState===WebSocket.OPEN)socket.send('ping');},25000);};
 socket.onmessage=event=>{if(event.data==='pong')return;try{const value=JSON.parse(event.data);if(Array.isArray(value.changed))value.changed.forEach((name:string)=>void reload(name));}catch{/* Ignore unsupported frames. */}};
 socket.onclose=()=>{socket=undefined;if(heartbeat)clearInterval(heartbeat);if(listeners.size){reconnect=setTimeout(()=>{reconnect=undefined;connect();},delay);delay=Math.min(delay*2,30000);}};
 socket.onerror=()=>socket?.close();
}
export function subscribe(collection:string,cb:(rows:Row[])=>void){
 const callbacks=listeners.get(collection)||new Set();callbacks.add(cb);listeners.set(collection,callbacks);void reload(collection);connect();
 return ()=>{callbacks.delete(cb);if(!callbacks.size)listeners.delete(collection);if(!listeners.size){if(reconnect)clearTimeout(reconnect);reconnect=undefined;socket?.close();}};
}
export const mutate=(path:string,operation:'set'|'merge'|'delete',data?:unknown)=>request('/api/mutate',{path,operation,...(data===undefined?{}:{data})},path.startsWith('systemLogs/')?'diagnostics':'editor');
