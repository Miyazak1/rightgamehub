import fs from 'node:fs';import path from 'node:path';import {spawnSync} from 'node:child_process';import {randomBytes} from 'node:crypto';
const [imageDirectory,out]=process.argv.slice(2).map(p=>path.resolve(p));
if(process.argv.length!==4||!/^E:\\CodexData\\build\\Right\\/.test(out)||fs.existsSync(out))throw Error('FRESH_DATABASE_WINDOW_OUTPUT_REQUIRED');
const image=JSON.parse(fs.readFileSync(path.join(imageDirectory,'image.json')));
if(image.result!=='PUBLIC_QA_IMAGE_BUILT_PENDING_REGRESSION'||image.acceptedApiSourceOverridden!==false||image.acceptedQQSourceOverridden!==false)throw Error('BOUND_PUBLIC_QA_IMAGE_REQUIRED');
const run=args=>{const r=spawnSync('docker',args,{encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:4*1024**2});if(r.status!==0)throw Error('DATABASE_WINDOW_FIXTURE_CONTROL_FAILED');return r.stdout.trim();};
const inventory=()=>{const ids=run(['ps','-aq']).split(/\s+/).filter(Boolean);return ids.length?JSON.parse(run(['inspect',...ids])).map(c=>({id:c.Id,running:c.State.Running,paused:c.State.Paused,startedAt:c.State.StartedAt,restarts:c.RestartCount})).sort((a,b)=>a.id.localeCompare(b.id)):[];};
const before=inventory(),owner='database-window-'+randomBytes(8).toString('hex'),label='codex.database-window.acceptance',records=[];fs.mkdirSync(out,{recursive:true});let controlFailure=false;
try{
 for(const [version,pg]of [['16','sha256:029660641a0cfc575b14f336ba448fb8a75fd595d42e1fa316b9fb4378742297'],['17','sha256:b8faeff7712663c2773a190181e1246e37e364b887611c04658c28b44e2408fe']]){
  const name=owner+'-'+version,database='qa_ledger_test_'+randomBytes(16).toString('hex'),dir=path.join(out,'pg'+version);fs.mkdirSync(dir);let created=false;
  try{
   run(['run','-d','--pull','never','--name',name,'--label',label+'='+owner,'--network','none','--restart','no','--memory','768m','--tmpfs','/var/lib/postgresql/data:rw,size=536870912','-e','POSTGRES_USER=qa_ledger_test','-e','POSTGRES_DB='+database,'-e','POSTGRES_HOST_AUTH_METHOD=trust',pg,'-c','max_prepared_transactions=4']);created=true;
   let ready=false;for(let i=0;i<80;i++){try{run(['exec',name,'pg_isready','-h','127.0.0.1','-U','qa_ledger_test']);if(run(['exec',name,'psql','-h','127.0.0.1','-U','qa_ledger_test','-d',database,'-At','-c','SELECT 1'])==='1'){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,250));}if(!ready)throw Error('DATABASE_WINDOW_NOT_READY');
   const testName=name+'-test';let result;
   try{result=spawnSync('docker',['run','--rm','--pull','never','--name',testName,'--label',label+'='+owner,'--network','container:'+name,'--read-only','--memory','384m','--tmpfs','/tmp:rw,size=67108864','--workdir','/app','-e','QA_LEDGER_TEST_ISOLATED=1','-e','QA_LEDGER_TEST_URL=postgresql://qa_ledger_test@127.0.0.1:5432/'+database,'--entrypoint','node',image.image,'--test','--test-timeout=90000','tests/platform/agent-public-database-window-db.test.mjs'],{encoding:'utf8',windowsHide:true,timeout:110000,maxBuffer:4*1024**2});
    fs.writeFileSync(path.join(dir,'tests.tap'),result.stdout??'');fs.writeFileSync(path.join(dir,'stderr.txt'),result.stderr??'');
   }finally{const pending=run(['ps','-aq','--filter','name=^/'+testName+'$']);if(pending){const c=JSON.parse(run(['inspect',pending]))[0];if(c.Config.Labels?.[label]!==owner)throw Error('OWNED_WINDOW_TEST_REQUIRED');run(['rm','-f',c.Id]);}}
   const count=key=>Number((result.stdout??'').match(new RegExp('^# '+key+' (\\d+)$','m'))?.[1]??0);
   const receipt={postgres:version,exitCode:result.status,error:result.error?.code??null,tests:count('tests'),pass:count('pass'),fail:count('fail'),skipped:count('skipped'),cancelled:count('cancelled')};records.push(receipt);console.log(JSON.stringify(receipt));
  }finally{if(created){const c=JSON.parse(run(['inspect',name]))[0];if(c.Config.Labels?.[label]!==owner||c.Mounts.some(m=>m.Type!=='tmpfs'))throw Error('OWNED_WINDOW_DATABASE_REQUIRED');run(['rm','-f',c.Id]);}}
 }
}catch{controlFailure=true;}
if(JSON.stringify(before)!==JSON.stringify(inventory()))throw Error('EXISTING_SERVICE_CHANGED');
const passed=!controlFailure&&records.length===2&&records.every(r=>r.exitCode===0&&r.tests>0&&!r.fail&&!r.skipped&&!r.cancelled),receipt={result:passed?'PUBLIC_DATABASE_QUIESCENCE_LOCAL_ACCEPTED':'PUBLIC_DATABASE_QUIESCENCE_LOCAL_REVIEW_REQUIRED',records,controlFailure,image:image.image,realPostgres:true,ordinaryApplicationRole:true,fullCutoverTested:false,existingServicesChanged:false,onlineTouched:false,modelsInvoked:false,oldTasksRetried:false,readyToMerge:false,readyToDeploy:false};
fs.writeFileSync(path.join(out,'acceptance.json'),JSON.stringify(receipt,null,2)+'\n');console.log(JSON.stringify({result:receipt.result}));if(!passed)process.exitCode=1;
