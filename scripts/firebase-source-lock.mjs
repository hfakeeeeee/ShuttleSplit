import {readFile,writeFile} from 'node:fs/promises';
import {request,project} from './firebase-export.mjs';
const mode=process.argv[2];if(!['prepare','freeze','restore'].includes(mode))throw Error('Use prepare|freeze|restore');
const base='https://firebaserules.googleapis.com/v1/projects/'+project;
const original=JSON.parse(await readFile('.migration/firebase-original-rules.json','utf8'));
if(original.release.name!==`projects/${project}/releases/cloud.firestore`)throw Error('Unexpected source rules backup');
if(mode==='restore'){
 await request(base+'/releases/cloud.firestore',{release:{name:original.release.name,rulesetName:original.release.rulesetName},updateMask:'rulesetName'},'PATCH');
 console.log(JSON.stringify({restoredSourceRules:true,dataModified:false}));
}else{
 const files=original.rules.source.files.map(file=>{
  let count=0;
  const content=file.content.replace(/allow\s+([a-z,\s]+):\s*if\s+([^;]+);/g,(_,operations,condition)=>{
   const ops=operations.split(',').map(x=>x.trim());const reads=ops.filter(x=>['read','get','list'].includes(x));const writes=ops.filter(x=>['write','create','update','delete'].includes(x));
   if(reads.length+writes.length!==ops.length)throw Error('Unknown operation in rules');if(writes.length)count++;
   return (reads.length?`allow ${reads.join(', ')}: if ${condition};\n      `:'')+(writes.length?`allow ${writes.join(', ')}: if false;`:'');
  });
  if(count!==8)throw Error('Rules changed; review before freezing');return {name:file.name,content};
 });
 await writeFile('.migration/firebase-readonly-rules.json',JSON.stringify({source:{files}}));
 if(mode==='prepare')console.log(JSON.stringify({prepared:true,writeRulesDisabled:8,dataModified:false}));
 else{
  const current=await request(base+'/releases/cloud.firestore');if(current.rulesetName!==original.release.rulesetName)throw Error('Source rules changed since backup');
  const rules=await request(base+'/rulesets',{source:{files}});
  await writeFile('.migration/firebase-lock-ruleset.json',JSON.stringify(rules),{flag:'wx'});
  await request(base+'/releases/cloud.firestore',{release:{name:original.release.name,rulesetName:rules.name},updateMask:'rulesetName'},'PATCH');
  const after=await request(base+'/releases/cloud.firestore');if(after.rulesetName!==rules.name)throw Error('Source lock verification failed');
  console.log(JSON.stringify({sourceWritesDisabled:true,readsPreserved:true,dataModified:false}));
 }
}
