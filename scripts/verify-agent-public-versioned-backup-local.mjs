// All source, target, writer and gateway processes here are fresh labelled
// fixtures. Real PG16/17 backup+restore; no application/model/QQ login is used.
import fs from 'node:fs';import path from 'node:path';import {spawnSync} from 'node:child_process';import {createRequire} from 'node:module';import {randomBytes} from 'node:crypto';
import {digest,containerReceipt,fileReceipt} from './agent-public-release-common.mjs';
import {acquireHostReleaseLease,createHostWriterBarrier} from './agent-public-host-barrier.mjs';
import {acquirePublicReleaseFence} from '../shared/publication-fence.mjs';
import {inspectPublicationDatabaseWindow} from './agent-public-database-window.mjs';
import {createVersionedPublicBackup,verifyVersionedPublicBackup} from './agent-public-versioned-backup.mjs';
const [out,pgDirectory]=process.argv.slice(2).map(p=>path.resolve(p));
if(process.argv.length!==4||!/^E:\\CodexData\\build\\Right\\/.test(out)||fs.existsSync(out))throw Error('FRESH_VERSIONED_BACKUP_OUTPUT_REQUIRED');
const pgPackage=JSON.parse(fs.readFileSync(path.join(pgDirectory,'package.json')));if(pgPackage.name!=='pg'||pgPackage.version!=='8.23.0')throw Error('EXISTING_PINNED_PG_DRIVER_REQUIRED');
const {Pool}=createRequire(path.join(pgDirectory,'package.json'))(pgDirectory),owner='public-backup-'+randomBytes(7).toString('hex'),label='codex.public-backup.acceptance',created=[],pools=[];
const run=(args,input)=>{const r=spawnSync('docker',args,{input,encoding:'utf8',windowsHide:true,timeout:60000,maxBuffer:8*1024**2});if(r.status!==0)throw Error('PUBLIC_BACKUP_FIXTURE_CONTROL_FAILED');return r.stdout.trim();};
const inventory=()=>{const ids=run(['ps','-aq']).split(/\s+/).filter(Boolean);return ids.length?JSON.parse(run(['inspect',...ids])).map(c=>({id:c.Id,running:c.State.Running,paused:c.State.Paused,startedAt:c.State.StartedAt,restarts:c.RestartCount})).sort((a,b)=>a.id.localeCompare(b.id)):[];};
const before=inventory();fs.mkdirSync(out,{recursive:true});let network=false,lease,fence,proof,failure,jointWindowTested=false;
const records=[],user='qa_backup_owner',node='sha256:43ac6c60b8f89723f746e8a92ce91abd5017e627ce1ddfe4238355d3a30b772c';
const sql='SELECT json_build_object(\'rows\',(SELECT json_agg(t ORDER BY id) FROM retained_fixture t),\'sequence\',(SELECT json_build_array(last_value,is_called) FROM retained_sequence),\'constraint\',(SELECT json_agg(x ORDER BY conname) FROM (SELECT conname,pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid=\'retained_fixture\'::regclass) x)) AS proof';
const configurations=[['api','16','sha256:029660641a0cfc575b14f336ba448fb8a75fd595d42e1fa316b9fb4378742297'],['qq','17','sha256:b8faeff7712663c2773a190181e1246e37e364b887611c04658c28b44e2408fe']];
const oldLocks=Array.from({length:3},(_,i)=>{const file=path.join(out,'old-lock-'+i+'.json');fs.writeFileSync(file,JSON.stringify({executionLocked:true,fixture:i}));return fileReceipt(file);});
try{
 const networks=run(['network','ls','-q']).split(/\s+/).filter(Boolean),used=JSON.parse(run(['network','inspect',...networks])).flatMap(n=>n.IPAM?.Config??[]).map(c=>c.Subnet);
 const subnet=Array.from({length:10},(_,i)=>'10.253.'+(243+i)+'.0/28').find(x=>!used.includes(x));if(!subnet)throw Error('FRESH_BACKUP_NETWORK_REQUIRED');
 run(['network','create','--subnet',subnet,'--opt','com.docker.network.bridge.enable_ip_masquerade=false','--label',label+'='+owner,owner]);network=true;
 const sources={},targets={},scopes={},originalData={};
 for(const [role,version,image]of configurations){
  const database='qa_backup_origin_'+role;
  for(const kind of ['source','target']){
   const name=owner+'-'+role+'-'+kind;run(['run','-d','--pull','never','--name',name,'--label',label+'='+owner,'--network',kind==='source'?owner:'none',...(kind==='source'?['-p','127.0.0.1::5432']:[]),'--restart','no','--memory','384m','--tmpfs','/var/lib/postgresql/data:rw,size=268435456','-e','POSTGRES_USER=qa_ledger_test','-e','POSTGRES_HOST_AUTH_METHOD=trust',image]);created.push(name);
   let ready=false;for(let i=0;i<80;i++){try{run(['exec',name,'pg_isready','-h','127.0.0.1','-U','qa_ledger_test']);if(run(['exec',name,'psql','-h','127.0.0.1','-U','qa_ledger_test','-d','postgres','-At','-c','SELECT 1'])==='1'){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,250));}if(!ready)throw Error('OWNED_BACKUP_DATABASE_NOT_READY');
   run(['exec','-i',name,'psql','-X','-U','qa_ledger_test','-d','postgres','-v','ON_ERROR_STOP=1'],`CREATE ROLE ${user} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS; CREATE DATABASE ${database} OWNER ${user};`);
   const c=JSON.parse(run(['inspect',name]))[0];
   if(kind==='target'){targets[role]=c;continue;}
   const port=c.NetworkSettings.Ports['5432/tcp'][0].HostPort,pool=new Pool({connectionString:'postgresql://'+user+'@127.0.0.1:'+port+'/'+database,max:4});pools.push(pool);
   const privileges=(await pool.query('SELECT rolsuper,rolcreatedb,rolcreaterole,rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows[0];if(Object.values(privileges).some(Boolean))throw Error('ORDINARY_BACKUP_ROLE_REQUIRED');
   await pool.query("CREATE TABLE retained_fixture(id integer PRIMARY KEY,value jsonb NOT NULL,history text[] NOT NULL,CHECK(id>0));CREATE SEQUENCE retained_sequence START 42;INSERT INTO retained_fixture VALUES(1,'{\"version\":1}',ARRAY['old','current']),(2,'{\"version\":2}',ARRAY['retained']);SELECT nextval('retained_sequence')");
   originalData[role]=(await pool.query(sql)).rows[0].proof;
   const address=(await pool.query('SELECT host(inet_client_addr()) address')).rows[0].address;
   sources[role]={container:containerReceipt(c),database,user,port:5432};scopes[role]={pool,database,user,allowedIdleAddresses:[address]};
   records.push({role,postgres:version,ordinarySourceRole:true,sourceId:c.Id,targetId:null});
  }
 }
 const roleNames={};for(const role of ['api','executor','qq','web','scheduler']){const name=owner+'-'+role+'-writer';run(['run','-d','--pull','never','--name',name,'--label',label+'='+owner,'--network','none','--restart','no','--memory','64m','--read-only','--entrypoint','node',node,'-e',"process.on('SIGTERM',()=>process.exit(0));setInterval(()=>{},1000)"]);created.push(name);roleNames[role]=name;}
 await new Promise(r=>setTimeout(r,500));
 const all=JSON.parse(run(['inspect',...run(['ps','-aq']).split(/\s+/).filter(Boolean)])),roles=[],retainedWriters=[],protectedContainers=[];
 for(const c of all){const name=c.Name.replace(/^\//,''),role=Object.keys(roleNames).find(r=>roleNames[r]===name),receipt=containerReceipt(c);if(role==='scheduler')retainedWriters.push(receipt);else if(role)roles.push({role,original:receipt});else protectedContainers.push(receipt);}
 lease=acquireHostReleaseLease({lockDirectory:path.join(out,'host-lease'),recordDirectory:path.join(out,'journal'),bindingSha256:digest({roles,retainedWriters,protectedContainers})});
 fence=await acquirePublicReleaseFence({apiPool:scopes.api.pool,qqPool:scopes.qq.pool});
 const barrier=createHostWriterBarrier({roles,retainedWriters,protectedContainers,inputFiles:oldLocks,lease,fence});await barrier.establish();
 const assertQuiet=()=>inspectPublicationDatabaseWindow({...scopes,fence});if(!(await assertQuiet()).clear)throw Error('OWNED_BACKUP_WINDOW_NOT_CLEAR');jointWindowTested=true;
 const retained=path.join(out,'retained-older-backup.fixture');fs.writeFileSync(retained,'older fixture retained');const retainedHash=fileReceipt(retained).sha256;
 proof=await createVersionedPublicBackup({sources,directory:path.join(out,'backup-new-version'),fence,barrier,assertQuiet,lease,maxBytes:32*1024**2});
 if(!verifyVersionedPublicBackup(proof).fresh)throw Error('REAL_BACKUP_PIN_NOT_FRESH');
 for(const record of records){const role=record.role,target=targets[role],database=sources[role].database;record.targetId=target.Id;
  // The target ID is freshly created and independently labelled. Never use a
  // source ID in a restore command, and never mount an existing data volume.
  if(target.Config.Labels?.[label]!==owner||target.Mounts.some(m=>m.Type!=='tmpfs')||Object.values(sources).some(s=>s.container.id===target.Id))throw Error('OWNED_RESTORE_TARGET_REQUIRED');
  run(['exec','-i',target.Id,'pg_restore','--exit-on-error','--no-owner','--no-privileges','-U',user,'-d',database],fs.readFileSync(path.join(proof.directory,role+'.dump')));
  const restored=JSON.parse(run(['exec',target.Id,'psql','-X','-U',user,'-d',database,'-At','-v','ON_ERROR_STOP=1','-c',sql]));if(canonicalData(restored)!==canonicalData(originalData[role]))throw Error('ISOLATED_BACKUP_RESTORE_MISMATCH');
  const current=(await scopes[role].pool.query(sql)).rows[0].proof;if(canonicalData(current)!==canonicalData(originalData[role]))throw Error('BACKUP_SOURCE_CHANGED');
  record.tableRowsRestored=2;record.sequenceRestored=true;record.constraintsRestored=true;record.originalDataUnchanged=true;
 }
 if(fileReceipt(retained).sha256!==retainedHash||oldLocks.some(r=>fileReceipt(r.path).sha256!==r.sha256))throw Error('RETAINED_BACKUP_OR_OLD_LOCK_CHANGED');
 await barrier.assertHeld();await fence.assertHeld();lease.finish();lease=null;
}catch(error){failure={code:/^[A-Z0-9_]+$/.test(error.code??error.message??'')?error.code??error.message:'PUBLIC_BACKUP_FIXTURE_FAILED'};try{lease?.review(failure.code);}catch{}}
finally{
 await fence?.release().catch(()=>{});for(const pool of pools)await pool.end();lease?.abandon();
 for(const name of created.reverse()){const c=JSON.parse(run(['inspect',name]))[0];if(c.Config.Labels?.[label]!==owner)throw Error('OWNED_BACKUP_FIXTURE_REQUIRED');if(c.State.Paused)run(['unpause',c.Id]);run(['rm','-f',c.Id]);}
 if(network)run(['network','rm',owner]);
}
function canonicalData(value){if(Array.isArray(value))return '['+value.map(canonicalData).join(',')+']';if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonicalData(value[k])).join(',')+'}';return JSON.stringify(value);}
if(JSON.stringify(before)!==JSON.stringify(inventory()))throw Error('EXISTING_SERVICE_CHANGED');
const receipt={result:failure?'PUBLIC_VERSIONED_BACKUP_LOCAL_REVIEW_REQUIRED':'PUBLIC_VERSIONED_BACKUP_AND_ISOLATED_RESTORE_LOCAL_ACCEPTED',failure,records,proof,realHostBarrierAndDatabaseFence:jointWindowTested,simulatedWriterProcesses:true,actualApplicationPromotionTested:false,sourceDatabasesFreshFixtures:true,existingServicesChanged:false,onlineTouched:false,modelsInvoked:false,oldTasksRetried:false,crossDatabaseAtomic:false,clusterRoleCredentialsRestored:false,externalVolumesCovered:false,readyToMerge:false,readyToDeploy:false};
fs.writeFileSync(path.join(out,'acceptance.json'),JSON.stringify(receipt,null,2)+'\n');console.log(JSON.stringify(receipt));if(failure)process.exitCode=1;
