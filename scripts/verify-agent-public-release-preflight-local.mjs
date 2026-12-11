// Host publication preflight, ordinary-role PG16/17 fixtures. Mounts only the
// new host tools and QA files; packaged application sources remain unchanged.
import fs from 'node:fs';import path from 'node:path';import {spawnSync,spawn} from 'node:child_process';import {randomBytes,createHash} from 'node:crypto';
import {canonical,containerReceipt} from './agent-public-release-common.mjs';
const [image,legacyInput,outInput,driverInput]=process.argv.slice(2),root=path.resolve(import.meta.dirname,'..'),out=path.resolve(outInput??'.'),legacy=path.resolve(legacyInput??'.'),driverDirectory=driverInput?path.resolve(driverInput):null;
if(![5,6].includes(process.argv.length)||!/^sha256:[a-f0-9]{64}$/.test(image??'')||!/^E:\\CodexData\\build\\Right\\/i.test(out)||fs.existsSync(out))throw Error('EXACT_PACKAGED_IMAGE_AND_FRESH_OUTPUT_REQUIRED');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex'),disk=fs.statfsSync(path.dirname(out));if(disk.bavail*disk.bsize<5*1024**3)throw Error('E_DISK_RESERVE_REQUIRED');
const bundle=JSON.parse(fs.readFileSync(path.join(root,'apps/api/common-schema/manifest.json'))),legacyFiles=fs.readdirSync(legacy).filter(p=>/^\d{4}_.*\.sql$/.test(p)).sort();
if(legacyFiles.length!==169||legacyFiles.some((p,i)=>hash(fs.readFileSync(path.join(legacy,p),'utf8').replace(/\r\n?/g,'\n'))!==bundle.legacy169[i].checksum_sha256))throw Error('PINNED_LEGACY_FIXTURE_REQUIRED');
const run=args=>{const r=spawnSync('docker',args,{encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:16*1024**2});if(r.status!==0)throw Error('GUARDED_ISOLATED_DOCKER_FAILED');return r.stdout.trim();};
const inventory=()=>{const ids=run(['ps','-aq','--no-trunc']).split(/\s+/).filter(Boolean);return ids.length?JSON.parse(run(['inspect',...ids])).map(c=>{const {health,...receipt}=containerReceipt(c);return receipt;}).sort((a,b)=>a.id.localeCompare(b.id)):[];};
const before=inventory(),pgImages=['sha256:029660641a0cfc575b14f336ba448fb8a75fd595d42e1fa316b9fb4378742297','sha256:b8faeff7712663c2773a190181e1246e37e364b887611c04658c28b44e2408fe'],redisImage='sha256:858f009f9709ce576febc734aa78b8f6d624b82571f9ddb6bda4377c833b3499';
for(const id of [image,...pgImages,redisImage])if(run(['image','inspect',id,'--format','{{.Id}}'])!==id)throw Error('CACHED_PINNED_IMAGE_REQUIRED');
fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,'inventory-before.json'),JSON.stringify(before,null,2)+'\n',{flag:'wx'});
const hostFiles=['scripts/agent-public-release-data-state.mjs','scripts/agent-public-release-preflight.mjs','scripts/agent-public-release-common.mjs','scripts/agent-public-release-driver.mjs'],schemaFiles=['schema.sql','control-schema.sql','agent-schema.sql'],hostHashes=Object.fromEntries([...hostFiles,...schemaFiles.map(p=>'apps/qq-channel/src/'+p)].map(p=>[p,hash(fs.readFileSync(path.join(root,p)))])),driverFiles=driverDirectory?['driver.json','pg-driver.cjs'].map(p=>path.join(driverDirectory,p)):[],driverHashes=Object.fromEntries(driverFiles.map(p=>[p,hash(fs.readFileSync(p))]));
const test='tests/platform/agent-public-release-preflight-db.test.mjs',testHash=hash(fs.readFileSync(path.join(root,test))),records=[];let failure;
for(let i=0;i<pgImages.length&&!failure;i++){
 const owner='public-release-preflight-'+randomBytes(7).toString('hex'),label='codex.public-release-preflight.acceptance',name='qa_ledger_test_'+randomBytes(16).toString('hex'),dir=path.join(out,i===0?'pg16':'pg17');fs.mkdirSync(dir);
 const created=[];
 try{
  run(['run','-d','--pull','never','--name',owner,'--label',label+'='+owner,'--network','none','--restart','no','--memory','768m','--tmpfs','/var/lib/postgresql/data:rw,size=536870912','-e','POSTGRES_USER=qa_ledger_test','-e','POSTGRES_DB='+name,'-e','POSTGRES_HOST_AUTH_METHOD=trust',pgImages[i],'-c','shared_buffers=32MB','-c','max_wal_size=64MB','-c','min_wal_size=32MB']);created.push(owner);
  let ready=false;for(let j=0;j<80;j++){try{if(run(['exec',owner,'psql','-h','127.0.0.1','-U','qa_ledger_test','-d',name,'-At','-c','SELECT 1'])==='1'){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,250));}if(!ready)throw Error('GUARDED_DATABASE_NOT_READY');
  run(['run','-d','--pull','never','--name',owner+'-redis','--label',label+'='+owner,'--network','container:'+owner,'--restart','no','--memory','64m','--tmpfs','/data:rw,size=8388608',redisImage,'redis-server','--bind','127.0.0.1','--save','','--appendonly','no','--maxmemory','32mb']);created.push(owner+'-redis');
  ready=false;for(let j=0;j<80;j++){try{if(run(['exec',owner+'-redis','redis-cli','ping'])==='PONG'){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,250));}if(!ready)throw Error('GUARDED_REDIS_NOT_READY');
  const args=['run','--rm','--pull','never','--name',owner+'-tests','--label',label+'='+owner,'--network','container:'+owner,'--read-only','--user','0:0','--memory','768m','--tmpfs','/tmp:rw,size=67108864','--workdir','/app',
   ...hostFiles.flatMap(p=>['--mount','type=bind,source='+path.join(root,p)+',target=/app/'+p+',readonly']),
   ...schemaFiles.flatMap(p=>['--mount','type=bind,source='+path.join(root,'apps/qq-channel/src',p)+',target=/qq-fixture-schema/'+p+',readonly']),
   ...driverFiles.flatMap(p=>['--mount','type=bind,source='+p+',target=/release-driver/'+path.basename(p)+',readonly']),...(driverDirectory?['-e','PUBLIC_RELEASE_DRIVER_MANIFEST=/release-driver/driver.json']:[]),
   '--mount','type=bind,source='+path.join(root,'tests/platform')+',target=/app/tests/platform,readonly','--mount','type=bind,source='+legacy+',target=/legacy-fixture,readonly',
   '-e','QA_LEDGER_TEST_ISOLATED=1','-e','QA_LEDGER_TEST_URL=postgresql://qa_ledger_test@127.0.0.1:5432/'+name,'-e','COMMON_LEGACY_FIXTURE_CATALOG=/legacy-fixture',
   '--entrypoint','node',image,'--import','./tests/platform/agent-public-workspace-bootstrap.mjs','--experimental-loader','./tests/platform/agent-public-import-audit.mjs','--test','--test-concurrency=1',test];
  const stdout=fs.createWriteStream(path.join(dir,'tests.tap')),stderr=fs.createWriteStream(path.join(dir,'stderr.private.txt'));
  const exit=await new Promise((resolve,reject)=>{const c=spawn('docker',args,{windowsHide:true,stdio:['ignore','pipe','pipe']});c.stdout.pipe(stdout);c.stderr.pipe(stderr);c.once('error',reject);c.once('close',resolve);});
  await Promise.all([new Promise(r=>stdout.closed?r():stdout.once('close',r)),new Promise(r=>stderr.closed?r():stderr.once('close',r))]);
  const tap=fs.readFileSync(path.join(dir,'tests.tap'),'utf8'),errors=fs.readFileSync(path.join(dir,'stderr.private.txt'),'utf8');
  if(exit!==0||!/^# fail 0$/m.test(tap)||!/^# skipped 0$/m.test(tap)||!/^# cancelled 0$/m.test(tap))throw Error('PACKAGED_GUARDED_COMPAT_TEST_FAILED');
  const marker=tap.split('\n').find(l=>l.startsWith('# {"result":"PUBLIC_RELEASE_PREFLIGHT_READONLY_DATABASE_ACCEPTED"'));if(!marker)throw Error('GUARDED_FULL_ROOT_RECEIPT_REQUIRED');
  const audit=(tap+'\n'+errors).split('\n').map(l=>l.startsWith('# ')?l.slice(2):l).filter(l=>l.startsWith('PUBLIC_IMPORT_AUDIT ')).map(l=>JSON.parse(l.slice('PUBLIC_IMPORT_AUDIT '.length)));
  if(!audit.length)throw Error('ACTUAL_PACKAGED_IMPORT_AUDIT_REQUIRED');for(const entry of audit){if(!/^(apps\/api\/src|packages)\//.test(entry.path)||entry.path.includes('..')||hash(fs.readFileSync(path.join(root,entry.path),'utf8').replace(/\r\n?/g,'\n'))!==entry.sha256)throw Error('PACKAGED_GUARDED_SOURCE_MISMATCH');}
  records.push({postgres:i===0?'16':'17',image:pgImages[i],receipt:JSON.parse(marker.slice(2)),tapSha256:hash(tap),auditedImports:audit.length,ordinaryDatabaseOwner:true,applicationSourceOverlays:false,osUserForTestHarness:'0:0'});
 }catch(error){failure={code:/^[A-Z0-9_]+$/.test(error.message)?error.message:'GUARDED_COMPAT_FIXTURE_FAILED',postgres:i===0?'16':'17'};}
 finally{
  const live=run(['ps','-aq','--no-trunc','--filter','label='+label+'='+owner]).split(/\s+/).filter(Boolean);
  for(const id of live){const c=JSON.parse(run(['inspect',id]))[0];if(c.Config.Labels?.[label]!==owner||![owner,owner+'-redis',owner+'-tests'].includes(c.Name.slice(1)))throw Error('OWNED_GUARDED_FIXTURE_REQUIRED');run(['rm','-f',c.Id]);}
 }
}
const after=inventory(),existingServicesChanged=canonical(before)!==canonical(after);fs.writeFileSync(path.join(out,'inventory-after.json'),JSON.stringify(after,null,2)+'\n',{flag:'wx'});
if(hash(fs.readFileSync(path.join(root,test)))!==testHash)failure={code:'GUARDED_TEST_SOURCE_CHANGED'};
if(Object.entries(hostHashes).some(([p,h])=>hash(fs.readFileSync(path.join(root,p)))!==h))failure={code:'PUBLIC_PREFLIGHT_HOST_TOOL_CHANGED'};
if(Object.entries(driverHashes).some(([p,h])=>hash(fs.readFileSync(p))!==h))failure={code:'PUBLIC_PREFLIGHT_RELEASE_DRIVER_CHANGED'};
const passed=!failure&&!existingServicesChanged&&records.length===2,receipt={result:passed?'PUBLIC_RELEASE_PREFLIGHT_READONLY_LOCAL_ACCEPTED':'PUBLIC_RELEASE_PREFLIGHT_READONLY_REVIEW_REQUIRED',failure,records,image,hostToolFileSha256:hostHashes,hostToolsMountedOnly:true,productionExecutionAdapterComplete:false,test:{path:test,sha256:testHash},legacyFixtureReused:true,existingServicesChanged,modelsInvoked:false,realQQUsed:false,oldTasksRetried:false,onlineTouched:false,fullDatabaseRestoreTested:false,actualComposePromotionTested:false,readyToMerge:false,readyToDeploy:false};
fs.writeFileSync(path.join(out,'acceptance.json'),JSON.stringify(receipt,null,2)+'\n');console.log(JSON.stringify({result:receipt.result,failure,postgresVariants:records.length}));if(!passed)process.exitCode=1;
