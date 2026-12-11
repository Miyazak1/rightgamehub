// Actual PG16/17 password authentication and readonly host connections. Only
// fresh labeled containers/networks; source applications are idle fixtures.
import fs from 'node:fs';import path from 'node:path';import {spawnSync} from 'node:child_process';import {randomBytes} from 'node:crypto';
import {loadPublicReleaseDriver} from './agent-public-release-driver.mjs';
import {openPublicReleaseConnections} from './agent-public-release-connections.mjs';
import {containerReceipt,environment,canonical,digest} from './agent-public-release-common.mjs';
const [driverInput,outInput]=process.argv.slice(2),root=path.resolve(import.meta.dirname,'..'),out=path.resolve(outInput??'.');
if(process.argv.length!==4||!/^E:\\CodexData\\build\\Right\\/.test(out)||fs.existsSync(out))throw Error('FRESH_RELEASE_CONNECTION_FIXTURE_REQUIRED');
const driver=loadPublicReleaseDriver(path.resolve(driverInput)),owner='public-release-connections-'+randomBytes(7).toString('hex'),label='codex.public-release-connections.acceptance';
const pgImages=['sha256:029660641a0cfc575b14f336ba448fb8a75fd595d42e1fa316b9fb4378742297','sha256:b8faeff7712663c2773a190181e1246e37e364b887611c04658c28b44e2408fe'],node='sha256:43ac6c60b8f89723f746e8a92ce91abd5017e627ce1ddfe4238355d3a30b772c';
const run=(args,input)=>{const r=spawnSync('docker',args,{input,encoding:'utf8',windowsHide:true,timeout:45000,maxBuffer:32*1024**2});if(r.status!==0)throw Error('PUBLIC_CONNECTION_FIXTURE_OPERATION_FAILED');return r.stdout.trim();},inspect=name=>JSON.parse(run(['inspect',name]))[0];
const inventory=()=>{const ids=run(['ps','-aq','--no-trunc']).split(/\s+/).filter(Boolean);return ids.length?JSON.parse(run(['inspect',...ids])).map(c=>{const {health,...r}=containerReceipt(c);return r;}).sort((a,b)=>a.id.localeCompare(b.id)):[];};
const before=inventory();for(const id of [...pgImages,node])if(run(['image','inspect',id,'--format','{{.Id}}'])!==id)throw Error('PINNED_CONNECTION_FIXTURE_IMAGES_REQUIRED');
if(fs.statfsSync(path.dirname(out)).bavail*fs.statfsSync(path.dirname(out)).bsize<5*1024**3)throw Error('E_CONNECTION_FIXTURE_RESERVE_REQUIRED');
fs.mkdirSync(out,{mode:0o700});const sourceFiles=['scripts/agent-public-release-driver.mjs','scripts/agent-public-release-connections.mjs','scripts/agent-public-release-common.mjs','scripts/verify-agent-public-release-connections-local.mjs'],hashes=Object.fromEntries(sourceFiles.map(p=>[p,digest(fs.readFileSync(path.join(root,p)))]));
fs.writeFileSync(path.join(out,'inventory-before.json'),JSON.stringify(before,null,2)+'\n',{flag:'wx'});const created=[],names={},passwords={},databaseNames={api:'qa_connections_api',qq:'qa_connections_qq'},user='qa_release_reader';let networkCreated=false,connections,failure,proof;
try{
 const ids=run(['network','ls','-q']).split(/\s+/).filter(Boolean),used=JSON.parse(run(['network','inspect',...ids])).flatMap(n=>n.IPAM?.Config??[]).map(v=>v.Subnet),subnet=Array.from({length:10},(_,i)=>'10.253.'+(243+i)+'.0/28').find(x=>!used.includes(x));if(!subnet)throw Error('NEW_CONNECTION_FIXTURE_NETWORK_REQUIRED');
 run(['network','create','--subnet',subnet,'--opt','com.docker.network.bridge.enable_ip_masquerade=false','--label',label+'='+owner,owner]);networkCreated=true;
 for(const [i,role]of ['api','qq'].entries()){
  names['db-'+role]=owner+'-db-'+role;names[role]=owner+'-'+role;passwords[role]=randomBytes(24).toString('hex');const bootstrap=path.join(out,'db-'+role+'.private.env');fs.writeFileSync(bootstrap,'POSTGRES_USER=qa_connection_boot\nPOSTGRES_PASSWORD='+randomBytes(24).toString('hex')+'\n',{flag:'wx',mode:0o600});
  run(['run','-d','--pull','never','--name',names['db-'+role],'--label',label+'='+owner,'--network',owner,'--network-alias','db-'+role,'-p','127.0.0.1::5432','--restart','no','--memory','384m','--tmpfs','/var/lib/postgresql/data:rw,size=268435456','--env-file',bootstrap,pgImages[i]]);created.push(names['db-'+role]);
  let ready=false;for(let n=0;n<80;n++){try{if(run(['exec',names['db-'+role],'psql','-h','127.0.0.1','-U','qa_connection_boot','-d','postgres','-At','-c','SELECT 1'])==='1'){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,250));}if(!ready){
   // Host authentication is intentionally password protected. Socket readiness
   // is accepted only after the final server's TCP port is listening.
   for(let n=0;n<80;n++){try{if(run(['exec',names['db-'+role],'pg_isready','-h','127.0.0.1','-U','qa_connection_boot','-d','postgres']).includes('accepting connections')){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,250));}
  }if(!ready)throw Error('CONNECTION_FIXTURE_DATABASE_NOT_READY');
  run(['exec','-i',names['db-'+role],'psql','-X','-v','ON_ERROR_STOP=1','-U','qa_connection_boot','-d','postgres','-f','-'],"CREATE ROLE "+user+" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS PASSWORD '"+passwords[role]+"';\nCREATE DATABASE "+databaseNames[role]+' OWNER '+user+';\n');
  run(['exec','-i',names['db-'+role],'psql','-X','-v','ON_ERROR_STOP=1','-U',user,'-d',databaseNames[role],'-f','-'],"CREATE TABLE retained_connection_guard(value text);INSERT INTO retained_connection_guard VALUES('retained');\n");
  const source=path.join(out,role+'.private.env');fs.writeFileSync(source,(role==='api'?'DATABASE_URL':'QQ_DATABASE_URL')+'=postgresql://'+user+':'+passwords[role]+'@db-'+role+'/'+databaseNames[role]+'\nDATABASE_SSL=false\n',{flag:'wx',mode:0o600});
  run(['run','-d','--pull','never','--name',names[role],'--label',label+'='+owner,'--network',owner,'--restart','no','--read-only','--memory','32m','--pids-limit','32','--env-file',source,node,'node','-e',"process.on('SIGTERM',()=>process.exit(0));setInterval(()=>{},1000)"]);created.push(names[role]);
 }
 const frame=()=>{const containers=Object.values(names).map(inspect),review={schemaVersion:'agent-public-release-review-v1',executionLocked:true,roles:[],protectedContainers:[],writers:[],databaseBindings:{}};for(const role of ['api','qq']){const app=containers.find(c=>c.Name==='/'+names[role]),db=containers.find(c=>c.Name==='/'+names['db-'+role]);review.roles.push({role,original:containerReceipt(app),environment:{...environment(app)}});review.writers.push(containerReceipt(app));review.protectedContainers.push(containerReceipt(db));review.databaseBindings[role]={container:names['db-'+role],id:db.Id,network:owner,host:'db-'+role,port:5432,database:databaseNames[role],user};}return {containers,review};};
 const original=frame();connections=await openPublicReleaseConnections({...original,driver,transport:'loopback-published'});
 for(const role of ['api','qq']){
  if((await connections[role].pool.query('TABLE retained_connection_guard')).rows[0]?.value!=='retained')throw Error('LIVE_CONNECTION_RETAINED_DATA_MISMATCH');
  let denied=false;try{await connections[role].pool.query('CREATE TABLE should_never_be_created(value text)');}catch(e){denied=e.code==='25006';}if(!denied)throw Error('LIVE_CONNECTION_WRITES_NOT_REFUSED');
 }
 await connections.close();connections=null;
 names.bad=owner+'-bad-source';const badFile=path.join(out,'bad-source.private.env');fs.writeFileSync(badFile,'DATABASE_URL=postgresql://'+user+':'+randomBytes(24).toString('hex')+'@db-api/'+databaseNames.api+'\n',{flag:'wx',mode:0o600});run(['run','-d','--pull','never','--name',names.bad,'--label',label+'='+owner,'--network',owner,'--restart','no','--read-only','--memory','32m','--env-file',badFile,node,'node','-e','setInterval(()=>{},1000)']);created.push(names.bad);
 const bad=frame(),app=bad.containers.find(c=>c.Name==='/'+names.bad);bad.review.roles[0]={role:'api',original:containerReceipt(app),environment:{...environment(app)}};bad.review.writers[0]=containerReceipt(app);
 let badPasswordDenied=false;try{connections=await openPublicReleaseConnections({...bad,driver,transport:'loopback-published'});}catch(e){badPasswordDenied=e.code==='PUBLIC_RELEASE_DATABASE_CONNECTION_FAILED';}if(!badPasswordDenied)throw Error('BAD_PASSWORD_OR_FALLBACK_NOT_REFUSED');
 for(const role of ['api','qq'])if(run(['exec',names['db-'+role],'psql','-X','-At','-U',user,'-d',databaseNames[role],'-c',"SELECT value FROM retained_connection_guard WHERE to_regclass('should_never_be_created') IS NULL"])!=='retained')throw Error('CONNECTION_INSPECTOR_CHANGED_SOURCE_DATA');
 proof={passwordAuthentication:true,liveDatabaseUserAddressAndPortMatched:true,defaultReadonlyEnforcedByBothServers:true,badPasswordDeniedWithoutFallback:true,sourceRowsUnchanged:true,sourceApplicationProcessesSimulated:true,tlsHandshakeTested:false,postgres:['16','17'],modelsInvoked:false,oldTasksRetried:false};
}catch(error){failure={code:/^[A-Z0-9_]+$/.test(error.code??error.message??'')?error.code??error.message:'PUBLIC_CONNECTION_FIXTURE_FAILED'};}
finally{
 await connections?.close().catch(()=>{});
 for(const name of created.reverse()){const c=inspect(name);if(c.Config.Labels?.[label]!==owner||!Object.values(names).includes(c.Name.slice(1)))throw Error('OWNED_CONNECTION_FIXTURE_REQUIRED');run(['rm','-f',c.Id]);}
 if(networkCreated){const n=JSON.parse(run(['network','inspect',owner]))[0];if(n.Labels?.[label]!==owner)throw Error('OWNED_CONNECTION_NETWORK_REQUIRED');run(['network','rm',owner]);}
}
const after=inventory(),existingServicesChanged=canonical(before)!==canonical(after);fs.writeFileSync(path.join(out,'inventory-after.json'),JSON.stringify(after,null,2)+'\n',{flag:'wx'});if(sourceFiles.some(p=>digest(fs.readFileSync(path.join(root,p)))!==hashes[p]))failure={code:'PUBLIC_CONNECTION_SOURCE_CHANGED'};
const accepted=!failure&&!existingServicesChanged&&proof,result={result:accepted?'PUBLIC_RELEASE_CONNECTIONS_LOCAL_ACCEPTED':'PUBLIC_RELEASE_CONNECTIONS_REVIEW_REQUIRED',failure,proof,sourceFileSha256:hashes,driverReceipts:driver.receipts,existingServicesChanged,onlineTouched:false,oldTasksRetried:false,productionExecutionAdapterComplete:false,readyToMerge:false,readyToDeploy:false};fs.writeFileSync(path.join(out,'acceptance.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify({result:result.result,failure}));if(!accepted)process.exitCode=1;
