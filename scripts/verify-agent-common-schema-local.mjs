import fs from 'node:fs';import path from 'node:path';import {spawnSync,spawn,execFileSync} from 'node:child_process';import {createHash,randomBytes} from 'node:crypto';
const args=process.argv.slice(2),root=path.resolve(import.meta.dirname,'..');
if(args.length!==2||args[0]!=='--out-dir')throw Error('EXPLICIT_OUTPUT_REQUIRED');
const out=path.resolve(args[1]);if(!/^E:\\CodexData\\build\\Right\\/i.test(out)||fs.existsSync(out))throw Error('FRESH_E_OUTPUT_REQUIRED');
const disk=fs.statfsSync('E:/');if(disk.bavail*disk.bsize<5*1024**3)throw Error('E_DISK_RESERVE_REQUIRED');
const docker=(args)=>{const r=spawnSync('docker',args,{encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:32*1024*1024});if(r.status!==0)throw Error('ISOLATED_DOCKER_FAILED:'+r.stderr?.slice(-1200));return r.stdout.trim();};
const inventory=()=>{const ids=docker(['ps','-q']).split(/\r?\n/).filter(Boolean);return ids.length?docker(['inspect',...ids,'--format','{"id":{{json .Id}},"name":{{json .Name}},"startedAt":{{json .State.StartedAt}},"restartCount":{{.RestartCount}}}']).split(/\r?\n/).map(JSON.parse):[];};
const original=inventory(),sha=s=>createHash('sha256').update(s).digest('hex'),manifest=JSON.parse(fs.readFileSync(path.join(root,'apps/api/common-schema/manifest.json')));
const sources=['apps/api/src/agent-common-schema.mjs','apps/api/common-schema/manifest.json','apps/api/common-schema/units/common-0076-operator-audit.sql','scripts/agent-restore-check-normalization.mjs','tests/platform/agent-common-schema.test.mjs','tests/platform/agent-common-schema-db.test.mjs','scripts/verify-agent-common-schema-local.mjs'];
const hashes=()=>Object.fromEntries(sources.map(p=>[p,sha(fs.readFileSync(path.join(root,p),'utf8').replace(/\r\n?/g,'\n'))])),before=hashes();
const node='sha256:d92db303963848c4be69594b1020cb53ecc8bb299fda54700bcb704180f85875',images=['sha256:029660641a0cfc575b14f336ba448fb8a75fd595d42e1fa316b9fb4378742297','sha256:b8faeff7712663c2773a190181e1246e37e364b887611c04658c28b44e2408fe'];
for(const image of[node,...images])docker(['image','inspect',image,'--format','{{.Id}}']);
fs.mkdirSync(out,{recursive:true});const legacy=path.join(out,'legacy-fixture');fs.mkdirSync(legacy);
const paths=execFileSync('git',['ls-tree','-r','--name-only',manifest.sourceCommit,'apps/api/migrations'],{cwd:root,encoding:'utf8',windowsHide:true}).trim().split('\n').filter(p=>/\/\d{4}_.*\.sql$/.test(p)).sort();
if(paths.length!==169)throw Error('LEGACY_FIXTURE_SOURCE_REQUIRED');
const data=execFileSync('git',['cat-file','--batch'],{cwd:root,input:Buffer.from(paths.map(p=>manifest.sourceCommit+':'+p+'\n').join('')),windowsHide:true,maxBuffer:16*1024*1024});let offset=0;
for(const [i,p]of paths.entries()){const end=data.indexOf(10,offset),m=data.subarray(offset,end).toString().match(/^[a-f0-9]+ blob (\d+)$/);if(!m)throw Error('SOURCE_BLOB_REQUIRED');const size=Number(m[1]),sql=data.subarray(end+1,end+1+size).toString('utf8').replace(/\r\n?/g,'\n');if(sha(sql)!==manifest.legacy169[i].checksum_sha256)throw Error('LEGACY_FIXTURE_CHANGED');fs.writeFileSync(path.join(legacy,path.posix.basename(p)),sql);offset=end+size+2;}
const receipts=[];
for(const [index,image]of images.entries()){
 const owner='common-schema-'+randomBytes(12).toString('hex'),database='qa_ledger_test_'+randomBytes(16).toString('hex'),dir=path.join(out,'pg'+(index===0?'16':'17'));fs.mkdirSync(dir);let created=false;
 try{
  docker(['run','--detach','--pull','never','--name',owner,'--label','codex.common-schema.owner='+owner,'--network','none','--restart','no','--memory','768m','--cpus','1','--tmpfs','/var/lib/postgresql/data:rw,size=536870912','--env','POSTGRES_USER=qa_ledger_test','--env','POSTGRES_DB='+database,'--env','POSTGRES_HOST_AUTH_METHOD=trust',image,'-c','shared_buffers=32MB','-c','max_wal_size=64MB','-c','min_wal_size=32MB']);created=true;
  let ready=false;for(let i=0;i<60;i++){try{docker(['exec',owner,'pg_isready','-h','127.0.0.1','-U','qa_ledger_test','-d',database]);ready=true;break;}catch{await new Promise(r=>setTimeout(r,500));}}if(!ready)throw Error('FRESH_DATABASE_NOT_READY');
  const mounts=['apps/api/src','apps/api/migrations','apps/api/common-schema','tests/platform','scripts'].flatMap(p=>['--mount','type=bind,source='+path.join(root,p)+',target=/app/'+p+',readonly']);
  const command=['run','--rm','--pull','never','--name',owner+'-tests','--label','codex.common-schema.owner='+owner,'--network','container:'+owner,'--memory','768m','--tmpfs','/tmp:rw,size=67108864','--workdir','/app',...mounts,'--mount','type=bind,source='+legacy+',target=/legacy-fixture,readonly','--env','QA_LEDGER_TEST_ISOLATED=1','--env','QA_LEDGER_TEST_URL=postgresql://qa_ledger_test@127.0.0.1:5432/'+database,'--env','COMMON_LEGACY_FIXTURE_CATALOG=/legacy-fixture','--entrypoint','node',node,'--test','--test-concurrency=1','tests/platform/agent-common-schema.test.mjs','tests/platform/agent-common-schema-db.test.mjs'];
  const stdout=fs.createWriteStream(path.join(dir,'tests.tap')),stderr=fs.createWriteStream(path.join(dir,'tests.stderr.txt'));let tail='';
  const code=await new Promise((resolve,reject)=>{const child=spawn('docker',command,{windowsHide:true,stdio:['ignore','pipe','pipe']});child.stdout.on('data',b=>{stdout.write(b);tail=(tail+b.toString()).slice(-12000);});child.stderr.on('data',b=>{stderr.write(b);tail=(tail+b.toString()).slice(-12000);});child.on('error',reject);child.on('close',resolve);});await Promise.all([new Promise(r=>stdout.end(r)),new Promise(r=>stderr.end(r))]);
  if(code!==0){process.stdout.write(tail);throw Error('ISOLATED_COMMON_SCHEMA_TEST_FAILED');}
  const tap=fs.readFileSync(path.join(dir,'tests.tap'),'utf8'),line=tap.split('\n').find(s=>s.startsWith('# {"result":"ISOLATED_COMMON_SCHEMA_EXECUTION_ACCEPTED"'));if(!line||!/^# fail 0$/m.test(tap)||!/^# skipped 0$/m.test(tap))throw Error('DATABASE_PROOF_REQUIRED');
  const receipt=JSON.parse(line.slice(2));receipts.push({image,...receipt});console.log(JSON.stringify({serverVersion:receipt.serverVersion,scenarios:receipt.checks.length,accepted:true}));
 }finally{
  if(created){const state=JSON.parse(docker(['inspect',owner]))[0];if(state.Config.Labels['codex.common-schema.owner']!==owner||state.Mounts.some(m=>m.Type!=='tmpfs'))throw Error('OWNED_TMPFS_FIXTURE_REQUIRED');docker(['rm','-f',owner]);}
 }
}
const after=inventory();for(const old of original)if(!after.some(c=>JSON.stringify(c)===JSON.stringify(old)))throw Error('EXISTING_SERVICE_CHANGED');
if(JSON.stringify(before)!==JSON.stringify(hashes()))throw Error('SOURCE_CHANGED_DURING_ACCEPTANCE');
const result={result:'COMMON_SCHEMA_FRESH_AND_69_EXECUTION_ISOLATED_ACCEPTED',databases:receipts,lfSourceSha256:before,oldServicesUnchanged:true,newNetworkNoneTmpfsFixturesOnly:true,existingVolumesMounted:false,sourceLegacySqlOnlyUsedInReadOnlySyntheticFixture:true,fixtureContainersRemoved:true,originalRunnerUnchanged:true,legacy169ReplayAllowed:false,legacy169ObservationImplemented:false,fullCommonSchemaContractVerified:false,applicationIntegrated:false,readyToMerge:false,readyToDeploy:false,modelsInvoked:false,oldTasksRetried:false,onlineTouched:false};
fs.writeFileSync(path.join(out,'acceptance.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify({result:result.result,postgresMajors:receipts.map(r=>r.serverVersion),existingServicesUnchanged:true,readyToDeploy:false}));
