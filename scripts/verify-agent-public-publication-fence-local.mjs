// Disposable PG16/17, packaged business code, no application source overlays.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {randomBytes,createHash} from 'node:crypto';
const supplied=process.argv.slice(2),[imageDirectory,out]=supplied.slice(0,2).map(p=>path.resolve(p));
const promotion=supplied.length===4&&supplied[2]==='--promotion',legacy=promotion?path.resolve(supplied[3]):null;
if(![2,4].includes(supplied.length)||supplied.length===4&&!promotion||!/^E:\\CodexData\\build\\Right\\/i.test(out)||fs.existsSync(out))throw Error('FRESH_PUBLIC_FENCE_OUTPUT_REQUIRED');
if(legacy){const manifest=JSON.parse(fs.readFileSync(new URL('../apps/api/common-schema/manifest.json',import.meta.url))),files=fs.readdirSync(legacy).filter(f=>/^\d{4}_.*\.sql$/.test(f)).sort();if(!/^E:\\CodexData\\build\\Right\\/i.test(legacy)||files.length!==169)throw Error('PINNED_HISTORICAL_FIXTURE_REQUIRED');for(const [index,file]of files.entries())if(file.slice(0,4)!==manifest.legacy169[index].version||createHash('sha256').update(fs.readFileSync(path.join(legacy,file),'utf8').replace(/\r\n?/g,'\n')).digest('hex')!==manifest.legacy169[index].checksum_sha256)throw Error('HISTORICAL_FIXTURE_CHECKSUM_CHANGED');}
const image=JSON.parse(fs.readFileSync(path.join(imageDirectory,'image.json')));
if(image.result!=='PUBLIC_QA_IMAGE_BUILT_PENDING_REGRESSION'||image.acceptedApiSourceOverridden!==false||image.acceptedQQSourceOverridden!==false)throw Error('PACKAGED_PUBLIC_FENCE_IMAGE_REQUIRED');
const run=args=>{const r=spawnSync('docker',args,{encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:4*1024**2});if(r.status!==0)throw Error('PUBLIC_FENCE_CONTROL_FAILED:'+String(r.stderr).slice(-500));return r.stdout.trim();};
const inventory=()=>{const ids=run(['ps','-q']).split(/\r?\n/).filter(Boolean);return ids.length?run(['inspect',...ids,'--format','{"id":{{json .Id}},"startedAt":{{json .State.StartedAt}},"restartCount":{{.RestartCount}}}']).split(/\r?\n/).map(JSON.parse):[];};
const before=inventory(),owner='public-fence-'+randomBytes(10).toString('hex'),label='codex.public-fence.acceptance',records=[];
const databases=[['16','sha256:029660641a0cfc575b14f336ba448fb8a75fd595d42e1fa316b9fb4378742297'],['17','sha256:b8faeff7712663c2773a190181e1246e37e364b887611c04658c28b44e2408fe']];
const files=['tests/platform/agent-public-publication-fence-db.test.cjs',...(promotion?['tests/platform/agent-public-promotion-db.test.mjs']:[]),'tests/platform/agent-runtime-foundation-db.test.cjs'];
fs.mkdirSync(out,{recursive:true});
let fixtureControlFailure=null;
try{
for(const [version,pg]of databases){
 const name=owner+'-'+version;let created=false;
 try{
  run(['run','-d','--pull','never','--name',name,'--label',label+'='+owner,'--network','none','--restart','no','--memory','768m','--tmpfs','/var/lib/postgresql/data:rw,size=536870912','-e','POSTGRES_USER=qa_ledger_test','-e','POSTGRES_HOST_AUTH_METHOD=trust',pg]);created=true;
  // The official image's temporary init server accepts Unix sockets. Wait for
  // the final TCP server, then execute a real query before creating case DBs.
  let ready=false;for(let i=0;i<80;i++){try{run(['exec',name,'pg_isready','-h','127.0.0.1','-U','qa_ledger_test']);if(run(['exec',name,'psql','-h','127.0.0.1','-U','qa_ledger_test','-d','postgres','-At','-v','ON_ERROR_STOP=1','-c','SELECT 1'])!=='1')throw Error('PUBLIC_FENCE_DATABASE_NOT_READY');ready=true;break;}catch{}await new Promise(r=>setTimeout(r,250));}if(!ready)throw Error('PUBLIC_FENCE_DATABASE_NOT_READY');
  for(const [index,file]of files.entries()){
   const database='qa_ledger_test_'+randomBytes(16).toString('hex'),directory=path.join(out,'pg'+version+'-'+index),testContainer=name+'-case-'+index;fs.mkdirSync(directory);
   run(['exec',name,'psql','-U','qa_ledger_test','-d','postgres','-v','ON_ERROR_STOP=1','-c','CREATE DATABASE '+database]);
   let result;try{
    result=spawnSync('docker',['run','--rm','--pull','never','--name',testContainer,'--label',label+'='+owner,'--network','container:'+name,'--read-only','--memory','768m','--tmpfs','/tmp:rw,size=268435456','--workdir','/app','-e','QA_LEDGER_TEST_ISOLATED=1','-e','QA_LEDGER_TEST_URL=postgresql://qa_ledger_test@127.0.0.1:5432/'+database,...(legacy?['--mount','type=bind,source='+legacy+',target=/legacy-fixture,readonly','-e','COMMON_LEGACY_FIXTURE_CATALOG=/legacy-fixture']:[]),'--entrypoint','node',image.image,'--test','--test-concurrency=1','--test-timeout=180000',file],{encoding:'utf8',windowsHide:true,timeout:210000,maxBuffer:8*1024**2});
    fs.writeFileSync(path.join(directory,'tests.tap'),result.stdout??'');fs.writeFileSync(path.join(directory,'stderr.txt'),result.stderr??'');
   }finally{
    const pending=run(['ps','-aq','--filter','name=^/'+testContainer+'$']);if(pending){const c=JSON.parse(run(['inspect',pending]))[0];if(c.Config.Labels[label]!==owner)throw Error('OWNED_FENCE_TEST_REQUIRED');run(['rm','-f',pending]);}
    run(['exec',name,'psql','-U','qa_ledger_test','-d','postgres','-v','ON_ERROR_STOP=1','-c','DROP DATABASE '+database+' WITH (FORCE)']);
   }
   const tap=result.stdout??'',count=key=>Number(tap.match(new RegExp('^# '+key+' (\\d+)$','m'))?.[1]??0);
   const record={postgres:version,file,exitCode:result.status,error:result.error?.code??null,tests:count('tests'),pass:count('pass'),fail:count('fail'),skipped:count('skipped'),cancelled:count('cancelled')};records.push(record);console.log(JSON.stringify(record));
  }
 }finally{if(created){const c=JSON.parse(run(['inspect',name]))[0];if(c.Config.Labels[label]!==owner||c.Mounts.some(m=>m.Type!=='tmpfs'))throw Error('OWNED_FENCE_DATABASE_REQUIRED');run(['rm','-f',name]);}}
}
}catch(error){const code=String(error.code??error.message??'').split(':')[0];fixtureControlFailure={code:/^[A-Z0-9_]{1,100}$/.test(code)?code:'PUBLIC_FENCE_FIXTURE_CONTROL_FAILED'};}
const after=inventory();for(const old of before)if(!after.some(item=>JSON.stringify(item)===JSON.stringify(old)))throw Error('EXISTING_SERVICE_CHANGED');
const passed=!fixtureControlFailure&&records.length===files.length*databases.length&&records.every(r=>r.exitCode===0&&r.tests>0&&r.fail===0&&r.skipped===0&&r.cancelled===0);
const result={result:passed?(promotion?'PUBLIC_PROMOTION_LOCAL_ACCEPTED':'PUBLIC_FENCE_LOCAL_ACCEPTED'):(promotion?'PUBLIC_PROMOTION_LOCAL_REVIEW_REQUIRED':'PUBLIC_FENCE_LOCAL_REVIEW_REQUIRED'),image:image.image,records,fixtureControlFailure,cooperativeAdmissionOnly:true,hostWriterBarrierStillRequired:true,newSchemaUnits:0,oldTasksRetried:false,modelsInvoked:false,existingServicesChanged:false,onlineTouched:false,readyToMerge:false,readyToDeploy:false};
fs.writeFileSync(path.join(out,'acceptance.json'),JSON.stringify(result,null,2)+'\n');if(!passed)process.exitCode=1;
