import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {acquireHostReleaseLease,verifyHostJournal,createHostWriterBarrier,hostBarrierDocker} from '../../scripts/agent-public-host-barrier.mjs';
import {containerReceipt,digest} from '../../scripts/agent-public-release-common.mjs';
function fixture(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'public-host-barrier-'));
 const lease=acquireHostReleaseLease({lockDirectory:path.join(dir,'lease'),recordDirectory:path.join(dir,'record'),bindingSha256:digest('fixture')});
 const roles=[],retainedWriters=[],protectedContainers=[],containers=[];
 for(const role of ['api','executor','qq','web','scheduler','gateway','database']){
  const c={Id:digest(role),Image:'sha256:'+digest('image'),Name:'/fixture-'+role,RestartCount:0,
   Config:{Env:[],Cmd:['node','fixture'],Labels:{},User:'node'},HostConfig:{RestartPolicy:{Name:'no'}},Mounts:[],NetworkSettings:{Networks:{}},
   State:{Running:true,Paused:false,StartedAt:'2026-12-04T00:00:00Z',ExitCode:0}};
  containers.push(c);const receipt=containerReceipt(c);
  if(['api','executor','qq','web'].includes(role))roles.push({role,original:receipt});else if(role==='scheduler')retainedWriters.push(receipt);else protectedContainers.push(receipt);
 }
 const calls=[],fence={held:true,async assertHeld(){if(!this.held)throw Object.assign(Error('lost'),{code:'AGENT_PUBLIC_FENCE_OWNERSHIP_LOST'});}};
 const run=async args=>{
  calls.push(args);if(args[0]==='ps')return containers.map(c=>c.Id).join('\n');if(args[0]==='inspect')return JSON.stringify(args.slice(1).map(id=>containers.find(c=>c.Id===id)));
  const c=containers.find(c=>c.Id===args.at(-1));assert(c);
  if(args[0]==='stop')c.State.Running=false;else if(args[0]==='pause')c.State.Paused=true;else assert.fail('unexpected side effect');return '';
 };
 return {dir,lease,roles,retainedWriters,protectedContainers,containers,calls,fence,run};
}
test('one host publisher; persisted hash chain and retained evidence survive clean release',()=>{
 const f=fixture();assert.throws(()=>acquireHostReleaseLease({lockDirectory:f.lease.lock,recordDirectory:path.join(f.dir,'second'),bindingSha256:digest('second')}),/NEW_PATH/);
 f.lease.append('CHECK_COMPLETE',{count:3});assert.equal(verifyHostJournal(f.lease.events).entries,2);
 assert.throws(()=>f.lease.append('BAD',{password:'should never be recorded'}),/FIELDS_INVALID/);
 const receipt=f.lease.finish();assert.equal(receipt.entries,3);assert.equal(fs.existsSync(f.lease.lock),false);assert(fs.existsSync(f.lease.events));
});
test('journal tamper, incomplete lines and uncertain ownership prevent further effects and keep the new lock',async()=>{
 const f=fixture();fs.appendFileSync(f.lease.events,'partial');assert.throws(()=>verifyHostJournal(f.lease.events),/INCOMPLETE/);
 const barrier=createHostWriterBarrier(f);await assert.rejects(barrier.establish(),/LEASE_REVIEW/);assert.equal(f.calls.length,0);assert(fs.existsSync(f.lease.lock));f.lease.abandon();
});
test('four declared roles stop once; only the retained writer is paused; protected containers remain unchanged',async()=>{
 const f=fixture(),protectedBefore=f.containers.slice(-2).map(c=>structuredClone(c)),barrier=createHostWriterBarrier(f);
 assert.deepEqual(await barrier.establish(),{established:true,stoppedRoles:4,pausedRetainedWriters:1,quiescenceStillRequired:true,oldTasksRetried:false});
 assert.deepEqual(f.calls.filter(a=>['stop','pause'].includes(a[0])).map(a=>[a[0],a.at(-1)]),[...['qq','web','api','executor'].map(r=>['stop',digest(r)]),['pause',digest('scheduler')]]);
 assert.deepEqual(f.containers.slice(-2),protectedBefore);assert.deepEqual(await barrier.assertHeld(),{held:true});
 await assert.rejects(barrier.establish(),/NO_AUTOMATIC_RETRY/);assert.equal(f.calls.filter(a=>['stop','pause'].includes(a[0])).length,5);assert(fs.existsSync(f.lease.lock));f.lease.abandon();
});
test('a lost command reply after a real side effect retains intent and never retries, resumes or advances',async()=>{
 const f=fixture(),run=async args=>{const result=await f.run(args);if(args[0]==='stop')throw Object.assign(Error('lost reply'),{code:'PUBLIC_HOST_OPERATION_UNCERTAIN'});return result;};
 const barrier=createHostWriterBarrier({...f,run});await assert.rejects(barrier.establish(),/lost reply/);
 assert.equal(f.containers.find(c=>c.Id===digest('qq')).State.Running,false);assert.equal(f.containers.find(c=>c.Id===digest('api')).State.Running,true);
 assert.equal(f.calls.filter(a=>['stop','pause'].includes(a[0])).length,1);assert.equal(barrier.state,'review');const text=fs.readFileSync(f.lease.events,'utf8');
 assert(text.includes('OPERATION_INTENT'));assert(!text.includes('OPERATION_OBSERVED'));assert(text.includes('MANUAL_REVIEW_REQUIRED'));
 await assert.rejects(barrier.establish());assert.equal(f.calls.filter(a=>['stop','pause'].includes(a[0])).length,1);assert.throws(()=>f.lease.finish(),/REVIEW/);f.lease.abandon();
});
test('owner loss, identity/config drift and unclean termination each stop the sequence without resuming',async()=>{
 for(const kind of ['owner','identity','configuration','unclean','inventory']){
  const f=fixture();if(kind==='owner')f.fence.held=false;
  if(kind==='identity')f.containers[0].State.StartedAt='2026-12-04T01:00:00Z';
  if(kind==='configuration')f.containers[0].Config.Env.push('UNREVIEWED=true');
  if(kind==='unclean')f.containers.find(c=>c.Id===digest('qq')).State.ExitCode=137;
  if(kind==='inventory')f.containers.push({...structuredClone(f.containers[0]),Id:digest('unknown'),Name:'/new-unlisted-writer'});
  const barrier=createHostWriterBarrier(f);await assert.rejects(barrier.establish());assert.equal(f.calls.filter(a=>['stop','pause'].includes(a[0])).length,kind==='unclean'?1:0);
  assert(fs.existsSync(f.lease.lock));f.lease.abandon();
 }
});
test('scope overlaps and arbitrary Docker actions are rejected before invoking a subprocess',()=>{
 const f=fixture();assert.throws(()=>createHostWriterBarrier({...f,protectedContainers:[...f.protectedContainers,f.retainedWriters[0]]}),/SCOPE_INVALID/);f.lease.finish();
 for(const args of [['start',digest('a')],['unpause',digest('a')],['restart',digest('a')],['stop','fixture-api'],['exec',digest('a'),'node'],['pause','--all'],['compose','up','-d']])assert.throws(()=>hostBarrierDocker(args),/OPERATION_REFUSED/);
});

test('concurrent establishment is refused before a second lifecycle command and does not poison the active publisher',async()=>{
 const f=fixture();let enter,release,blocked=false;
 const entered=new Promise(resolve=>enter=resolve),hold=new Promise(resolve=>release=resolve);
 const barrier=createHostWriterBarrier({...f,run:async args=>{
  if(args[0]==='stop'&&!blocked){blocked=true;enter();await hold;}
  return f.run(args);
 }}),first=barrier.establish();first.catch(()=>{});
 await entered;
 try{await assert.rejects(barrier.establish(),{code:'PUBLIC_HOST_CONCURRENT_OPERATION_REFUSED'});}
 finally{release();await first;f.lease.abandon();}
 assert.equal(barrier.state,'established');
 assert.equal(f.calls.filter(a=>['stop','pause'].includes(a[0])).length,5);
 assert.equal(verifyHostJournal(f.lease.events).entries,12);
});

test('barrier ownership can be transferred to only one concurrent handover controller',async()=>{
 const f=fixture(),barrier=createHostWriterBarrier(f);await barrier.establish();
 const first=barrier.transfer();first.catch(()=>{});
 try{
  await assert.rejects(barrier.transfer(),{code:'PUBLIC_HOST_CONCURRENT_OPERATION_REFUSED'});
  const scope=await first;assert.equal(scope.roles.length,4);assert.equal(barrier.state,'transferred');
  const events=fs.readFileSync(f.lease.events,'utf8').trim().split('\n').map(line=>JSON.parse(line));
  assert.equal(events.filter(row=>row.event==='HOST_BARRIER_TRANSFERRED').length,1);
  assert(!events.some(row=>row.event==='MANUAL_REVIEW_REQUIRED'));
 }finally{await first.catch(()=>{});f.lease.abandon();}
});
