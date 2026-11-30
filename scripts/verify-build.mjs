import {readdir,readFile} from 'node:fs/promises';
const mode=process.argv[2];if(!['neon','firebase'].includes(mode))throw Error('Select backend');
const files=(await readdir('build/static/js')).filter(x=>x.endsWith('.js'));
const text=(await Promise.all(files.map(x=>readFile('build/static/js/'+x,'utf8')))).join('\n');
const firebase=/firestore\.googleapis\.com|identitytoolkit\.googleapis\.com|securetoken\.googleapis\.com|firebaseappcheck\.googleapis\.com/.test(text);
if(mode==='neon'&&(firebase||!text.includes('https://shuttlesplit-api.huynguyenquoc-work.workers.dev')))throw Error('Wrong production backend bundle');
if(mode==='firebase'&&!firebase)throw Error('Firebase fallback bundle missing');
if(/postgres(?:ql)?:\/\//.test(text))throw Error('Database credential in frontend');
console.log(JSON.stringify({backend:mode,verified:true,firebaseEndpoints:firebase}));
