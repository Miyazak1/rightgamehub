// Full application logical restore and isolated HTTP checks. Source databases
// are fresh fixtures; restored targets/volumes and all evidence are retained.
import fs from 'node:fs';import path from 'node:path';import {spawnSync} from 'node:child_process';import {randomBytes,createHash} from 'node:crypto';
import {restoreOne} from './agent-public-logical-restore.mjs';
import {canonical,containerReceipt} from './agent-public-release-common.mjs';
const [image,legacyInput,outInput]=process.argv.slice(2),root=path.resolve(import.meta.dirname,'..'),legacy=path.resolve(legacyInput??'.'),out=path.resolve(outInput??'.');
if(process.argv.length!==5||!/^sha256:[a-f0-9]{64}$/.test(image??'')||!/^E:\\CodexData\\build\\Right\\/i.test(out)||fs.existsSync(out))throw Error('EXACT_PUBLIC_IMAGE_AND_FRESH_RESTORE_DIRECTORY_REQUIRED');
const hash=v=>createHash('sha256').update(v).digest('hex'),disk=fs.statfsSync(path.dirname(out));if(disk.bavail*disk.bsize<5*1024**3)throw Error('RESTORE_E_DISK_RESERVE_REQUIRED');
const bundle=JSON.parse(fs.readFileSync(path.join(root,'apps/api/common-schema/manifest.json'))),files=fs.readdirSync(legacy).filter(p=>/^\d{4}_.*\.sql$/.test(p)).sort();
if(files.length!==169||files.some((p,i)=>hash(fs.readFileSync(path.join(legacy,p),'utf8').replace(/\r\n?/g,'\n'))!==bundle.legacy169[i].checksum_sha256))throw Error('PINNED_HISTORICAL_FIXTURE_REQUIRED');
let operationSequence=0,lastOperation;
const run=(args,options={})=>{
 const operation={sequence:++operationSequence,kind:args[0],program:args[0]==='exec'?args.find(a=>['psql','pg_isready','redis-cli','pg_restore'].includes(a))??'exec':args[1]??null};lastOperation=operation;
 const r=spawnSync('docker',args,{encoding:'utf8',windowsHide:true,timeout:120000,maxBuffer:16*1024**2,...options});
 if(r.status!==0){if(fs.existsSync(out)){const bytes=r.stderr??'';fs.writeFileSync(path.join(out,'operation-'+operation.sequence+'-stderr.private.txt'),bytes,{flag:'wx',mode:0o600});}throw Error('PUBLIC_RESTORE_FIXTURE_DOCKER_FAILED');}return r.stdout?.trim()??'';
};
const inspect=id=>JSON.parse(run(['inspect',id]))[0],inventory=()=>{const ids=run(['ps','-aq','--no-trunc']).split(/\s+/).filter(Boolean);return ids.length?JSON.parse(run(['inspect',...ids])).map(c=>{const {health,...r}=containerReceipt(c);return r;}).sort((a,b)=>a.id.localeCompare(b.id)):[];};
const before=inventory(),pgs=['sha256:029660641a0cfc575b14f336ba448fb8a75fd595d42e1fa316b9fb4378742297','sha256:b8faeff7712663c2773a190181e1246e37e364b887611c04658c28b44e2408fe'],redis='sha256:858f009f9709ce576febc734aa78b8f6d624b82571f9ddb6bda4377c833b3499';
for(const id of [image,...pgs,redis])if(run(['image','inspect',id,'--format','{{.Id}}'])!==id)throw Error('PINNED_CACHED_IMAGES_REQUIRED');
fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,'inventory-before.json'),JSON.stringify(before,null,2)+'\n',{flag:'wx'});
const records=[],retainedTargets=[],sourceFiles=['scripts/verify-agent-public-qq-restore-local.mjs','tests/platform/agent-public-qq-restore-fixture.mjs','scripts/agent-public-logical-restore.mjs','scripts/agent-public-restore-io.mjs','scripts/agent-restore-check-normalization.mjs','tests/platform/agent-public-qq-import-audit.mjs'],sourceHashes=Object.fromEntries(sourceFiles.map(p=>[p,hash(fs.readFileSync(path.join(root,p)))]));let failure;
for(let index=0;index<2&&!failure;index++)for(const origin of ['qq']){
 if(failure)break;
 const owner='public-restore-'+randomBytes(7).toString('hex'),label='codex.public-qq-restore.acceptance',dir=path.join(out,'pg'+(index===0?'16':'17')+'-'+origin),database='qa_ledger_test_'+randomBytes(16).toString('hex'),created=[];fs.mkdirSync(dir);
 let target;
 const createRedis=(name,network)=>{run(['run','-d','--pull','never','--name',name,'--label',label+'='+owner,'--network','container:'+network,'--restart','no','--memory','64m','--tmpfs','/data:rw,size=8388608',redis,'redis-server','--bind','127.0.0.1','--save','','--appendonly','no']);created.push(name);};
 const wait=async(name,args,expected)=>{for(let i=0;i<80;i++){try{if(run(['exec',name,...args])===expected)return;}catch{}await new Promise(r=>setTimeout(r,250));}throw Error('FRESH_RESTORE_SERVICE_NOT_READY');};
 const executeFixture=(operation,network,envFile)=>{
  const args=['run','--rm','--pull','never','--name',owner+'-tests','--label',label+'='+owner,'--network','container:'+network,'--read-only','--user','0:0','--memory','768m','--tmpfs','/tmp:rw,size=67108864','--workdir','/app',
   '--mount','type=bind,source='+path.join(root,'tests/platform')+',target=/app/tests/platform,readonly','--mount','type=bind,source='+legacy+',target=/legacy-fixture,readonly','--mount','type=bind,source='+dir+',target=/result',
   '--env-file',envFile,'--entrypoint','node',image,'--import','./tests/platform/agent-public-workspace-bootstrap.mjs','--import','./tests/platform/agent-public-network-deny.mjs','--experimental-loader','./tests/platform/agent-public-qq-import-audit.mjs','tests/platform/agent-public-qq-restore-fixture.mjs'];
  const stdout=path.join(dir,operation+'.private.txt'),stderr=path.join(dir,operation+'-stderr.private.txt'),a=fs.openSync(stdout,'wx',0o600),b=fs.openSync(stderr,'wx',0o600);
  try{run(args,{encoding:null,stdio:['ignore',a,b],timeout:600000});}finally{fs.closeSync(a);fs.closeSync(b);}
  const lines=fs.readFileSync(stdout,'utf8').split('\n'),marker=operation==='seed'?'PUBLIC_QQ_RESTORE_SOURCE_SEEDED':'PUBLIC_QQ_RESTORED_DATABASE_ACCEPTED',line=lines.find(l=>l.startsWith('{"result":"'+marker+'"'));if(!line)throw Error('FULL_APPLICATION_RESTORE_RECEIPT_REQUIRED');
  const errors=fs.readFileSync(stderr,'utf8'),networkLine=errors.split('\n').find(l=>l.startsWith('{"service":"isolated-network"'));if(!networkLine||JSON.parse(networkLine).fetchAttempts!==0)throw Error('RESTORE_EXTERNAL_NETWORK_NOT_ALLOWED');
  const audit=errors.split('\n').filter(l=>l.startsWith('PUBLIC_IMPORT_AUDIT ')).map(l=>JSON.parse(l.slice('PUBLIC_IMPORT_AUDIT '.length)));if(!audit.length)throw Error('RESTORE_ACTUAL_IMPORT_AUDIT_REQUIRED');
  for(const entry of audit)if(!/^(apps\/(?:api|qq-channel)\/src|packages|shared)\//.test(entry.path)||entry.path.includes('..')||hash(fs.readFileSync(path.join(root,entry.path),'utf8').replace(/\r\n?/g,'\n'))!==entry.sha256)throw Error('RESTORE_PACKAGED_SOURCE_CHANGED');
  return {...JSON.parse(line),auditedImportEvents:audit.length};
 };
 try{
  run(['run','-d','--pull','never','--name',owner,'--label',label+'='+owner,'--network','none','--restart','no','--memory','768m','--tmpfs','/var/lib/postgresql/data:rw,size=536870912','-e','POSTGRES_USER=qa_ledger_test','-e','POSTGRES_DB='+database,'-e','POSTGRES_HOST_AUTH_METHOD=trust',pgs[index],'-c','shared_buffers=32MB','-c','max_wal_size=64MB','-c','min_wal_size=32MB']);created.push(owner);
  await wait(owner,['psql','-h','127.0.0.1','-U','qa_ledger_test','-d',database,'-At','-c','SELECT 1'],'1');createRedis(owner+'-redis',owner);await wait(owner+'-redis',['redis-cli','ping'],'PONG');
  const common='QA_LEDGER_TEST_ISOLATED=1\nQA_LEDGER_TEST_URL=postgresql://qa_ledger_test@127.0.0.1:5432/'+database+'\nCOMMON_LEGACY_FIXTURE_CATALOG=/legacy-fixture\nPUBLIC_RESTORE_ORIGIN='+origin+'\n';
  const seedEnv=path.join(dir,'seed.private.env');fs.writeFileSync(seedEnv,common+'PUBLIC_RESTORE_OPERATION=seed\n',{flag:'wx',mode:0o600});
  const seeded=executeFixture('seed',owner,seedEnv),plan=JSON.parse(fs.readFileSync(path.join(dir,'fixture.private.json'))),sourceState=containerReceipt(inspect(owner));
  if(plan.origin!==origin||!/^qa_restore_[a-f0-9]{12}$/.test(plan.user)||!/^mooyu_qq_local_restore_[a-f0-9]{16}$/.test(plan.database))throw Error('OWNED_RESTORE_SOURCE_REQUIRED');
  const restored=await restoreOne({source:{container:owner,user:plan.user,database:plan.database},directory:dir,label:'qq',targetBootstrapUser:'qa_restore_audit_admin',operationTimeoutMilliseconds:1800000,onTargetCreated:receipt=>{if(before.some(c=>c.id===receipt.id)||retainedTargets.some(t=>t.id===receipt.id))throw Error('FRESH_RESTORE_TARGET_RECEIPT_REQUIRED');retainedTargets.push({...receipt,logicalRestoreAccepted:false});}});target=inspect(restored.target);
  if(before.some(c=>c.id===target.Id)||target.State.Running||target.Config.Labels?.['codex.restore-drill']!==target.Name.slice(1).split('-').at(-1)||target.HostConfig.NetworkMode!=='none'||target.Mounts.length!==1||target.Mounts[0].Name!==restored.volume)throw Error('FRESH_STOPPED_RESTORE_TARGET_REQUIRED');
  const retained=retainedTargets.find(t=>t.id===target.Id);if(!retained||retained.name!==restored.target||retained.volume!==restored.volume)throw Error('RESTORE_TARGET_RECEIPT_MISMATCH');retained.logicalRestoreAccepted=true;run(['start',target.Id]);
  await wait(target.Id,['pg_isready','-h','127.0.0.1','-U','qa_restore_audit_admin','-d','postgres'],'127.0.0.1:5432 - accepting connections');
  createRedis(owner+'-target-redis',target.Id);await wait(owner+'-target-redis',['redis-cli','ping'],'PONG');
  const credentials=fs.readFileSync(path.join(dir,'qq-target.private.env'),'utf8'),password=credentials.split('\n').find(l=>l.startsWith('POSTGRES_PASSWORD='))?.slice('POSTGRES_PASSWORD='.length);
  if(!/^[a-f0-9]{64}$/.test(password??''))throw Error('OWNED_TARGET_AUTHENTICATION_REQUIRED');
  // Only the fresh target cluster is changed. Its original application role
  // remains ordinary; a new isolated credential goes through stdin, not argv.
  run(['exec','-i',target.Id,'psql','-X','-v','ON_ERROR_STOP=1','-U','qa_restore_audit_admin','-d','postgres','-f','-'],{input:'ALTER ROLE "'+plan.user+'" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD \''+password+"';\n"});
  if(restored.fullLogicalRestore!==true||restored.backup.sha256!==hash(fs.readFileSync(path.join(dir,'qq.dump')))||restored.backup.bytes!==fs.statSync(path.join(dir,'qq.dump')).size)throw Error('PINNED_COMPLETE_RESTORE_COMPARISON_REQUIRED');
  const validateEnv=path.join(dir,'validate.private.env');fs.writeFileSync(validateEnv,common+'PUBLIC_RESTORE_OPERATION=validate\nPUBLIC_RESTORE_TARGET_AUTH='+password+'\nPUBLIC_RESTORE_ARCHIVE_SHA256='+restored.backup.sha256+'\n',{flag:'wx',mode:0o600});
  const application=executeFixture('validate',target.Id,validateEnv);
  const expectedHashes={...plan.snapshot,...plan.snapshot.publicSchemaHistory};delete expectedHashes.publicSchemaHistory;
  if(Object.keys(expectedHashes).some(k=>!/^mooyu_qq\.[_a-z][_a-z0-9]*$/.test(k)))throw Error('OWNED_PUBLIC_TABLE_NAME_REQUIRED');
  const union=Object.keys(expectedHashes).map(t=>"SELECT '"+t+"' AS name,(SELECT md5(coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text)::text,'[]')) FROM \"mooyu_qq\".\""+t.slice('mooyu_qq.'.length)+'\" t) AS h').join(' UNION ALL ');
  const sourceHashesAfter=JSON.parse(run(['exec','-i','-e','PGOPTIONS=-c default_transaction_read_only=on -c statement_timeout=30000',owner,'psql','-X','-At','-v','ON_ERROR_STOP=1','-U',plan.user,'-d',plan.database,'-f','-'],{input:'SELECT json_object_agg(name,h) FROM ('+union+') hashes;\n'}));
  if(canonical(sourceHashesAfter)!==canonical(expectedHashes))throw Error('FULL_RESTORE_SOURCE_DATA_CHANGED');
  if(canonical(containerReceipt(inspect(owner)))!==canonical(sourceState))throw Error('RESTORE_SOURCE_CONTAINER_CHANGED');
  records.push({postgres:index===0?'16':'17',origin,seeded,restored,application,applicationImage:image,sourceRoleOrdinary:true,restoredApplicationRoleOrdinary:true,sourceContainerUnchanged:true,sourceDataUnchanged:true,sourceDatabaseCredentialsCopied:false});
 }catch(error){failure={code:/^[A-Z0-9_]+$/.test(error.message)?error.message:'PUBLIC_FULL_RESTORE_FAILED',postgres:index===0?'16':'17',origin,operation:lastOperation,restorePhase:error.restorePhase??null,operationFailure:error.operationFailure??null};}
 finally{
  if(target){const c=inspect(target.Id);if(c.Id!==target.Id||!retainedTargets.some(t=>t.id===c.Id))throw Error('OWNED_RESTORE_TARGET_REQUIRED');if(c.State.Running)run(['stop','--time','20',c.Id]);}
  for(const id of run(['ps','-aq','--no-trunc','--filter','label='+label+'='+owner]).split(/\s+/).filter(Boolean)){const c=inspect(id);if(c.Config.Labels?.[label]!==owner||![owner,owner+'-redis',owner+'-target-redis',owner+'-tests'].includes(c.Name.slice(1)))throw Error('OWNED_RESTORE_SOURCE_FIXTURE_REQUIRED');run(['rm','-f',c.Id]);}
 }
}
const after=inventory(),existingAfter=after.filter(c=>before.some(b=>b.id===c.id)),existingServicesChanged=canonical(before)!==canonical(existingAfter),unexpectedNewContainers=after.filter(c=>!before.some(b=>b.id===c.id)&&!retainedTargets.some(t=>t.id===c.id)).map(c=>({id:c.id,name:c.name}));fs.writeFileSync(path.join(out,'inventory-after.json'),JSON.stringify(after,null,2)+'\n',{flag:'wx'});
if(sourceFiles.some(p=>hash(fs.readFileSync(path.join(root,p)))!==sourceHashes[p]))failure={code:'FULL_RESTORE_VERIFIER_SOURCE_CHANGED'};
const passed=!failure&&!existingServicesChanged&&!unexpectedNewContainers.length&&records.length===2,receipt={result:passed?'PUBLIC_QQ_LOGICAL_RESTORE_LOCAL_ACCEPTED':'PUBLIC_QQ_LOGICAL_RESTORE_REVIEW_REQUIRED',failure,records,retainedTargets,existingServicesChanged,unexpectedNewContainers,sourceHashes,
 network:'none',publishedPorts:0,clusterRoleCredentialsRestored:false,externalVolumesCovered:false,crossDatabaseAtomic:false,sourceDatabasesFreshFixtures:true,applicationSourcesOverlaid:false,modelsInvoked:false,realQQUsed:false,oldTasksRetried:false,onlineTouched:false,readyToMerge:false,readyToDeploy:false};
fs.writeFileSync(path.join(out,'acceptance.json'),JSON.stringify(receipt,null,2)+'\n');console.log(JSON.stringify({result:receipt.result,failure,completedRestores:records.length}));if(!passed)process.exitCode=1;
