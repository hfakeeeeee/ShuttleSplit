import {chromium,expect} from '../worker/node_modules/@playwright/test/index.mjs';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import pg from '../worker/node_modules/pg/lib/index.js';
const base=process.env.SHUTTLE_TEST_BASE||'http://localhost:3000/ShuttleSplit/';
if(!['http://localhost:3000/ShuttleSplit/','https://hfakeeeeee.github.io/ShuttleSplit/'].includes(base))throw Error('Wrong test site');
const secrets=JSON.parse(await readFile('.migration/worker-secrets.json','utf8'));
const target=JSON.parse(await readFile('neon/target.json','utf8'));const url=new URL(process.env.NEON_DATABASE_URL);url.hostname=url.hostname.replace('-pooler','');if(url.hostname!==target.hostname)throw Error('Wrong database');url.searchParams.delete('sslmode');url.searchParams.delete('channel_binding');
const db=new pg.Client({connectionString:url.toString(),ssl:{rejectUnauthorized:true}});await db.connect();
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
const team='Migration temporary '+randomUUID(),contexts=[],firebase=[],errors=[],tokens=[];
try{
 for(let i=0;i<2;i++){
  const ctx=await browser.newContext({viewport:{width:1440,height:1000}});contexts.push(ctx);
  ctx.on('request',r=>{if(/firestore\.googleapis|identitytoolkit\.googleapis|securetoken\.googleapis|firebaseappcheck\.googleapis/.test(r.url()))firebase.push(new URL(r.url()).hostname);});
  const page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));
  page.on('response',async r=>{if(r.url().endsWith('/api/auth/unlock')&&r.ok()){const x=await r.json();tokens.push(x.token);}});
  await page.goto(base,{waitUntil:'domcontentloaded'});await expect(page.getByText('Neon',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:/Settings & Configuration/}).click();
  await expect(page.locator('.teams-section .player-card')).toHaveCount(7,{timeout:30000});
  await expect(page.locator('.players-section:not(.teams-section) .player-card')).toHaveCount(56,{timeout:30000});
 }
 const [a,b]=contexts.map(x=>x.pages()[0]);
 await expect(a.getByRole('button',{name:/Add Team/})).toBeDisabled();
 await a.getByPlaceholder('Enter password to unlock').fill(secrets.ADMIN_PASSWORD);await a.getByRole('button',{name:/Unlock$/}).click();
 await expect(a.getByRole('button',{name:/Lock Settings/})).toBeVisible({timeout:15000});
 await a.getByRole('button',{name:/Add Team/}).click();await a.getByPlaceholder('Enter team name').fill(team);await a.locator('.teams-section').getByRole('button',{name:/Save$/}).click();
 await expect(b.locator('.teams-section').getByText(team,{exact:true})).toBeVisible({timeout:15000});
 await b.reload({waitUntil:'domcontentloaded'});await b.getByRole('button',{name:/Settings & Configuration/}).click();await expect(b.locator('.teams-section').getByText(team,{exact:true})).toBeVisible({timeout:15000});
 await expect(b.getByRole('button',{name:/Unlock$/})).toBeVisible();
 a.on('dialog',dialog=>dialog.accept());await a.locator('.teams-section .player-card').filter({hasText:team}).locator('button.btn-danger').click();
 await expect(b.locator('.teams-section').getByText(team,{exact:true})).toHaveCount(0,{timeout:15000});
 await a.getByRole('button',{name:/Lock Settings/}).click();await expect(a.getByRole('button',{name:/Add Team/})).toBeDisabled();
 await a.getByRole('button',{name:/Match Control/}).click();await expect(a.locator('.dispatch-tab')).toBeVisible();
 if(firebase.length)throw Error('Unexpected browser Firebase requests');if(errors.length)throw Error('Browser errors: '+errors.join(';'));
 console.log(JSON.stringify({site:base,browsers:2,importedPlayers:56,importedTeams:7,unlock:true,realtime:true,reload:true,relock:true,matchControl:true,firebaseRequests:0}));
}finally{
 await browser.close();
 const rows=await db.query("SELECT path FROM shuttlesplit_private.documents WHERE split_part(path,'/',1)='teams' AND data->>'name'=$1",[team]);
 for(const row of rows.rows)await db.query('DELETE FROM shuttlesplit_private.documents WHERE path=$1 AND data->>\'name\'=$2',[row.path,team]);
 if(tokens.length)await db.query("DELETE FROM shuttlesplit_private.sessions WHERE token_hash=ANY(SELECT encode(sha256(convert_to(t,'UTF8')),'hex') FROM unnest($1::text[]) t)",[tokens]);
 await db.end();console.log('Generated browser fixtures cleaned');
}
