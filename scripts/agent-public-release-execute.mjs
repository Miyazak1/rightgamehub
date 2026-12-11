// Explicit one-shot execution of an exact, fresh private plan. Not registered
// as a model tool. No automatic retry, source task replay or database restore.
import fs from 'node:fs';import path from 'node:path';import {spawnSync} from 'node:child_process';import {pathToFileURL} from 'node:url';
import {readPublicReleasePlan} from './agent-public-release-plan.mjs';
import {loadPublicReleaseDriver} from './agent-public-release-driver.mjs';
import {openPublicReleaseConnections,releaseConnectionOptions} from './agent-public-release-connections.mjs';
import {inspectPublicReleasePreflight,inspectReleaseSchema} from './agent-public-release-preflight.mjs';
import {captureReleaseDataState,assertReleaseDataUnchanged} from './agent-public-release-data-state.mjs';
import {acquireHostReleaseLease,createHostWriterBarrier} from './agent-public-host-barrier.mjs';
import {createPublicControlledHandover} from './agent-public-controlled-handover.mjs';
import {inspectPublicationDatabaseWindow} from './agent-public-database-window.mjs';
import {createVersionedPublicBackup,verifyVersionedPublicBackup} from './agent-public-versioned-backup.mjs';
import {acquirePublicReleaseFence} from '../shared/publication-fence.mjs';
import {createPublicMigrationService} from '../apps/api/src/agent-public-migrations.mjs';
import {commonLineagePrefixSha} from '../apps/api/src/agent-common-restore-identity.mjs';
import {assertPublicReleaseProcessCommands,verifyPublicReleaseRoleReady} from './agent-public-release-readiness.mjs';
import {inspectPublicReleaseInventory,assertPublicReleaseInventory} from './agent-public-release-probe.mjs';
import {publicReleaseQQConfigReference} from './agent-public-release-references.mjs';
import {canonical,digest,fileReceipt,verifyFileReceipt} from './agent-public-release-common.mjs';
const root=path.resolve(import.meta.dirname,'..'),fail=code=>{throw Object.assign(Error(code),{code});},safeCode=e=>/^[A-Z][A-Z0-9_]{0,99}$/.test(e?.code??'')?e.code:'PUBLIC_RELEASE_EXECUTION_REVIEW_REQUIRED';
export function publicReleaseExecutionDocker(args,{input,raw=false,cwd,env}={}){
 const r=spawnSync('docker',args,{cwd,env,input,encoding:raw?null:'utf8',windowsHide:true,timeout:120000,maxBuffer:8*1024**2});if(r.status!==0||r.error||r.signal)fail('PUBLIC_RELEASE_EXECUTION_COMMAND_UNCERTAIN');return raw?r.stdout:r.stdout.trim();
}
function record(file,value){const fd=fs.openSync(file,'wx',0o600);try{fs.writeFileSync(fd,JSON.stringify(value,null,2)+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}return fileReceipt(file);}
async function lineage(pool){
 const client=await pool.connect(),frame={};let transaction=false,destroy=false;
 try{await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');transaction=true;await client.query("SET LOCAL statement_timeout='10s'");
  for(const [key,name,order,limit]of [['executions','schema_stream_executions','ordinal',1114],['observations','schema_stream_observations','checked_at,id',1024],['transitions','schema_stream_transitions','revision',32],['bindings','schema_stream_restore_bindings','binding_ordinal',256]]){const present=(await client.query('SELECT to_regclass($1) IS NOT NULL AS present',['public.'+name])).rows[0]?.present;frame[key]=present?(await client.query('SELECT * FROM public.'+name+' ORDER BY '+order+' LIMIT '+(limit+1))).rows:[];if(frame[key].length>limit)fail('PUBLIC_RELEASE_LINEAGE_LIMIT');}
  await client.query('ROLLBACK');transaction=false;return frame;
 }finally{if(transaction)await client.query('ROLLBACK').catch(()=>{destroy=true;});client.release(destroy);}
}
export async function executePublicReleasePlan({directory,approvalSha256,driverManifest,run=publicReleaseExecutionDocker}){
 const plan=readPublicReleasePlan({directory,approvalSha256}),processScope=assertPublicReleaseProcessCommands(plan),driver=loadPublicReleaseDriver(driverManifest),review=plan.review;
 // An older plan does not implicitly approve a newly written execution tool.
 for(const file of [fileReceipt(import.meta.filename),fileReceipt(path.join(import.meta.dirname,'agent-public-release-readiness.mjs')),fileReceipt(path.join(import.meta.dirname,'agent-public-release-references.mjs')),...driver.receipts])if(!plan.inputFiles.some(r=>canonical(r)===canonical(file)))fail('PUBLIC_RELEASE_EXECUTION_TOOL_NOT_PINNED');
 const inventory=()=>inspectPublicReleaseInventory(run),containers=inventory();assertPublicReleaseInventory(review,containers);
 const qqSource=containers.find(c=>c.Id===review.roles.find(r=>r.role==='qq').original.id),qqConfig=publicReleaseQQConfigReference(qqSource);
 if(!plan.originalQQConfig||plan.originalQQConfig.target!==processScope.qqConfigPath||canonical(qqConfig)!==canonical(plan.originalQQConfig)||!plan.inputFiles.some(r=>canonical(r)===canonical(qqConfig.file)))fail('PUBLIC_RELEASE_ORIGINAL_QQ_CONFIG_NOT_PINNED');
 const writeOptions=releaseConnectionOptions({role:'api',review,containers,driver,transport:plan.transport}),stateFile=fileReceipt(path.join(plan.directory,'plan.private.json'));
 if(stateFile.sha256!==approvalSha256)fail('PUBLIC_RELEASE_PLAN_APPROVAL_CHANGED');
 let connections,fence,lease,controller,migrationPool;const roleReceipts=[],readinessReceipts=[];let phase='preflight';
 try{
  connections=await openPublicReleaseConnections({review,containers,driver,transport:plan.transport});
  const inspect=()=>inspectPublicReleasePreflight({api:connections.api,qq:connections.qq,Query:driver.Query,root,lookAheadSeconds:plan.preflight.lookAheadSeconds});
  const fresh=await inspect();if(!fresh.clear||fresh.bindingSha256!==plan.preflight.bindingSha256)fail('PUBLIC_RELEASE_APPROVED_BASELINE_CHANGED');
  // Fixed source channel data, not an arbitrary SQL or caller-supplied policy.
  const rows=(await connections.qq.pool.query('SELECT channel_id,revision,login_revision,policy FROM mooyu_qq.control_settings ORDER BY channel_id LIMIT 2')).rows;
  if(rows.length!==1||rows[0].channel_id!==qqConfig.channelId)fail('PUBLIC_RELEASE_SINGLE_CHANNEL_BINDING_REQUIRED');
  const qqExpected={botId:rows[0].channel_id.split(':')[0],revision:rows[0].revision,loginRevision:rows[0].login_revision,settings:rows[0].policy};
  readPublicReleasePlan({directory,approvalSha256});assertPublicReleaseInventory(review,inventory());
  lease=acquireHostReleaseLease({lockDirectory:path.join(plan.directory,'execution.lock'),recordDirectory:path.join(plan.directory,'execution'),bindingSha256:approvalSha256});phase='fenced';
  fence=await acquirePublicReleaseFence({apiPool:connections.api.pool,qqPool:connections.qq.pool});
  const afterFence=await inspect();if(!afterFence.clear||afterFence.bindingSha256!==fresh.bindingSha256)fail('PUBLIC_RELEASE_WORK_CHANGED_BEFORE_BARRIER');
  const retainedIds=new Set(review.retainedWriters.map(r=>r.id)),protectedContainers=review.protectedContainers.filter(r=>!retainedIds.has(r.id)),inputFiles=[...plan.inputFiles,...Object.values(plan.composeFiles),stateFile];
  const barrier=createHostWriterBarrier({roles:review.roles,retainedWriters:review.retainedWriters,protectedContainers,inputFiles,lease,fence,run});
  await barrier.establish();phase='writers-stopped';
  const quiet=()=>inspectPublicationDatabaseWindow({api:connections.api,qq:connections.qq,fence});if(!(await quiet()).clear)fail('PUBLIC_RELEASE_QUIESCENCE_REQUIRED');
  const baseline=await inspect();if(!baseline.clear||baseline.bindingSha256!==afterFence.bindingSha256)fail('PUBLIC_RELEASE_BASELINE_CHANGED_DURING_DRAIN');
  const oldFrame=await lineage(connections.api.pool),prefix=Object.fromEntries(Object.entries(oldFrame).map(([k,v])=>[k,v.length])),oldLineage=commonLineagePrefixSha(oldFrame,prefix);
  const backup=await createVersionedPublicBackup({sources:connections.sources,directory:path.join(lease.record,'backups'),fence,barrier,assertQuiet:quiet,lease,readDocker:run});verifyVersionedPublicBackup(backup);phase='backed-up';
  record(path.join(lease.record,'baseline.private.json'),{data:baseline.data,schema:baseline.schema,expectedSchema:baseline.expectedSchema,prefix,lineageSha256:oldLineage,backup});
  const verifyData=async()=>{for(const r of inputFiles)verifyFileReceipt(r);verifyVersionedPublicBackup(backup);
   for(const role of ['api','qq'])assertReleaseDataUnchanged(baseline.data[role],await captureReleaseDataState({...connections[role],role,Query:driver.Query}));
   if(commonLineagePrefixSha(await lineage(connections.api.pool),prefix)!==oldLineage)fail('PUBLIC_RELEASE_ORIGINAL_LINEAGE_CHANGED');return {preserved:true,oldLocksRetained:true,oldTasksRetried:false};};
  const schemaEvidence=async()=>{await verifyData();return inspectReleaseSchema({pool:connections.api.pool,root});};
  const schemaPlan={schemaVersion:'agent-public-schema-handover-v1',applicationImage:plan.profiles.api.targetImage,archiveSha256:backup.receiptSha256,sourceProofSha256:digest(baseline.schema),targetProofSha256:digest(baseline.expectedSchema),unitIds:baseline.unitIds};
  controller=await createPublicControlledHandover({barrier,lease,fence,profiles:plan.profiles,composeFiles:plan.composeFiles,schemaPlan,run});
  for(const role of ['executor','api','web','qq'])await controller.recreate(role);phase='targets-created';
  await controller.prepareSchema({verifyBefore:schemaEvidence,verifyAfter:schemaEvidence,execute:async fixed=>{
   if(canonical(fixed)!==canonical(schemaPlan))fail('PUBLIC_RELEASE_SCHEMA_PLAN_CHANGED');verifyVersionedPublicBackup(backup);await fence.assertHeld();
   // The source of this fixed migration service was compared with the target
   // image and is pinned in the approved plan. No application startup runs.
   migrationPool=new driver.Pool({...writeOptions.options,max:1,options:writeOptions.options.options+' -c default_transaction_read_only=off',application_name:'agent-public-release-fixed-migration'});
   try{const row=(await migrationPool.query("SELECT current_database() database,current_user username,host(inet_server_addr()) address,inet_server_port() port,current_setting('default_transaction_read_only') readonly")).rows[0];if(row?.database!==writeOptions.identity.database||row.username!==writeOptions.identity.user||row.address?.replace(/^::ffff:/,'')!==writeOptions.identity.serverAddress.replace(/^::ffff:/,'')||row.port!==writeOptions.identity.serverPort||row.readonly!=='off')fail('PUBLIC_RELEASE_MIGRATION_IDENTITY_CHANGED');return await createPublicMigrationService({pool:migrationPool,root}).apply();}
   finally{await migrationPool.end();migrationPool=null;}
  }});phase='schema-verified';
  const start=async role=>{const r=await controller.start({role,verifyReady:async args=>{const proof=await verifyPublicReleaseRoleReady({...args,plan,run,qqExpected});readinessReceipts.push(proof);return proof;}});roleReceipts.push(r);};
  await start('executor');await controller.openAdmission({verifyPreserved:verifyData});phase='admitted';
  for(const role of ['api','web','qq'])await start(role);
  await controller.resumeRetained({verifyPreserved:verifyData});
  const completion=await controller.finish({verifyFinal:async()=>{await verifyData();const schema=await inspectReleaseSchema({pool:connections.api.pool,root});if(canonical(schema)!==canonical(baseline.expectedSchema))fail('PUBLIC_RELEASE_FINAL_SCHEMA_CHANGED');return {accepted:true,allRolesReady:true,originalDataAndLineagePreserved:true};}});phase='completed';
  const result={result:'PUBLIC_RELEASE_EXECUTION_COMPLETED',planSha256:approvalSha256,mode:plan.mode,roles:roleReceipts,readiness:readinessReceipts,journal:completion.journal,schemaUnitsApplied:baseline.unitIds,originalDataAndLineagePreserved:true,originalQQConfigPinned:true,protectedContainersUnchanged:true,oldLocksRetained:true,oldTasksRetried:false,modelsInvoked:false,messagesSent:false,loginRequested:false,automaticRollback:false,longTermStabilityProven:false};
  record(path.join(lease.record,'completion.private.json'),result);return result;
 }catch(e){const code=safeCode(e);if(lease){try{lease.review(code);}catch{}try{record(path.join(lease.record,'review-required.private.json'),{result:'PUBLIC_RELEASE_EXECUTION_REVIEW_REQUIRED',code,phase,planSha256:approvalSha256,automaticRetry:false,automaticRollback:false,oldTasksRetried:false,existingBackupsRetained:true});}catch{}}
  throw Object.assign(Error(code),{code,phase,manualReviewRequired:!!lease,executionRecord:lease?.record??null});
 }finally{
  // Close our sessions; this neither resumes writers nor erases the retained
  // host lease/journal after an uncertain operation.
  await migrationPool?.end().catch(()=>{});await fence?.release().catch(()=>{});await connections?.close().catch(()=>{});if(phase!=='completed')lease?.abandon();
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
 try{const [command,directory,approvalSha256,driverManifest]=process.argv.slice(2);if(command!=='apply'||process.argv.length!==6)fail('PUBLIC_RELEASE_EXPLICIT_APPLY_ARGUMENTS_REQUIRED');console.log(JSON.stringify(await executePublicReleasePlan({directory,approvalSha256,driverManifest})));}
 catch(e){console.error(JSON.stringify({result:'PUBLIC_RELEASE_EXECUTION_STOPPED',code:safeCode(e),phase:e.phase??'validation',manualReviewRequired:e.manualReviewRequired??false,record:e.executionRecord??null,automaticRetry:false,automaticRollback:false,oldTasksRetried:false}));process.exitCode=1;}
}
