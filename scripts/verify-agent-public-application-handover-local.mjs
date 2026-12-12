// Controlled handover with real Compose, PG16/17 fences and new backups.
// Actual default API and interaction consumer; QQ and Web remain explicit
// transport/profile fixtures. No real model, QQ account or external service.
import {createRequire} from 'node:module';import http from 'node:http';
import {inspectCommonEvolution,loadCommonEvolution,commonEvolutionCatalogAt,captureCommonRestoreSource} from '../apps/api/src/agent-common-schema-evolution.mjs';
import {loadCommonCatalogContract,inspectVerifiedCommonSchema} from '../apps/api/src/agent-common-schema-contract.mjs';
import {catalogSha} from '../apps/api/src/agent-common-schema-catalog.mjs';
import {acquireHostReleaseLease,createHostWriterBarrier,verifyHostJournal} from './agent-public-host-barrier.mjs';
import {createPublicControlledHandover} from './agent-public-controlled-handover.mjs';
import {acquirePublicReleaseFence} from '../shared/publication-fence.mjs';
import {inspectPublicationDatabaseWindow} from './agent-public-database-window.mjs';
import {createVersionedPublicBackup,verifyVersionedPublicBackup} from './agent-public-versioned-backup.mjs';
import fs from 'node:fs';import path from 'node:path';import {spawnSync} from 'node:child_process';import {randomBytes,createHash} from 'node:crypto';
import {proveAuthActivity} from '../tests/platform/agent-public-auth-activity-proof.mjs';
import {parseHandoverFixtureFlags} from '../tests/platform/agent-public-handover-fixture-flags.mjs';
import {canonical,containerReceipt,digest,fileReceipt,decodeComposeConfig} from './agent-public-release-common.mjs';
import {createPublicReplacementProfile,assertPublicReplacementProfile,materializeReplacementCompose} from './agent-public-replacement-profile.mjs';
if(process.argv.length<6)throw Error('FRESH_REPLACEMENT_PROFILE_FIXTURE_REQUIRED');
const [sourceDirectory,targetDirectory,out,pgDirectory]=process.argv.slice(2,6).map(p=>path.resolve(p));
const {lostRelease,lostSchema,legacyFixture:legacyInput,unadoptedLegacy}=parseHandoverFixtureFlags(process.argv.slice(6)),legacyFixture=legacyInput===null?null:path.resolve(legacyInput),sourceOrigin=legacyFixture?'legacy169':'stream90';
if(!/^E:\\CodexData\\build\\Right\\/.test(out)||fs.existsSync(out))throw Error('FRESH_REPLACEMENT_PROFILE_FIXTURE_REQUIRED');
if(legacyFixture){
 const bundle=JSON.parse(fs.readFileSync(new URL('../apps/api/common-schema/manifest.json',import.meta.url))),files=fs.readdirSync(legacyFixture).filter(p=>/^\d{4}_.*\.sql$/.test(p)).sort();
 if(files.length!==169||files.some((p,i)=>createHash('sha256').update(fs.readFileSync(path.join(legacyFixture,p),'utf8').replace(/\r\n?/g,'\n')).digest('hex')!==bundle.legacy169[i].checksum_sha256))throw Error('PINNED_HISTORICAL_FIXTURE_REQUIRED');
}
const sourceBuild=JSON.parse(fs.readFileSync(path.join(sourceDirectory,'images.json'))),targetBuild=JSON.parse(fs.readFileSync(path.join(targetDirectory,'images.json')));
const sourceConcurrent=!unadoptedLegacy&&sourceBuild.images.api.id===targetBuild.images.api.id;
if([sourceBuild,targetBuild].some(b=>b.result!=='DEFAULT_PUBLIC_DOCKER_IMAGES_BUILT_PENDING_ACCEPTANCE'))throw Error('PINNED_ORDINARY_IMAGES_REQUIRED');
const pgPackage=JSON.parse(fs.readFileSync(path.join(pgDirectory,'package.json')));if(pgPackage.name!=='pg'||pgPackage.version!=='8.23.0')throw Error('PINNED_EXISTING_PG_REQUIRED');
const {Pool}=createRequire(path.join(pgDirectory,'package.json'))(pgDirectory),pools=[],sources={},scopes={},handoverReceipts=[];let lease,fence,controller,preservationCheck,releaseFaultIssued=false,schemaFaultIssued=false,schemaExecuteCalls=0,faultState,realDatabaseFenceAndVersionedBackup=false,businessDiagnostic;
const owner='public-application-handover-'+randomBytes(7).toString('hex'),label='codex.public-application-handover.acceptance',createdVolumes=[],records=[];
let lastOperation,operationSequence=0,sourceProcessFixture=null;
const run=(args,input)=>{lastOperation={sequence:++operationSequence,kind:args[0],subcommand:args[1]??null};const r=spawnSync('docker',args,{input,encoding:'utf8',windowsHide:true,timeout:60000,maxBuffer:8*1024**2});if(r.status!==0){if(fs.existsSync(out))fs.writeFileSync(path.join(out,'operation-'+operationSequence+'-stderr.private.txt'),r.stderr??'',{flag:'wx',mode:0o600});throw Object.assign(Error('PUBLIC_PROFILE_FIXTURE_CONTROL_FAILED'),{code:'PUBLIC_PROFILE_FIXTURE_CONTROL_FAILED'});}return r.stdout.trim();};
const inventory=()=>{const ids=run(['ps','-aq']).split(/\s+/).filter(Boolean);return ids.length?JSON.parse(run(['inspect',...ids])).map(c=>({id:c.Id,running:c.State.Running,paused:c.State.Paused,startedAt:c.State.StartedAt,restarts:c.RestartCount})).sort((a,b)=>a.id.localeCompare(b.id)):[];};
const verificationFiles=['scripts/verify-agent-public-application-handover-local.mjs','tests/platform/agent-public-handover-source-fixture.mjs','tests/platform/agent-public-auth-activity-proof.mjs','tests/platform/agent-public-handover-fixture-flags.mjs','tests/platform/agent-public-unadopted-legacy-fixture.mjs','scripts/agent-public-controlled-handover.mjs','scripts/agent-public-host-barrier.mjs','scripts/agent-public-replacement-profile.mjs','scripts/agent-public-versioned-backup.mjs','scripts/agent-public-database-window.mjs','shared/publication-fence.mjs'],verificationHashes=Object.fromEntries(verificationFiles.map(p=>[p,createHash('sha256').update(fs.readFileSync(path.resolve(import.meta.dirname,'..',p))).digest('hex')]));
const before=inventory(),inspect=name=>JSON.parse(run(['inspect',name]))[0];fs.mkdirSync(out,{recursive:true});let failure,networkCreated=false;
fs.writeFileSync(path.join(out,'inventory-before.json'),JSON.stringify(before,null,2)+'\n',{mode:0o600,flag:'wx'});
const root=path.resolve(import.meta.dirname,'..');
if(fs.statfsSync('E:/').bavail*fs.statfsSync('E:/').bsize<5*1024**3)throw Error('APPLICATION_HANDOVER_E_SPACE_REQUIRED');
const roles=['api','executor','qq','web'],names=Object.fromEntries([...roles,'peer','retained','api-database','qq-database','redis'].map(role=>[role,owner+'-'+role])),originalFile=path.join(out,'original.private.json');
const caddyFile=path.join(out,'fixture.Caddyfile'),secretFile=path.join(out,'fixture.reference'),secret=randomBytes(24).toString('hex');
// Public fixture configuration contains no secret and must be readable by the
// cap-drop-all Caddy process across the Windows bind mount's mapped owner.
fs.writeFileSync(caddyFile,'{\n admin off\n auto_https off\n}\n:8080 {\n respond "retained profile fixture"\n}\n',{mode:0o644});fs.writeFileSync(secretFile,secret,{mode:0o600});
const encoded=value=>typeof value==='string'?value.replaceAll('$',()=> '$$'):Array.isArray(value)?value.map(encoded):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([k,v])=>[k,encoded(v)])):value;
const command=['node','-e',"process.on('SIGTERM',()=>process.exit(0));/* literal $EXISTING_LITERAL */setInterval(()=>{},1000)"];
const daemonBindings=new Map(),bind=(source,target)=>({type:'bind',source:daemonBindings.get(source)??source,target,read_only:true}),base=role=>({image:sourceBuild.images[role==='executor'?'api':role].id,container_name:names[role],command,environment:{NODE_ENV:'test',EXISTING_LITERAL:'fixture$VALUE${NOT_AN_INPUT}',EXISTING_BUDGET:'7',EXISTING_REFERENCE:secret},
 labels:{[label]:owner,'retained.user-label':'literal$VALUE'},depends_on:{peer:{condition:'service_started'}},networks:{fixture:{aliases:['retained-'+role]}},restart:'no',read_only:true,mem_limit:['api','executor'].includes(role)?'768m':role==='web'?'128m':'96m',cpus:0.5,pids_limit:64,security_opt:['no-new-privileges:true'],cap_drop:['ALL'],
 logging:{driver:'json-file',options:{'max-size':'1m','max-file':'2'}},ulimits:{nofile:{soft:2048,hard:2048}},volumes:[{type:'volume',source:'data_'+role,target:'/data'},bind(secretFile,'/run/fixture-reference')],tmpfs:['/tmp:rw,size=16m']});
const composeBase=['compose','--project-directory',out,'-p',owner],identityCache=new Map();
const identity=(image,user,groupAdd=[])=>{const key=image+'\0'+user+'\0'+JSON.stringify(groupAdd);if(!identityCache.has(key)){const lines=run(['run','--rm','--pull','never','--label',label+'='+owner,'--network','none','--read-only','--user='+String(user||'0'),...groupAdd.map(value=>'--group-add='+String(value)),'--entrypoint','/bin/sh',image,'-c','id -u; id -g; id -G']).split(/\r?\n/),values=lines.slice(0,2).map(Number),groups=[...new Set((lines[2]??'').trim().split(/\s+/).map(Number))].sort((a,b)=>a-b);if(lines.length!==3||values.length!==2||[...values,...groups].some(n=>!Number.isSafeInteger(n)||n<0))throw Error('ACTUAL_UID_GID_REQUIRED');identityCache.set(key,{uid:values[0],gid:values[1],groups});}return identityCache.get(key);};
try{
 if(unadoptedLegacy){
  // A bounded source-only process fixture holds the old command paths open.
  // Its database is genuinely unadopted 169 SQL; the target is the unchanged
  // ordinary API image. This does not claim to run the historical online API.
  const dir=path.join(out,'source-process-fixture');fs.mkdirSync(dir);
  const sourceBase=sourceBuild.images.api.id,baseTag='codex-public-legacy-source-base:'+owner,tag='codex-public-legacy-source-fixture:'+owner;
  run(['tag',sourceBase,baseTag]);if(JSON.parse(run(['image','inspect',baseTag]))[0].Id!==sourceBase)throw Error('EXACT_LEGACY_SOURCE_FIXTURE_BASE_REQUIRED');
  fs.writeFileSync(path.join(dir,'server.mjs'),"import http from 'node:http';const server=http.createServer((q,r)=>{r.writeHead(q.url==='/ready'?200:404,{'content-type':'application/json'});r.end(JSON.stringify({fixture:true}));});server.listen(3090,'0.0.0.0');process.once('SIGTERM',()=>server.close());\n");
  fs.writeFileSync(path.join(dir,'consumer.mjs'),"console.log(JSON.stringify({event:'consumer-started',pid:process.pid,at:new Date().toISOString(),fixture:true}));process.once('SIGTERM',()=>process.exit(0));setInterval(()=>{},1000);\n");
  fs.writeFileSync(path.join(dir,'Dockerfile'),'FROM '+baseTag+'\nCOPY --chown=node:node --chmod=0444 server.mjs /app/apps/api/src/server.mjs\nCOPY --chown=node:node --chmod=0444 consumer.mjs /app/apps/api/src/agent-interaction-worker-cli.mjs\n');
  run(['build','--network','none','--pull=false','-t',tag,dir]);const id=JSON.parse(run(['image','inspect',tag]))[0].Id;
  sourceBuild.images.api={tag,id};sourceProcessFixture={baseImage:sourceBase,image:id,sourceApiAndConsumerSimulated:true,targetApplicationUnmodified:true,dependencyInstall:false};
 }
 // Exercise Linux daemon-side bind identity, as used by the deployment host.
 // Desktop drive aliases are intentionally outside this proof: no inferred
 // Windows/Linux equivalence is accepted by the production validator.
 const bindingVolume=owner+'-binding-files';run(['volume','create','--label',label+'='+owner,bindingVolume]);createdVolumes.push(bindingVolume);
 const bindingMount=JSON.parse(run(['volume','inspect',bindingVolume]))[0].Mountpoint;
 if(!path.posix.isAbsolute(bindingMount))throw Error('DAEMON_FIXTURE_BIND_IDENTITY_REQUIRED');
 run(['run','--rm','-i','--pull','never','--label',label+'='+owner,'--network','none','--read-only','--memory','64m','--user','0',
  '--mount','type=volume,source='+bindingVolume+',target=/fixtures','--entrypoint','node',sourceBuild.nodeBase,'-e',
  "const fs=require('fs'),v=JSON.parse(fs.readFileSync(0,'utf8'));fs.writeFileSync('/fixtures/reference',v.reference,{mode:0o600});fs.writeFileSync('/fixtures/Caddyfile',v.config,{mode:0o644});"],
  JSON.stringify({reference:secret,config:fs.readFileSync(caddyFile,'utf8')}));
 daemonBindings.set(secretFile,path.posix.join(bindingMount,'reference'));daemonBindings.set(caddyFile,path.posix.join(bindingMount,'Caddyfile'));
 const ids=run(['network','ls','-q']).split(/\s+/).filter(Boolean),used=JSON.parse(run(['network','inspect',...ids])).flatMap(n=>n.IPAM?.Config??[]).map(c=>c.Subnet),subnet=Array.from({length:10},(_,i)=>'10.253.'+(243+i)+'.0/28').find(x=>!used.includes(x));if(!subnet)throw Error('NEW_PROFILE_NETWORK_REQUIRED');
 run(['network','create','--subnet',subnet,'--opt','com.docker.network.bridge.enable_ip_masquerade=false','--label',label+'='+owner,owner+'-network']);networkCreated=true;
 const volumes={};
 for(const role of roles){const name=owner+'-data-'+role;run(['volume','create','--label',label+'='+owner,name]);createdVolumes.push(name);volumes['data_'+role]={name,external:true};
  const uid=role==='web'?0:1000;run(['run','--rm','--pull','never','--label',label+'='+owner,'--network','none','--user','0','--mount','type=volume,source='+name+',target=/data','--entrypoint','node',sourceBuild.nodeBase,'-e',"const fs=require('fs');fs.writeFileSync('/data/retained-profile.txt','retained-local-fixture');fs.chownSync('/data',"+uid+','+uid+");fs.chownSync('/data/retained-profile.txt',"+uid+','+uid+");"]);
 }
 const services=Object.fromEntries(roles.map(role=>[role,base(role)]));services.api.ports=[{target:3090,published:'0',host_ip:'127.0.0.1',protocol:'tcp',name:'retained-api-port'}];
 // The pinned Caddy binary has this file capability; removing it from the
 // bounding set prevents exec even on port 8080. This is part of the fresh
 // source fixture and must remain exactly the same after replacement.
 services.web.cap_add=['NET_BIND_SERVICE'];
 services.web.command=['caddy','run','--config','/fixture/Caddyfile','--adapter','caddyfile'];services.web.volumes.push(bind(caddyFile,'/fixture/Caddyfile'));services.web.tmpfs.push('/config:rw,size=8m');services.web.ports=[{target:8080,published:'0',host_ip:'127.0.0.1',protocol:'tcp',name:'retained-http-port'}];
 services.retained={image:sourceBuild.nodeBase,container_name:names.retained,command,labels:{[label]:owner},network_mode:'none',read_only:true,restart:'no',mem_limit:'64m'};
 services.peer={image:sourceBuild.nodeBase,container_name:names.peer,command,labels:{[label]:owner},network_mode:'none',read_only:true,restart:'no',mem_limit:'64m'};
 const initial={name:owner,services,networks:{fixture:{external:true,name:owner+'-network'}},volumes};fs.writeFileSync(originalFile,JSON.stringify(encoded(initial),null,2)+'\n',{mode:0o600,flag:'wx'});
 // Initial application startup is deferred until its fresh databases are seeded.
 const user='qa_handover_owner';
 for(const [role,image]of [['api','sha256:029660641a0cfc575b14f336ba448fb8a75fd595d42e1fa316b9fb4378742297'],['qq','sha256:b8faeff7712663c2773a190181e1246e37e364b887611c04658c28b44e2408fe']]){
  const name=names[role+'-database'],database='qa_handover_'+role;
  run(['run','-d','--pull','never','--name',name,'--label',label+'='+owner,'--network',owner+'-network','-p','127.0.0.1::5432','--restart','no','--memory','384m','--tmpfs','/var/lib/postgresql/data:rw,size=268435456','-e','POSTGRES_USER=qa_handover_admin','-e','POSTGRES_HOST_AUTH_METHOD=trust',image]);
  let ready=false;for(let i=0;i<80;i++){try{if(run(['exec',name,'psql','-h','127.0.0.1','-U','qa_handover_admin','-d','postgres','-At','-c','SELECT 1'])==='1'){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,250));}if(!ready)throw Error('FRESH_HANDOVER_DATABASE_NOT_READY');
  run(['exec','-i',name,'psql','-X','-U','qa_handover_admin','-d','postgres','-v','ON_ERROR_STOP=1'], 'CREATE ROLE '+user+' LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;CREATE DATABASE '+database+' OWNER '+user+';');
  const c=inspect(name),pool=new Pool({connectionString:'postgresql://'+user+'@127.0.0.1:'+c.NetworkSettings.Ports['5432/tcp'][0].HostPort+'/'+database,max:4});pools.push(pool);
  if(role==='qq')await pool.query("CREATE TABLE retained_handover_fixture(id integer PRIMARY KEY,value text NOT NULL);INSERT INTO retained_handover_fixture VALUES(1,'retained-authority-budget-plan-history')");
  const address=(await pool.query('SELECT host(inet_client_addr()) address')).rows[0].address;
  sources[role]={container:containerReceipt(c),database,user,port:5432};scopes[role]={pool,database,user,allowedIdleAddresses:[address]};
 }
 const redisImage='sha256:858f009f9709ce576febc734aa78b8f6d624b82571f9ddb6bda4377c833b3499';
 run(['run','-d','--pull','never','--name',names.redis,'--label',label+'='+owner,'--network',owner+'-network','--restart','no','--memory','64m','--tmpfs','/data:rw,size=8388608',redisImage,'redis-server','--save','','--appendonly','no']);
 const sourceUrl='postgresql://'+user+'@'+names['api-database']+':5432/qa_handover_api',seedEnv=path.join(out,'seed.private.env');
 fs.writeFileSync(seedEnv,'QA_LEDGER_TEST_ISOLATED=1\nQA_LEDGER_TEST_URL=postgresql://qa_ledger_test@127.0.0.1/qa_ledger_test_'+randomBytes(16).toString('hex')+'\nCOMMON_LEGACY_FIXTURE_CATALOG=/legacy-fixture\nPUBLIC_HANDOVER_SOURCE_ORIGIN='+sourceOrigin+'\nPUBLIC_HANDOVER_SOURCE_UNADOPTED='+String(unadoptedLegacy)+'\nPUBLIC_HANDOVER_SOURCE_URL='+sourceUrl+'\n',{mode:0o600,flag:'wx'});
 const seeded=run(['run','--rm','--pull','never','--label',label+'='+owner,'--network',owner+'-network','--read-only','--memory','768m','--tmpfs','/tmp:rw,size=64m','--user','0:0','--workdir','/app','--env-file',seedEnv,'--mount','type=bind,source='+path.join(root,'tests/platform')+',target=/app/tests/platform,readonly','--mount','type=bind,source='+out+',target=/result',...(legacyFixture?['--mount','type=bind,source='+legacyFixture+',target=/legacy-fixture,readonly']:[]),'--entrypoint','node',sourceBuild.images.api.id,'--import','./tests/platform/agent-public-workspace-bootstrap.mjs','tests/platform/agent-public-handover-source-fixture.mjs']);
 if(!seeded.includes('PUBLIC_APPLICATION_HANDOVER_SOURCE_SEEDED'))throw Error('ACTUAL_SOURCE_SEED_REQUIRED');
 const sourcePlan=JSON.parse(fs.readFileSync(path.join(out,'source.private.json'))),applicationEnv={...sourcePlan.env,REDIS_URL:'redis://'+names.redis+':6379'};
 if(unadoptedLegacy){if(!Number.isSafeInteger(sourcePlan.sourceInitialization?.guessBaikePuzzles)||sourcePlan.sourceInitialization.guessBaikePuzzles<1||sourcePlan.sourceInitialization.customizedPuzzleRetained!==true||sourcePlan.sourceInitialization.performedBeforePreservationBaseline!==true)throw Error('INITIALIZED_LEGACY_SOURCE_FIXTURE_REQUIRED');sourceProcessFixture.sourceInitialization=sourcePlan.sourceInitialization;}
 for(const role of ['api','executor']){initial.services[role].environment={...initial.services[role].environment,...applicationEnv};initial.services[role].command=['node',role==='api'?'apps/api/src/server.mjs':'apps/api/src/agent-interaction-worker-cli.mjs'];}
 fs.writeFileSync(originalFile,JSON.stringify(encoded(initial),null,2)+'\n',{mode:0o600});run([...composeBase,'-f',originalFile,'up','-d','--no-build','--pull','never','peer','retained','qq','web','executor',...(sourceConcurrent?['api']:[])]);
 const get=(port,url,token)=>new Promise((resolve,reject)=>{const q=http.get({host:'127.0.0.1',port,path:url,headers:token?{authorization:'Bearer '+token}:{},timeout:3000},r=>{let body='';r.on('data',b=>body+=b);r.on('end',()=>resolve({status:r.statusCode,body}));});q.on('error',reject);q.on('timeout',()=>q.destroy(Error('APPLICATION_READ_TIMEOUT')));});
 const ready=async role=>{for(let i=0;i<100;i++){const c=inspect(names[role]);if(!c.State.Running)throw Error('ACTUAL_APPLICATION_PROCESS_EXITED');try{if(role==='executor'){const logs=run(['logs',c.Id]);if(logs.split('\n').some(l=>{try{const r=JSON.parse(l);return r.event==='consumer-started'&&r.pid===1&&Date.parse(r.at)>=Date.parse(c.State.StartedAt);}catch{return false;}}))return true;}else if((await get(c.NetworkSettings.Ports['3090/tcp'][0].HostPort,'/ready')).status===200)return true;}catch{}await new Promise(r=>setTimeout(r,300));}throw Error('ACTUAL_APPLICATION_READINESS_REQUIRED');};
 // The immutable old image has the known exclusive-reader startup race.
 // Start its consumer first; new shared-reader concurrency is tested separately.
 await ready('executor');if(!sourceConcurrent)run([...composeBase,'-f',originalFile,'up','-d','--no-build','--pull','never','--no-deps','api']);await ready('api');
 const rowsHash=async()=>{const tables=(await scopes.api.pool.query("SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename !~ '^schema_stream_' ORDER BY tablename")).rows,result={};for(const {tablename:t}of tables){if(!/^[a-z_][a-z0-9_]*$/.test(t))throw Error('PUBLIC_TABLE_IDENTIFIER_REQUIRED');result[t]=(await scopes.api.pool.query('SELECT md5(coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text)::text,\'[]\')) h FROM public."'+t+'" t')).rows[0].h;}return digest(result);};
 const readBusinessState=async()=>{const c=await scopes.api.pool.connect();try{await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');await c.query("SET LOCAL statement_timeout='30s'");const tables=(await c.query("SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename !~ '^schema_stream_' ORDER BY tablename")).rows,result={};for(const {tablename:t}of tables){if(!/^[a-z_][a-z0-9_]*$/.test(t))throw Error('PUBLIC_TABLE_IDENTIFIER_REQUIRED');result[t]=(await c.query('SELECT md5(coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text)::text,\'[]\')) h,coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),\'[]\'::jsonb) rows FROM public."'+t+'" t')).rows[0];if(result[t].rows.length>5000)throw Error('BUSINESS_DIAGNOSTIC_ROW_LIMIT');}await c.query('ROLLBACK');return result;}catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}};
 const hashes=state=>Object.fromEntries(Object.entries(state).map(([table,v])=>[table,v.h]));
 let expectedBusinessState=await readBusinessState(),originalBusinessSha=digest(hashes(expectedBusinessState));const authenticationActivity=[];
 fs.writeFileSync(path.join(out,'business-before.private.json'),JSON.stringify(expectedBusinessState)+'\n',{flag:'wx',mode:0o600});
 businessDiagnostic=async()=>{const current=await readBusinessState();fs.writeFileSync(path.join(out,'business-failure.private.json'),JSON.stringify(current)+'\n',{flag:'wx',mode:0o600});return [...new Set([...Object.keys(expectedBusinessState),...Object.keys(current)])].filter(t=>expectedBusinessState[t]?.h!==current[t]?.h).map(table=>({table,beforeRows:expectedBusinessState[table]?.rows.length??null,afterRows:current[table]?.rows.length??null}));};
 const legacyHistory=async()=>catalogSha((await scopes.api.pool.query('SELECT version,checksum_sha256 FROM schema_migrations ORDER BY version')).rows),originalLegacyHistorySha=await legacyHistory();
 let sourceCapture=unadoptedLegacy?null:await captureCommonRestoreSource({pool:scopes.api.pool,root});
 const schemaEvidence=async()=>{let state;try{state=await inspectCommonEvolution({pool:scopes.api.pool,root});}catch(e){if(!unadoptedLegacy||e.code!=='COMMON_EVOLUTION_ADOPTION_REQUIRED')throw e;const observed=await inspectVerifiedCommonSchema({pool:scopes.api.pool,root});if(observed.profile!=='legacy169'||observed.legacyObserved)throw Error('GENUINE_UNADOPTED_LEGACY_SCHEMA_REQUIRED');state={...observed,origin:'legacy169',revision:0};}return {origin:state.origin,major:state.major,revision:state.revision,sourceSnapshotSha256:state.sourceSnapshotSha256,contractSha256:state.contractSha256,executionReceipts:state.executionReceipts,observations:state.observations,restoreBindings:state.restoreBindings?.count??0,businessSha256:await rowsHash()};};
 const oldLocks=Array.from({length:3},(_,i)=>{const file=path.join(out,'old-lock-'+i+'.json');fs.writeFileSync(file,JSON.stringify({executionLocked:true,fixture:i}),{flag:'wx'});return fileReceipt(file);});await new Promise(resolve=>setTimeout(resolve,500));const originalHash=fileReceipt(originalFile).sha256,protectedPeer=containerReceipt(inspect(names.peer));let currentFile=originalFile;
 for(const mode of ['unified','guarded-compat']){
  const sourceModel=JSON.parse(run([...composeBase,'-f',currentFile,'config','--format','json'])),effective=decodeComposeConfig(sourceModel),file=path.join(out,mode+'.private.json'),profiles={};
  for(const role of roles){const c=inspect(names[role]),sourceImage=JSON.parse(run(['image','inspect',c.Image]))[0],targetImage=JSON.parse(run(['image','inspect',targetBuild.images[role==='executor'?'api':role].id]))[0],user=c.Config.User??'';
   profiles[role]=createPublicReplacementProfile({role,mode,source:c,sourceImage,targetImage,serviceEnvironment:effective.services[role].environment??{},serviceLabels:effective.services[role].labels??{},replacementComposeFiles:[file],identity:{sourceImage:c.Image,targetImage:targetImage.Id,user,groupAdd:c.HostConfig.GroupAdd??[],source:identity(c.Image,user,c.HostConfig.GroupAdd??[]),target:identity(targetImage.Id,user,c.HostConfig.GroupAdd??[])}});
   fs.writeFileSync(path.join(out,mode+'-'+role+'-expected.private.json'),JSON.stringify(profiles[role],null,2)+'\n',{mode:0o600,flag:'wx'});
  }
  fs.writeFileSync(file,JSON.stringify(materializeReplacementCompose({model:sourceModel,profiles}),null,2)+'\n',{mode:0o600,flag:'wx'});
  const all=JSON.parse(run(['inspect',...run(['ps','-aq','--no-trunc']).split(/\s+/).filter(Boolean)])),roleReceipts=[],retainedWriters=[],protectedContainers=[];
  for(const c of all){const role=roles.find(r=>names[r]==c.Name.replace(/^\//,'')),receipt=containerReceipt(c);if(role)roleReceipts.push({role,original:receipt});else if(c.Name==='/'+names.retained)retainedWriters.push(receipt);else protectedContainers.push(receipt);}
  lease=acquireHostReleaseLease({lockDirectory:path.join(out,'host-lease-'+mode),recordDirectory:path.join(out,'journal-'+mode),bindingSha256:digest({profiles,roleReceipts})});
  fence=await acquirePublicReleaseFence({apiPool:scopes.api.pool,qqPool:scopes.qq.pool});
  const barrier=createHostWriterBarrier({roles:roleReceipts,retainedWriters,protectedContainers,inputFiles:[fileReceipt(originalFile),...oldLocks],lease,fence});await barrier.establish();
  const quiet=()=>inspectPublicationDatabaseWindow({...scopes,fence});if(!(await quiet()).clear)throw Error('FRESH_HANDOVER_DATABASE_WINDOW_REQUIRED');
  const backup=await createVersionedPublicBackup({sources,directory:path.join(out,'backup-'+mode),fence,barrier,assertQuiet:quiet,lease,maxBytes:32*1024**2});
  if(!verifyVersionedPublicBackup(backup).fresh)throw Error('FRESH_HANDOVER_BACKUP_REQUIRED');
  realDatabaseFenceAndVersionedBackup=true;
  const verifyPreserved=async()=>{
   verifyVersionedPublicBackup(backup);
   if(oldLocks.some(r=>fileReceipt(r.path).sha256!==r.sha256)||fileReceipt(originalFile).sha256!==originalHash)throw Error('ORIGINAL_INPUT_CHANGED');
   if(await rowsHash()!==originalBusinessSha)throw Error('ACTUAL_APPLICATION_BUSINESS_ROWS_CHANGED');
   if(await legacyHistory()!==originalLegacyHistorySha)throw Error('RETAINED_LEGACY_HISTORY_CHANGED');
   if(sourceCapture){
    const retained=await captureCommonRestoreSource({pool:scopes.api.pool,root});
    const rawFrame={executions:(await scopes.api.pool.query('SELECT * FROM schema_stream_executions ORDER BY ordinal')).rows,observations:(await scopes.api.pool.query('SELECT * FROM schema_stream_observations ORDER BY checked_at,id')).rows,transitions:(await scopes.api.pool.query('SELECT * FROM schema_stream_transitions ORDER BY revision')).rows,bindings:retained.revision>=3?(await scopes.api.pool.query('SELECT * FROM schema_stream_restore_bindings ORDER BY binding_ordinal')).rows:[]};
    const {commonLineagePrefixSha}=await import('../apps/api/src/agent-common-restore-identity.mjs');if(commonLineagePrefixSha(rawFrame,sourceCapture.lineagePrefix)!==sourceCapture.lineageSha256)throw Error('RETAINED_SCHEMA_LINEAGE_CHANGED');
   }else await schemaEvidence();
   for(const role of ['qq']){const rows=(await scopes[role].pool.query('SELECT id,value FROM retained_handover_fixture ORDER BY id')).rows;if(JSON.stringify(rows)!==JSON.stringify([{id:1,value:'retained-authority-budget-plan-history'}]))throw Error('RETAINED_DATABASE_FIXTURE_CHANGED');}
   if(canonical(containerReceipt(inspect(names.peer)))!==canonical(protectedPeer))throw Error('PROTECTED_PEER_CHANGED');return {preserved:true,syntheticDataOnly:true,oldLockFixturesUnchanged:true};
  };
  preservationCheck=verifyPreserved;
  const protocolFence=lostRelease?{assertHeld:()=>fence.assertHeld(),release:async()=>{await fence.release();releaseFaultIssued=true;throw Object.assign(Error('PUBLIC_HANDOVER_TEST_RELEASE_REPLY_LOST'),{code:'PUBLIC_HANDOVER_TEST_RELEASE_REPLY_LOST'});}}:fence;
  const beforeSchema=await schemaEvidence(),evolution=await loadCommonEvolution(root),baseCatalog=await loadCommonCatalogContract(root),targetCatalog=commonEvolutionCatalogAt(baseCatalog,evolution,3),expectedSchema={...beforeSchema,revision:3,executionReceipts:(beforeSchema.origin==='legacy169'?0:90)+evolution.releases.slice(0,3).reduce((n,r)=>n+r.units.length,0),observations:beforeSchema.origin==='legacy169'?Math.max(1,beforeSchema.observations):0,contractSha256:catalogSha({profile:beforeSchema.origin,scope:targetCatalog.commonScope,records:targetCatalog.variants['pg'+beforeSchema.major][beforeSchema.origin].records,major:beforeSchema.major})};
  fs.writeFileSync(path.join(out,mode+'-schema-before.json'),JSON.stringify(beforeSchema,null,2)+'\n',{flag:'wx',mode:0o600});
  const schemaPlan={schemaVersion:'agent-public-schema-handover-v1',applicationImage:targetBuild.images.api.id,archiveSha256:fileReceipt(backup.receiptFile).sha256,sourceProofSha256:digest(beforeSchema),targetProofSha256:digest(expectedSchema),unitIds:evolution.releases.slice(beforeSchema.revision,3).flatMap(r=>r.units.map(u=>u.unitId))};
  controller=await createPublicControlledHandover({barrier,lease,fence:protocolFence,profiles,schemaPlan,composeFiles:Object.fromEntries(roles.map(r=>[r,fileReceipt(file)]))});
  for(const role of ['executor','api','web','qq'])await controller.recreate(role);
  const maintenanceEnv=path.join(out,mode+'-maintenance.private.env');fs.writeFileSync(maintenanceEnv,Object.entries({...applicationEnv,...profiles.api.environment}).map(([k,v])=>k+'='+v).join('\n')+'\n',{mode:0o600,flag:'wx'});
  const schemaReceipt=await controller.prepareSchema({verifyBefore:schemaEvidence,execute:async()=>{verifyVersionedPublicBackup(backup);await fence.assertHeld();schemaExecuteCalls++;const result=JSON.parse(run(['run','--rm','--pull','never','--label',label+'='+owner,'--network',owner+'-network','--read-only','--memory','768m','--tmpfs','/tmp:rw,size=64m','--env-file',maintenanceEnv,'--entrypoint','node',targetBuild.images.api.id,'apps/api/src/migrate-cli.mjs']));if(lostSchema){schemaFaultIssued=true;throw Object.assign(Error('PUBLIC_HANDOVER_TEST_SCHEMA_REPLY_LOST'),{code:'PUBLIC_HANDOVER_TEST_SCHEMA_REPLY_LOST'});}return result;},verifyAfter:schemaEvidence});
  if(schemaReceipt.schemaVerified!==true)throw Error('REAL_SCHEMA_HANDOVER_REQUIRED');
  const afterSchema=await schemaEvidence();fs.writeFileSync(path.join(out,mode+'-schema-after.json'),JSON.stringify(afterSchema,null,2)+'\n',{flag:'wx',mode:0o600});
  if(unadoptedLegacy&&sourceCapture===null)sourceCapture=await captureCommonRestoreSource({pool:scopes.api.pool,root});
  const start=async role=>controller.start({role,verifyReady:async({container})=>{
   if(run(['exec',container.Id,'/bin/cat','/data/retained-profile.txt'])!=='retained-local-fixture')throw Error('PERSISTENT_DATA_CHANGED');
   if(['api','executor'].includes(role))await ready(role);
   return {ready:true,targetId:container.Id,actualDefaultApplication:['api','executor'].includes(role),transportProfileFixture:['qq','web'].includes(role)};
  }});
  records.push(await start('executor'));await controller.openAdmission({verifyPreserved});
  for(const role of ['api','web','qq'])records.push(await start(role));
  await controller.resumeRetained({verifyPreserved});
  const completion=await controller.finish({verifyFinal:async()=>{await verifyPreserved();const c=inspect(names.api),port=c.NetworkSettings.Ports['3090/tcp'][0].HostPort,beforeAuth=await readBusinessState();if(digest(hashes(beforeAuth))!==originalBusinessSha)throw Error('ACTUAL_APPLICATION_BUSINESS_ROWS_CHANGED');
   const tokens=[sourcePlan.tokens[sourcePlan.owner],sourcePlan.tokens[sourcePlan.other]],tokenHashes=tokens.map(t=>createHash('sha256').update(t).digest()),lookups=(await scopes.api.pool.query('SELECT grant_id,token_hash FROM access_tokens WHERE token_hash=ANY($1::bytea[])',[tokenHashes])).rows;
   if(lookups.length!==2||new Set(lookups.map(r=>r.grant_id)).size!==2||lookups.some(r=>!tokenHashes.some(h=>h.equals(r.token_hash))))throw Error('ACTUAL_PROBE_GRANTS_REQUIRED');
   const startedAt=Date.now(),a=await get(port,'/v1/me/agent/memory/workspace?scope=operator',tokens[0]);if(a.status!==200)throw Error('POST_HANDOVER_AUTHENTICATED_MEMORY_REQUIRED');const denied=await get(port,'/v1/admin/agents/'+sourcePlan.agent+'/runtime-runs',tokens[1]);if(![403,404].includes(denied.status))throw Error('POST_HANDOVER_OWNER_ISOLATION_REQUIRED');const completedAt=Date.now(),afterAuth=await readBusinessState();
   if(Object.keys(beforeAuth).join(',')!==Object.keys(afterAuth).join(',')||Object.keys(beforeAuth).some(t=>t!=='device_grants'&&beforeAuth[t].h!==afterAuth[t].h))throw Error('AUTH_PROBE_CHANGED_OTHER_BUSINESS_DATA');
   const activity=proveAuthActivity({before:beforeAuth.device_grants.rows,after:afterAuth.device_grants.rows,grantIds:lookups.map(r=>r.grant_id),startedAt,completedAt});authenticationActivity.push({mode,...activity});
   fs.writeFileSync(path.join(out,mode+'-auth-activity.private.json'),JSON.stringify({startedAt,completedAt,grantIds:lookups.map(r=>r.grant_id),activity,beforeGrants:beforeAuth.device_grants,afterGrants:afterAuth.device_grants})+'\n',{flag:'wx',mode:0o600});
   expectedBusinessState=afterAuth;originalBusinessSha=digest(hashes(afterAuth));await verifyPreserved();return {accepted:true,actualApiAndConsumer:true,authenticatedMemoryRead:true,ownerIsolation:true,authenticationActivity:activity,qqAndWebTransportFixtures:true};}});
  handoverReceipts.push({mode,completion,backup,schemaReceipt,realPostgresFence:true,ordinaryDatabaseRoles:true,actualApiAndConsumer:true,schemaState:{before:beforeSchema,after:afterSchema},authenticationActivity:authenticationActivity.filter(x=>x.mode===mode)});lease=null;fence=null;
  if(canonical(containerReceipt(inspect(names.peer)))!==canonical(protectedPeer)||fileReceipt(originalFile).sha256!==originalHash)throw Error('PROTECTED_PEER_OR_ORIGINAL_COMPOSE_CHANGED');currentFile=file;
 }
}catch(error){
 failure={code:/^[A-Z0-9_]+$/.test(error.code??error.message??'')?error.code??error.message:'PUBLIC_PROFILE_FIXTURE_FAILED',changedCategories:error.changedCategories??null,lastOperation};
 if(businessDiagnostic)try{failure.businessChanges=await businessDiagnostic();}catch{failure.businessDiagnosticUnavailable=true;}
 try{lease?.review(failure.code);}catch{}
 if(lostRelease&&releaseFaultIssued&&failure.code==='PUBLIC_HANDOVER_TEST_RELEASE_REPLY_LOST'){
  const journal=fs.readFileSync(lease.events,'utf8'),beforeRefusal=fileReceipt(lease.events).sha256;
  let refused=false;try{await controller.assertHeld();}catch{refused=true;}
  const preservation=await preservationCheck();
  faultState={phase:controller.phase,producersStopped:['api','web','qq'].every(r=>!inspect(names[r]).State.Running),consumerRunning:inspect(names.executor).State.Running,
   retainedWriterPaused:inspect(names.retained).State.Paused,leaseRetained:fs.existsSync(lease.lock),journal:verifyHostJournal(lease.events),
   releaseIntentPresent:journal.includes('ADMISSION_RELEASE_INTENT'),releaseAcknowledgementAbsent:!journal.includes('ADMISSION_RELEASE_OBSERVED'),completionAbsent:!journal.includes('HANDOVER_COMPLETE'),
   subsequentOperationRefused:refused,journalFrozenAfterRefusal:beforeRefusal===fileReceipt(lease.events).sha256,originalFixtureStatePreserved:preservation.preserved};
 }
 if(lostSchema&&schemaFaultIssued&&failure.code==='PUBLIC_HANDOVER_TEST_SCHEMA_REPLY_LOST'){
  const journal=fs.readFileSync(lease.events,'utf8'),journalBefore=fileReceipt(lease.events).sha256;let refused=false;try{await controller.assertHeld();}catch{refused=true;}
  const preserved=await preservationCheck(),state=await inspectCommonEvolution({pool:scopes.api.pool,root});
  faultState={phase:controller.phase,allApplicationRolesStopped:roles.every(r=>!inspect(names[r]).State.Running),retainedWriterPaused:inspect(names.retained).State.Paused,leaseRetained:fs.existsSync(lease.lock),schemaIntentPresent:journal.includes('SCHEMA_APPLY_INTENT'),schemaAcknowledgementAbsent:!journal.includes('SCHEMA_APPLY_OBSERVED'),noConsumerStarted:!journal.includes('START_INTENT'),admissionNotReleased:!journal.includes('ADMISSION_RELEASE_INTENT'),completionAbsent:!journal.includes('HANDOVER_COMPLETE'),subsequentOperationRefused:refused,journalFrozenAfterRefusal:journalBefore===fileReceipt(lease.events).sha256,originalFixtureStatePreserved:preserved.preserved,schemaExecuteCalls,actualCommittedRevision:state.revision,actualSchemaVerified:state.commonContractVerified};
 }
 for(const [role,name]of Object.entries(names))try{const c=inspect(name);if(c.Config.Labels?.[label]===owner){fs.writeFileSync(path.join(out,role+'-failure-state.private.json'),JSON.stringify(c,null,2)+'\n',{mode:0o600});const logs=spawnSync('docker',['logs',c.Id],{encoding:'utf8',windowsHide:true,timeout:10000,maxBuffer:262144});fs.writeFileSync(path.join(out,role+'-failure-log.private.txt'),(logs.stdout??'')+(logs.stderr??''),{mode:0o600});}}catch{}
}
finally{
 await fence?.release().catch(()=>{});for(const pool of pools)await pool.end();lease?.abandon();
 const ids=run(['ps','-aq','--filter','label='+label+'='+owner]).split(/\s+/).filter(Boolean);for(const id of ids){const c=inspect(id);if(c.Config.Labels?.[label]!==owner||!Object.values(names).includes(c.Name.replace(/^\//,'')))throw Error('OWNED_PROFILE_CONTAINER_REQUIRED');if(c.State.Paused)run(['unpause',c.Id]);run(['rm','-f',c.Id]);}
 for(const name of createdVolumes){const v=JSON.parse(run(['volume','inspect',name]))[0];if(v.Labels?.[label]!==owner)throw Error('OWNED_PROFILE_VOLUME_REQUIRED');run(['volume','rm',name]);}
 if(networkCreated){const n=JSON.parse(run(['network','inspect',owner+'-network']))[0];if(n.Labels?.[label]!==owner)throw Error('OWNED_PROFILE_NETWORK_REQUIRED');run(['network','rm',owner+'-network']);}
}
const after=inventory(),existingServicesChanged=JSON.stringify(before)!==JSON.stringify(after);
fs.writeFileSync(path.join(out,'inventory-after.json'),JSON.stringify(after,null,2)+'\n',{mode:0o600,flag:'wx'});
if(verificationFiles.some(p=>createHash('sha256').update(fs.readFileSync(path.resolve(import.meta.dirname,'..',p))).digest('hex')!==verificationHashes[p]))failure={code:'APPLICATION_HANDOVER_VERIFICATION_SOURCE_CHANGED',previousFailure:failure??null};
if(existingServicesChanged)failure={code:'EXISTING_SERVICE_CHANGED',previousFailure:failure??null};
const releaseFaultAccepted=lostRelease&&releaseFaultIssued&&!existingServicesChanged&&failure?.code==='PUBLIC_HANDOVER_TEST_RELEASE_REPLY_LOST'&&faultState?.phase==='review'&&
 ['producersStopped','consumerRunning','retainedWriterPaused','leaseRetained','releaseIntentPresent','releaseAcknowledgementAbsent','completionAbsent','subsequentOperationRefused','journalFrozenAfterRefusal','originalFixtureStatePreserved'].every(k=>faultState[k]===true);
const schemaFaultAccepted=lostSchema&&schemaFaultIssued&&!existingServicesChanged&&failure?.code==='PUBLIC_HANDOVER_TEST_SCHEMA_REPLY_LOST'&&faultState?.phase==='review'&&faultState.schemaExecuteCalls===1&&faultState.actualCommittedRevision===3&&['allApplicationRolesStopped','retainedWriterPaused','leaseRetained','schemaIntentPresent','schemaAcknowledgementAbsent','noConsumerStarted','admissionNotReleased','completionAbsent','subsequentOperationRefused','journalFrozenAfterRefusal','originalFixtureStatePreserved','actualSchemaVerified'].every(k=>faultState[k]===true);
const faultAccepted=releaseFaultAccepted||schemaFaultAccepted;
const passed=faultAccepted||!lostRelease&&!lostSchema&&!failure&&records.length===8&&handoverReceipts.length===2,result={result:faultAccepted?'PUBLIC_APPLICATION_SCHEMA_HANDOVER_FAULT_LOCAL_ACCEPTED':passed?'PUBLIC_APPLICATION_SCHEMA_HANDOVER_LOCAL_ACCEPTED':'PUBLIC_APPLICATION_SCHEMA_HANDOVER_LOCAL_REVIEW_REQUIRED',failure,expectedInjectedFailureAccepted:Boolean(faultAccepted),faultState,records,handoverReceipts,verificationHashes,ordinaryImages:{source:sourceBuild.images,target:targetBuild.images},sourceOrigin,unadoptedLegacy,sourceProcessFixture,firstLegacyAdoptionHostHandoverTested:unadoptedLegacy&&Boolean(passed),actualDefaultTargetApiAndConsumer:handoverReceipts.length>0,realDockerAndCompose:true,realDatabaseFenceAndVersionedBackup,apiFullSchemaCovered:true,qqFullSchemaCovered:false,liveFailureInjectionCovered:Boolean(faultAccepted),realSchemaCommitReplyLossTested:Boolean(schemaFaultAccepted),daemonFixtureBindPathsObserved:daemonBindings.size===2,simulatedBusinessProcesses:['qq','web'],actualDefaultApiAndConsumer:!unadoptedLegacy,legacySourceStartedConsumerFirst:!sourceConcurrent,concurrentDefaultStartupTested:sourceConcurrent,qqAndWebTransportProfileFixtures:true,realQQUsed:false,modelsInvoked:false,actualPromotionOrRollbackTested:false,originalComposeRetained:true,existingServicesChanged,onlineTouched:false,oldTasksRetried:false,readyToMerge:false,readyToDeploy:false};fs.writeFileSync(path.join(out,'acceptance.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify({result:result.result,failure,verifiedRoles:records.length}));if(!passed)process.exitCode=1;
