const {spawnSync}=require('node:child_process');
const backend=process.argv[2];if(!['neon','firebase'].includes(backend))throw Error('Choose neon or firebase');
const env={...process.env,REACT_APP_DATA_BACKEND:backend};
if(backend==='neon'){
 env.REACT_APP_NEON_API_URL='https://shuttlesplit-api.huynguyenquoc-work.workers.dev';
 env.REACT_APP_ADMIN_PASSWORD='';
 for(const key of ['API_KEY','AUTH_DOMAIN','PROJECT_ID','STORAGE_BUCKET','MESSAGING_SENDER_ID','APP_ID'])env['REACT_APP_FIREBASE_'+key]='';
}
const result=spawnSync(process.execPath,[require.resolve('react-scripts/bin/react-scripts.js'),'build'],{stdio:'inherit',env});
process.exit(result.status===null?1:result.status);
