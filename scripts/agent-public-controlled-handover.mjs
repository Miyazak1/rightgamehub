// Explicit continuation of an established writer barrier. No production CLI,
// automatic rollback, database restore, task replay or automatic resume.
import {spawnSync} from 'node:child_process';
import {canonical,digest,containerReceipt,composeReference,verifyFileReceipt} from './agent-public-release-common.mjs';
import {assertPublicReplacementProfile} from './agent-public-replacement-profile.mjs';
const fail=code=>{throw Object.assign(Error(code),{code});};
const roles=['api','executor','qq','web'];
const same=(a,b)=>canonical(a)===canonical(b);
const stable=c=>{const {health,...receipt}=containerReceipt(c);return receipt;};
function docker(args){
 const r=spawnSync('docker',args,{encoding:'utf8',windowsHide:true,timeout:60000,maxBuffer:8*1024**2});
 if(r.status!==0)fail('PUBLIC_HANDOVER_COMMAND_UNCERTAIN');return r.stdout;
}
export async function createPublicControlledHandover({barrier,lease,fence,profiles,composeFiles,schemaPlan=null,run=docker}){
 if(!barrier?.transfer||!lease?.append||!lease.assertHeld||!fence?.assertHeld||!fence.release||typeof run!=='function'||
  Object.keys(profiles??{}).sort().join(',')!==roles.join(',')||Object.keys(composeFiles??{}).sort().join(',')!==roles.join(','))fail('PUBLIC_HANDOVER_SCOPE_REQUIRED');
 // All profiles and complete model file receipts must be reviewed before the
 // old barrier is consumed. Their private contents never enter the journal.
 for(const role of roles){
  const p=profiles[role],file=composeFiles[role];verifyFileReceipt(file);
  if(p?.role!==role||!['unified','guarded-compat'].includes(p.mode)||!same(p.replacementComposeFiles,[file.path]))fail('PUBLIC_HANDOVER_PROFILE_REQUIRED');
 }
 profiles=structuredClone(profiles);composeFiles=structuredClone(composeFiles);
 if(schemaPlan!==null){
  schemaPlan=structuredClone(schemaPlan);
  if(Object.keys(schemaPlan).sort().join(',')!=='applicationImage,archiveSha256,schemaVersion,sourceProofSha256,targetProofSha256,unitIds'||schemaPlan.schemaVersion!=='agent-public-schema-handover-v1'||
   schemaPlan.applicationImage!==profiles.api.targetImage||!['sourceProofSha256','targetProofSha256','archiveSha256'].every(k=>/^[a-f0-9]{64}$/.test(schemaPlan[k]??''))||
   !Array.isArray(schemaPlan.unitIds)||schemaPlan.unitIds.length>1024||new Set(schemaPlan.unitIds).size!==schemaPlan.unitIds.length||schemaPlan.unitIds.some(id=>typeof id!=='string'||!/^common-\d{4}-[a-z0-9-]+$/.test(id)))fail('PUBLIC_HANDOVER_SCHEMA_PLAN_INVALID');
 }
 if(new Set(roles.map(r=>profiles[r].mode)).size!==1)fail('PUBLIC_HANDOVER_MODE_CONSISTENCY_REQUIRED');
 const scope=await barrier.transfer(),entries=new Map(scope.containers.map(c=>[c.Id,structuredClone(c)])),roleIds=new Map(scope.roles.map(r=>[r.role,r.id]));
 if(scope.roles.length!==4||[...roleIds.keys()].sort().join(',')!==roles.join(',')||scope.containers.length!==new Set(scope.containers.map(c=>c.Id)).size)fail('PUBLIC_HANDOVER_INVENTORY_REQUIRED');
 for(const role of roles){
  const c=entries.get(roleIds.get(role)),p=profiles[role];
  if(!c||c.State.Running||c.State.Paused||!same({...stable(c),running:true},(()=>{const {health,...r}=p.source;return r;})()))fail('PUBLIC_HANDOVER_SOURCE_CHANGED');
 }
 const sourceRoleContainers=new Map(roles.map(r=>[r,structuredClone(entries.get(roleIds.get(r)))]));
 const replaced=new Set(),started=new Set(),resumed=new Set();let phase='held',busy=false,schemaVerified=schemaPlan===null;
 async function check({skipId=null,newContainer=null}={}){
  lease.assertHeld();if(phase==='held')await fence.assertHeld();else if(phase!=='admitted')fail('PUBLIC_HANDOVER_REVIEW_REQUIRED');
  for(const file of [...scope.inputFiles,...Object.values(composeFiles)])verifyFileReceipt(file);
  const ids=(await run(['ps','-aq','--no-trunc'])).trim().split(/\s+/).filter(Boolean).sort(),wanted=[...entries.keys()].filter(id=>id!==skipId);
  if(newContainer)wanted.push(newContainer.Id);
  if(!same(ids,wanted.sort()))fail('PUBLIC_HANDOVER_INVENTORY_CHANGED');
  const current=JSON.parse(await run(['inspect',...ids]));
  if(!Array.isArray(current)||current.length!==ids.length||new Set(current.map(c=>c.Id)).size!==ids.length)fail('PUBLIC_HANDOVER_INVENTORY_INVALID');
  for(const c of current){
   if(newContainer&&c.Id===newContainer.Id){if(!same(stable(c),stable(newContainer)))fail('PUBLIC_HANDOVER_TARGET_CHANGED');}
   else if(!entries.has(c.Id)||!same(stable(c),stable(entries.get(c.Id))))fail('PUBLIC_HANDOVER_PROTECTED_STATE_CHANGED');
  }
  if(phase==='held')await fence.assertHeld();lease.assertHeld();return current;
 }
 async function action(fn){
  if(busy)fail('PUBLIC_HANDOVER_CONCURRENT_OPERATION_REFUSED');busy=true;
  try{if(!['held','admitted'].includes(phase))fail('PUBLIC_HANDOVER_NO_AUTOMATIC_RETRY');return await fn();}
  catch(error){phase='review';lease.review(/^[A-Z][A-Z0-9_]{0,99}$/.test(error.code??'')?error.code:'PUBLIC_HANDOVER_REVIEW_REQUIRED');throw error;}
  finally{busy=false;}
 }
 return Object.freeze({
  assertHeld:()=>action(async()=>{await check();return {held:true,admissionOpen:phase==='admitted'};}),
  prepareSchema:({execute,verifyBefore,verifyAfter})=>action(async()=>{
   if(phase!=='held'||!schemaPlan||schemaVerified||replaced.size!==4||started.size||[execute,verifyBefore,verifyAfter].some(fn=>typeof fn!=='function'))fail('PUBLIC_HANDOVER_SCHEMA_PHASE_INVALID');
   await check();const before=await verifyBefore();if(digest(before)!==schemaPlan.sourceProofSha256)fail('PUBLIC_HANDOVER_SCHEMA_SOURCE_CHANGED');await check();
   lease.append('SCHEMA_APPLY_INTENT',{bindingSha256:digest(schemaPlan)});
   // The trusted maintenance adapter executes only this pinned plan. A lost
   // reply poisons the host lease even if its database transaction committed.
   const result=await execute(structuredClone(schemaPlan));
   if(!same(result?.applied,schemaPlan.unitIds)||result.legacyHistoryWritten!==false||result.oldTasksRetried!==false)fail('PUBLIC_HANDOVER_SCHEMA_RECEIPT_INVALID');
   await check();const after=await verifyAfter();if(digest(after)!==schemaPlan.targetProofSha256)fail('PUBLIC_HANDOVER_SCHEMA_TARGET_MISMATCH');await check();
   lease.append('SCHEMA_APPLY_OBSERVED',{bindingSha256:digest({plan:schemaPlan,result,after})});schemaVerified=true;
   return {schemaVerified:true,applied:[...schemaPlan.unitIds],automaticRetry:false};
  }),
  recreate:role=>action(async()=>{
   if(phase!=='held'||!roles.includes(role)||replaced.has(role)||started.size)fail('PUBLIC_HANDOVER_RECREATE_PHASE_INVALID');
   await check();const source=sourceRoleContainers.get(role),reference=composeReference(source),file=composeFiles[role],profile=profiles[role];
   const args=['compose','--project-directory',reference.directory,'-p',reference.project,'-f',file.path,'up','--no-start','--force-recreate','--no-build','--pull','never','--no-deps',reference.service];
   lease.append('RECREATE_INTENT',{role,targetId:source.Id,bindingSha256:digest({profile,file,args})});
   await run(args);
   const rows=JSON.parse(await run(['inspect',profile.source.name]));if(rows.length!==1)fail('PUBLIC_HANDOVER_TARGET_REQUIRED');const target=rows[0];
   const receipt=assertPublicReplacementProfile({profile,container:target,running:false});
   if(target.RestartCount!==0||target.State.StartedAt!=='0001-01-01T00:00:00Z')fail('PUBLIC_HANDOVER_NEVER_STARTED_TARGET_REQUIRED');
   await check({skipId:source.Id,newContainer:target});entries.delete(source.Id);entries.set(target.Id,target);roleIds.set(role,target.Id);replaced.add(role);
   lease.append('RECREATE_OBSERVED',{role,targetId:target.Id,bindingSha256:digest(receipt)});return receipt;
  }),
  start:({role,verifyReady})=>action(async()=>{
   if(!schemaVerified)fail('PUBLIC_HANDOVER_SCHEMA_REQUIRED');
   if(!roles.includes(role)||typeof verifyReady!=='function'||replaced.size!==4||started.has(role)||
    (phase==='held'?role!=='executor':role!==['api','web','qq'].find(r=>!started.has(r))))fail('PUBLIC_HANDOVER_START_PHASE_INVALID');
   await check();const previous=entries.get(roleIds.get(role));if(previous.State.Running||previous.State.Paused)fail('PUBLIC_HANDOVER_STOPPED_TARGET_REQUIRED');
   lease.append('START_INTENT',{role,targetId:previous.Id});await run(['start',previous.Id]);
   const rows=JSON.parse(await run(['inspect',previous.Id]));if(rows.length!==1)fail('PUBLIC_HANDOVER_TARGET_REQUIRED');const target=rows[0];
   const receipt=assertPublicReplacementProfile({profile:profiles[role],container:target,running:true});
   if(target.RestartCount!==0||!Number.isFinite(Date.parse(target.State.StartedAt))||Date.parse(target.State.StartedAt)<=0)fail('PUBLIC_HANDOVER_FRESH_PROCESS_REQUIRED');
   await check({skipId:previous.Id,newContainer:target});
   const readiness=await verifyReady({role,container:structuredClone(target)});
   if(readiness?.ready!==true||readiness.targetId!==target.Id)fail('PUBLIC_HANDOVER_READINESS_REQUIRED');
   await check({skipId:previous.Id,newContainer:target});entries.set(target.Id,target);started.add(role);
   lease.append('START_OBSERVED',{role,targetId:target.Id,bindingSha256:digest(receipt)});return receipt;
  }),
  openAdmission:({verifyPreserved})=>action(async()=>{
   if(phase!=='held'||replaced.size!==4||!same([...started],['executor'])||typeof verifyPreserved!=='function')fail('PUBLIC_HANDOVER_COMMIT_PHASE_INVALID');
   await check();const proof=await verifyPreserved();if(proof?.preserved!==true)fail('PUBLIC_HANDOVER_PRESERVATION_REQUIRED');await check();
   lease.append('ADMISSION_RELEASE_INTENT',{bindingSha256:digest(proof)});
   await fence.release();
   // Only this acknowledged path opens subsequent producer starts. A lost
   // release reply poisons the host lease even if PostgreSQL released locks.
   lease.append('ADMISSION_RELEASE_OBSERVED');phase='admitted';
   return {admissionOpen:true,consumerStartedBeforeProducers:true};
  }),
  resumeRetained:({verifyPreserved})=>action(async()=>{
   if(phase!=='admitted'||started.size!==4||typeof verifyPreserved!=='function'||resumed.size)fail('PUBLIC_HANDOVER_RESUME_PHASE_INVALID');
   await check();const proof=await verifyPreserved();if(proof?.preserved!==true)fail('PUBLIC_HANDOVER_PRESERVATION_REQUIRED');await check();
   for(const id of scope.retainedWriterIds){
    const previous=entries.get(id);if(!previous?.State.Running||!previous.State.Paused)fail('PUBLIC_HANDOVER_PAUSED_WRITER_REQUIRED');
    lease.append('UNPAUSE_INTENT',{role:'retained-writer',targetId:id});await run(['unpause',id]);
    const rows=JSON.parse(await run(['inspect',id]));if(rows.length!==1)fail('PUBLIC_HANDOVER_RETAINED_WRITER_CHANGED');const target=rows[0],expected=structuredClone(previous);expected.State.Paused=false;
    if(!same(stable(target),stable(expected)))fail('PUBLIC_HANDOVER_RETAINED_WRITER_CHANGED');
    await check({skipId:id,newContainer:target});entries.set(id,target);resumed.add(id);lease.append('UNPAUSE_OBSERVED',{role:'retained-writer',targetId:id});
   }
   return {retainedWritersResumed:resumed.size};
  }),
  finish:({verifyFinal})=>action(async()=>{
   if(phase!=='admitted'||started.size!==4||resumed.size!==scope.retainedWriterIds.length||typeof verifyFinal!=='function')fail('PUBLIC_HANDOVER_FINISH_PHASE_INVALID');
   await check();const proof=await verifyFinal();if(proof?.accepted!==true)fail('PUBLIC_HANDOVER_FINAL_PROOF_REQUIRED');await check();
   lease.append('HANDOVER_COMPLETE',{bindingSha256:digest(proof)});const journal=lease.finish();phase='finished';
   return {completed:true,journal,automaticRollback:false,oldTasksRetried:false,readyToDeploy:false};
  }),
  get phase(){return phase;},
 });
}
