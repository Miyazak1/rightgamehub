// Only fresh labelled, no-work fixture processes are stopped/paused. This is
// host-barrier evidence, not a full application or production cutover drill.
import fs from 'node:fs';import path from 'node:path';import {spawnSync} from 'node:child_process';import {randomBytes} from 'node:crypto';
import {containerReceipt,digest,fileReceipt} from './agent-public-release-common.mjs';
import {acquireHostReleaseLease,createHostWriterBarrier,verifyHostJournal} from './agent-public-host-barrier.mjs';
const [out]=process.argv.slice(2).map(p=>path.resolve(p));
if(process.argv.length!==3||!/^E:\\CodexData\\build\\Right\\/.test(out)||fs.existsSync(out))throw Error('FRESH_HOST_BARRIER_FIXTURE_REQUIRED');
const owner='public-host-'+randomBytes(8).toString('hex'),label='codex.public-host.acceptance';
const run=args=>{const r=spawnSync('docker',args,{encoding:'utf8',windowsHide:true,timeout:45000,maxBuffer:8*1024**2});if(r.status!==0)throw Error('HOST_FIXTURE_CONTROL_FAILED');return r.stdout.trim();};
const inventory=()=>{const ids=run(['ps','-aq']).split(/\s+/).filter(Boolean);return ids.length?JSON.parse(run(['inspect',...ids])).map(c=>({id:c.Id,running:c.State.Running,paused:c.State.Paused,startedAt:c.State.StartedAt,restarts:c.RestartCount})).sort((a,b)=>a.id.localeCompare(b.id)):[];};
const before=inventory(),created=[],roles=[],retainedWriters=[],protectedContainers=[],checks=[];fs.mkdirSync(out,{recursive:true});
const input=path.join(out,'retained-config.fixture');fs.writeFileSync(input,'original local fixture\n');
const oldLocks=Array.from({length:3},(_,i)=>{const file=path.join(out,'old-lock-'+i+'.json');fs.writeFileSync(file,JSON.stringify({executionLocked:true,fixture:i}));return fileReceipt(file);});
let failure,lease;
try{
 for(const role of ['api','executor','qq','web','scheduler','gateway','database']){
  const name=owner+'-'+role;run(['run','-d','--pull','never','--name',name,'--label',label+'='+owner,'--network','none','--restart','no','--memory','64m','--read-only','--entrypoint','node',
   'sha256:43ac6c60b8f89723f746e8a92ce91abd5017e627ce1ddfe4238355d3a30b772c','-e',"process.on('SIGTERM',()=>process.exit(0));setInterval(()=>{},1000)"]);created.push(name);
 }
 // Require the owned JS signal handler to be installed, not merely State.Running.
 await new Promise(resolve=>setTimeout(resolve,500));
 const all=run(['ps','-aq']).split(/\s+/).filter(Boolean);
 for(const c of JSON.parse(run(['inspect',...all]))){const name=c.Name.replace(/^\//,''),role=name.slice(owner.length+1),receipt=containerReceipt(c);if(created.includes(name)&&['api','executor','qq','web'].includes(role))roles.push({role,original:receipt});else if(name===owner+'-scheduler')retainedWriters.push(receipt);else protectedContainers.push(receipt);}
 lease=acquireHostReleaseLease({lockDirectory:path.join(out,'host-lease'),recordDirectory:path.join(out,'journal'),bindingSha256:digest({roles,retainedWriters,protectedContainers})});
 const fence={async assertHeld(){return {held:true};}}; // DB owner is verified separately by PG16/17 tests.
 const barrier=createHostWriterBarrier({roles,retainedWriters,protectedContainers,inputFiles:[fileReceipt(input),...oldLocks],lease,fence});
 const established=await barrier.establish();if(!established.established)throw Error('HOST_BARRIER_NOT_ESTABLISHED');await barrier.assertHeld();checks.push('four-exact-role-identities-stopped-once','only-declared-retained-writer-paused','gateway-and-database-fixtures-unchanged','configuration-and-three-old-locks-unchanged');
 const journal=verifyHostJournal(lease.events);if(journal.entries!==12)throw Error('DURABLE_OPERATION_JOURNAL_REQUIRED');checks.push('each-side-effect-has-intent-and-observed-receipt');
 lease.finish();lease=null;
}catch(error){failure={code:/^[A-Z0-9_]+$/.test(error.code??error.message??'')?error.code??error.message:'HOST_BARRIER_FIXTURE_FAILED'};}
finally{
 lease?.abandon();
 // Fixture cleanup is intentionally separate from publication behavior. The
 // component itself has no unpause, start, retry, or automatic rollback path.
 for(const name of created.reverse()){const c=JSON.parse(run(['inspect',name]))[0];if(c.Config.Labels?.[label]!==owner)throw Error('OWNED_HOST_FIXTURE_REQUIRED');if(c.State.Paused)run(['unpause',c.Id]);run(['rm','-f',c.Id]);}
}
const after=inventory();if(JSON.stringify(before)!==JSON.stringify(after))throw Error('EXISTING_SERVICE_CHANGED');
const acceptance={result:failure?'PUBLIC_HOST_BARRIER_LOCAL_REVIEW_REQUIRED':'PUBLIC_HOST_BARRIER_LOCAL_ACCEPTED',failure,checks,
 realDocker:true,simulatedApplicationProcesses:true,realDatabaseFenceUsed:false,fullCutoverTested:false,existingServicesChanged:false,onlineTouched:false,modelsInvoked:false,oldTasksRetried:false,readyToMerge:false,readyToDeploy:false};
fs.writeFileSync(path.join(out,'acceptance.json'),JSON.stringify(acceptance,null,2)+'\n');console.log(JSON.stringify(acceptance));if(failure)process.exitCode=1;
