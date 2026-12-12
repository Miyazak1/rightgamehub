import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {acquireHostReleaseLease,createHostWriterBarrier,verifyHostJournal} from '../../scripts/agent-public-host-barrier.mjs';
import {createPublicReplacementProfile} from '../../scripts/agent-public-replacement-profile.mjs';
import {createPublicControlledHandover} from '../../scripts/agent-public-controlled-handover.mjs';
import {digest,containerReceipt,fileReceipt} from '../../scripts/agent-public-release-common.mjs';
async function fixture({fault=null,schemaPlan=null}={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'public-handover-')),file=path.join(dir,'complete.private.json');fs.writeFileSync(file,'{}\n');
 const lease=acquireHostReleaseLease({lockDirectory:path.join(dir,'lease'),recordDirectory:path.join(dir,'record'),bindingSha256:digest('reviewed')});
 const containers=new Map(),roles=[],retainedWriters=[],protectedContainers=[],profiles={},composeFiles={},calls=[];
 const oldImage={Id:'sha256:'+digest('old-image'),Config:{Env:[]}},image={Id:'sha256:'+digest('new-image'),Config:{Env:[]}};
 for(const role of ['api','executor','qq','web','scheduler','database']){
  const id=digest(role),c={Id:id,Name:'/fixture-'+role,Image:oldImage.Id,RestartCount:0,
   Config:{Env:[],Image:oldImage.Id,Labels:{'com.docker.compose.project':'fixture','com.docker.compose.service':role,'com.docker.compose.project.working_dir':dir,'com.docker.compose.project.config_files':path.join(dir,'original.json')},User:'1000',Hostname:id.slice(0,12),Cmd:['node','no-work'],Entrypoint:null,WorkingDir:'/app'},
   HostConfig:{OomKillDisable:false,GroupAdd:[],PortBindings:{},RestartPolicy:{Name:'no'}},Mounts:[],NetworkSettings:{Networks:{},Ports:{}},
   State:{Running:true,Paused:false,StartedAt:'2026-12-05T00:00:00Z',ExitCode:0}};
  containers.set(id,c);
  if(['api','executor','qq','web'].includes(role)){
   roles.push({role,original:containerReceipt(c)});composeFiles[role]=fileReceipt(file);
   profiles[role]=createPublicReplacementProfile({role,mode:'unified',source:c,sourceImage:oldImage,targetImage:image,replacementComposeFiles:[file],identity:{sourceImage:oldImage.Id,targetImage:image.Id,user:'1000',groupAdd:[],source:{uid:1000,gid:1000,groups:[1000]},target:{uid:1000,gid:1000,groups:[1000]}}});
  }else if(role==='scheduler')retainedWriters.push(containerReceipt(c));else protectedContainers.push(containerReceipt(c));
 }
 const fence={held:true,async assertHeld(){if(!this.held)throw Object.assign(Error('PUBLIC_TEST_FENCE_LOST'),{code:'PUBLIC_TEST_FENCE_LOST'});},async release(){this.held=false;if(fault==='release-reply')throw Error('lost release reply');}};
 const run=async args=>{
  calls.push(args);
  if(args[0]==='ps')return [...containers.keys()].join('\n');
  if(args[0]==='inspect')return JSON.stringify(args.slice(1).map(ref=>containers.get(ref)??[...containers.values()].find(c=>c.Name==='/'+ref)));
  if(args[0]==='compose'){
   const role=args.at(-1),old=containers.get(digest(role)),p=profiles[role],next=structuredClone(old);next.Id=digest('next-'+role);next.Image=p.targetImage;
   next.Config={...next.Config,Image:p.targetImage,Hostname:next.Id.slice(0,12),Env:Object.entries(p.environment).map(([k,v])=>k+'='+v),Labels:{...p.labels,'com.docker.compose.replace':p.source.name}};
   next.State={Running:false,Paused:false,StartedAt:'0001-01-01T00:00:00Z',ExitCode:0};containers.delete(old.Id);containers.set(next.Id,next);
   if(fault==='recreate-reply')throw Error('lost recreate reply');if(fault==='new-image')next.Image=oldImage.Id;
   if(fault==='extra-container')containers.set(digest('extra'),{...structuredClone(next),Id:digest('extra'),Name:'/unknown'});return '';
  }
  const c=containers.get(args.at(-1));assert(c);
  if(args[0]==='stop')c.State.Running=false;else if(args[0]==='pause')c.State.Paused=true;
  else if(args[0]==='start'){c.State.Running=true;c.State.StartedAt='2026-12-05T00:01:00Z';if(fault==='start-reply')throw Error('lost start reply');}
  else if(args[0]==='unpause'){c.State.Paused=false;if(fault==='unpause-reply')throw Error('lost unpause reply');}
  else assert.fail('unrecognised action');return '';
 };
 const barrier=createHostWriterBarrier({roles,retainedWriters,protectedContainers,lease,fence,run});await barrier.establish();
 const handover=await createPublicControlledHandover({barrier,lease,fence,profiles,composeFiles,schemaPlan,run});
 const recreateAll=async()=>{for(const role of ['executor','api','web','qq'])await handover.recreate(role);};
 const start=role=>handover.start({role,verifyReady:async({container})=>({ready:true,targetId:container.Id})});
 const commit=()=>handover.openAdmission({verifyPreserved:async()=>({preserved:true,authorityUnchanged:true,oldLocksUnchanged:true})});
 return {dir,file,lease,containers,profiles,calls,fence,barrier,handover,recreateAll,start,commit};
}
test('explicit handover replaces only reviewed roles, starts consumer first and commits admission before producers',async()=>{
 const f=await fixture(),protectedBefore=structuredClone(f.containers.get(digest('database')));await f.recreateAll();await f.start('executor');
 assert.equal(f.fence.held,true);assert.equal(f.calls.filter(c=>c[0]==='start').length,1);await f.commit();assert.equal(f.fence.held,false);
 for(const role of ['api','web','qq'])await f.start(role);
 await f.handover.resumeRetained({verifyPreserved:async()=>({preserved:true})});
 const result=await f.handover.finish({verifyFinal:async()=>({accepted:true})});assert.equal(result.completed,true);assert.equal(f.handover.phase,'finished');
 assert.deepEqual(f.containers.get(digest('database')),protectedBefore);assert.equal(fs.existsSync(f.lease.lock),false);
 const journal=fs.readFileSync(f.lease.events,'utf8');assert(journal.indexOf('START_OBSERVED')<journal.indexOf('ADMISSION_RELEASE_OBSERVED'));
 assert.equal(verifyHostJournal(f.lease.events).entries,result.journal.entries);
 for(const args of f.calls.filter(c=>c[0]==='compose')){assert(args.includes('--no-start'));assert(args.includes('--no-deps'));assert(args.includes('--pull'));assert.equal(args.at(-2),'--no-deps');}
 assert(!f.calls.some(c=>['restart','rm','exec'].includes(c[0])));
});
const schemaBefore={identity:'original-owned-database',revision:2,authority:'unchanged'},schemaAfter={...schemaBefore,revision:3};
const reviewedSchemaPlan=()=>({schemaVersion:'agent-public-schema-handover-v1',applicationImage:'sha256:'+digest('new-image'),archiveSha256:digest('pinned-complete-backup'),sourceProofSha256:digest(schemaBefore),targetProofSha256:digest(schemaAfter),unitIds:['common-0093-restore-identity']});
test('a reviewed schema transition must precede the consumer and keep admission fenced',async()=>{
 const plan=reviewedSchemaPlan(),f=await fixture({schemaPlan:plan});plan.unitIds.push('common-9999-caller-mutation');await f.recreateAll();let executions=0;
 const result=await f.handover.prepareSchema({verifyBefore:async()=>schemaBefore,execute:async pinned=>{executions++;assert(f.fence.held);assert.deepEqual(pinned.unitIds,['common-0093-restore-identity']);assert.equal(f.calls.filter(c=>c[0]==='start').length,0);return{applied:pinned.unitIds,legacyHistoryWritten:false,oldTasksRetried:false};},verifyAfter:async()=>schemaAfter});
 assert.equal(result.schemaVerified,true);assert.equal(executions,1);await f.start('executor');await f.commit();for(const r of ['api','web','qq'])await f.start(r);await f.handover.resumeRetained({verifyPreserved:async()=>({preserved:true})});await f.handover.finish({verifyFinal:async()=>({accepted:true})});
 const journal=fs.readFileSync(f.lease.events,'utf8');assert(journal.indexOf('SCHEMA_APPLY_INTENT')<journal.indexOf('SCHEMA_APPLY_OBSERVED'));assert(journal.indexOf('SCHEMA_APPLY_OBSERVED')<journal.indexOf('START_INTENT'));
});
test('schema failure, mismatched evidence and lost replies cannot start any consumer or repeat migration',async t=>{
 for(const fault of ['missing-phase','wrong-source','lost-apply-reply','wrong-units','history-write','task-retry','wrong-target','lost-after-reply','repeat-phase'])await t.test(fault,async()=>{
  const f=await fixture({schemaPlan:reviewedSchemaPlan()});await f.recreateAll();let applied=0;
  const options={verifyBefore:async()=>fault==='wrong-source'?{}:schemaBefore,execute:async pinned=>{applied++;if(fault==='lost-apply-reply')throw Error('fixture committed reply lost');return{applied:fault==='wrong-units'?[]:pinned.unitIds,legacyHistoryWritten:fault==='history-write',oldTasksRetried:fault==='task-retry'};},verifyAfter:async()=>{if(fault==='lost-after-reply')throw Error('fixture read reply lost');return fault==='wrong-target'?{}:schemaAfter;}};
  if(fault==='missing-phase')await assert.rejects(f.start('executor'),/SCHEMA_REQUIRED/);
  else if(fault==='repeat-phase'){await f.handover.prepareSchema(options);await assert.rejects(f.handover.prepareSchema(options),/SCHEMA_PHASE_INVALID/);}
  else await assert.rejects(f.handover.prepareSchema(options));
  assert.equal(f.handover.phase,'review');assert(f.fence.held);assert(fs.existsSync(f.lease.lock));assert.equal(f.calls.filter(c=>c[0]==='start').length,0);const count=applied;await assert.rejects(f.handover.prepareSchema(options),/NO_AUTOMATIC_RETRY/);assert.equal(applied,count);f.lease.abandon();
 });
});
test('no producer can start while the fence is held; no automatic retry follows a phase error',async()=>{
 const f=await fixture();await f.recreateAll();await assert.rejects(f.start('api'),/PHASE_INVALID/);assert.equal(f.handover.phase,'review');
 await assert.rejects(f.start('executor'),/NO_AUTOMATIC_RETRY/);assert.equal(f.calls.filter(c=>c[0]==='start').length,0);assert(fs.existsSync(f.lease.lock));f.lease.abandon();
});
test('lost recreate/start/release/unpause replies retain intent, stop progression and never retry or restore',async t=>{
 for(const fault of ['recreate-reply','start-reply','release-reply','unpause-reply'])await t.test(fault,async()=>{
  const f=await fixture({fault});
  await assert.rejects(async()=>{await f.recreateAll();await f.start('executor');await f.commit();for(const r of ['api','web','qq'])await f.start(r);await f.handover.resumeRetained({verifyPreserved:async()=>({preserved:true})});});
  const count=f.calls.length;await assert.rejects(f.handover.assertHeld());assert.equal(f.calls.length,count);assert.equal(f.handover.phase,'review');assert(fs.existsSync(f.lease.lock));
  const journal=fs.readFileSync(f.lease.events,'utf8');assert(journal.includes('MANUAL_REVIEW_REQUIRED'));assert(!journal.includes('HANDOVER_COMPLETE'));
  if(fault==='release-reply'){assert.equal(f.fence.held,false);assert.equal(f.calls.filter(c=>c[0]==='start').length,1);assert(!journal.includes('ADMISSION_RELEASE_OBSERVED'));}
  f.lease.abandon();
 });
});
test('unexpected images, inventory, original file edits, protected drift and lost fence prevent further control actions',async t=>{
 for(const fault of ['new-image','extra-container','input-file','protected-state','lost-fence'])await t.test(fault,async()=>{
  const f=await fixture({fault});if(fault==='input-file')fs.appendFileSync(f.file,'changed');if(fault==='protected-state')f.containers.get(digest('database')).Config.Env.push('DRIFT=true');if(fault==='lost-fence')f.fence.held=false;
  await assert.rejects(f.handover.recreate('executor'));assert.equal(f.handover.phase,'review');assert.equal(f.calls.filter(c=>c[0]==='compose').length,['new-image','extra-container'].includes(fault)?1:0);assert(fs.existsSync(f.lease.lock));f.lease.abandon();
 });
});
test('mismatching readiness and preservation receipts cannot open admission',async()=>{
 const f=await fixture();await f.recreateAll();await assert.rejects(f.handover.start({role:'executor',verifyReady:async()=>({ready:true,targetId:digest('old-process')})}),/READINESS_REQUIRED/);assert(f.fence.held);f.lease.abandon();
 const g=await fixture();await g.recreateAll();await g.start('executor');await assert.rejects(g.handover.openAdmission({verifyPreserved:async()=>({preserved:false})}),/PRESERVATION_REQUIRED/);assert(g.fence.held);g.lease.abandon();
});
test('concurrent control requests are refused without interleaving role mutations',async()=>{
 const f=await fixture(),first=f.handover.recreate('executor');
 await assert.rejects(f.handover.recreate('api'),/CONCURRENT_OPERATION_REFUSED/);await first;
 assert.equal(f.handover.phase,'held');assert.equal(f.calls.filter(a=>a[0]==='compose').length,1);
 assert.equal((await f.handover.assertHeld()).admissionOpen,false);f.lease.abandon();
});
