// A new private, execution-locked plan. Preparation reads the original
// databases and creates only mountless, networkless cold-probe containers.
// There is deliberately no apply/retry/restore command in this module.
import fs from 'node:fs';import path from 'node:path';import {pathToFileURL} from 'node:url';
import {canonical,digest,fileReceipt,verifyFileReceipt,decodeComposeConfig} from './agent-public-release-common.mjs';
import {reviewComposeEnvironment} from './agent-public-release-review.mjs';
import {loadPublicReleaseDriver} from './agent-public-release-driver.mjs';
import {openPublicReleaseConnections} from './agent-public-release-connections.mjs';
import {inspectPublicReleasePreflight} from './agent-public-release-preflight.mjs';
import {createPublicReplacementProfile,materializeReplacementCompose,publicReplacementEnvironment} from './agent-public-replacement-profile.mjs';
import {createPublicReleaseProbes,releaseProbeDocker,inspectPublicReleaseInventory,assertPublicReleaseInventory,publicReleaseSourceInventory} from './agent-public-release-probe.mjs';
import {publicReleaseQQConfigReference} from './agent-public-release-references.mjs';
const fail=code=>{throw Object.assign(Error(code),{code});};
const root=path.resolve(import.meta.dirname,'..'),roles=['api','executor','qq','web'];
const tools=['agent-public-release-plan.mjs','agent-public-release-probe.mjs','agent-public-release-review.mjs','agent-public-release-common.mjs','agent-public-release-driver.mjs','agent-public-release-connections.mjs','agent-public-release-preflight.mjs','agent-public-release-data-state.mjs','agent-public-replacement-profile.mjs','agent-public-host-barrier.mjs','agent-public-controlled-handover.mjs','agent-public-database-window.mjs','agent-public-versioned-backup.mjs','agent-public-release-execute.mjs','agent-public-release-readiness.mjs','agent-public-release-references.mjs'];
function regular(file,limit=32*1024**2){const resolved=path.resolve(file),s=fs.lstatSync(resolved);if(fs.realpathSync(resolved)!==resolved||!s.isFile()||s.isSymbolicLink()||s.nlink!==1||s.size>limit)fail('PUBLIC_RELEASE_PLAN_INPUT_INVALID');return resolved;}
function writePrivate(file,value){const fd=fs.openSync(file,'wx',0o600);try{fs.writeFileSync(fd,JSON.stringify(value,null,2)+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}return fileReceipt(file);}
function privateDirectory(directory){const resolved=path.resolve(directory),parent=fs.realpathSync(path.dirname(resolved));if(parent!==path.dirname(resolved)||fs.existsSync(resolved))fail('PUBLIC_RELEASE_PLAN_NEW_PRIVATE_DIRECTORY_REQUIRED');return resolved;}
export function readPublicReleasePlan({directory,approvalSha256,now=Date.now()}){
 if(!/^[a-f0-9]{64}$/.test(approvalSha256??''))fail('PUBLIC_RELEASE_PLAN_APPROVAL_REQUIRED');
 const dir=path.resolve(directory);if(fs.realpathSync(dir)!==dir||!fs.lstatSync(dir).isDirectory()||fs.lstatSync(dir).isSymbolicLink())fail('PUBLIC_RELEASE_PLAN_DIRECTORY_CHANGED');
 const file=regular(path.join(dir,'plan.private.json')),state=JSON.parse(fs.readFileSync(file));
 if(fileReceipt(file).sha256!==approvalSha256||state.schemaVersion!=='agent-public-release-plan-v1'||state.executionLocked!==true||state.executionAuthorized!==false||!['unified','guarded-compat'].includes(state.mode)||state.directory!==dir||state.preflight?.clear!==true||state.preflight.executionAuthorized!==false||state.preflight.writerBarrierRequired!==true||state.productionExecutionAdapterComplete!==false)fail('PUBLIC_RELEASE_PLAN_INVALID');
 const at=Date.parse(state.createdAt),expires=Date.parse(state.expiresAt);if(!Number.isFinite(now)||!Number.isFinite(at)||!Number.isFinite(expires)||expires-at!==900000||at>now||expires<now)fail('PUBLIC_RELEASE_PLAN_EXPIRED');
 for(const r of state.inputFiles)verifyFileReceipt(r);for(const r of Object.values(state.composeFiles))verifyFileReceipt(r);
 if(Object.keys(state.profiles??{}).sort().join(',')!=='api,executor,qq,web'||Object.keys(state.composeFiles??{}).sort().join(',')!=='api,executor,qq,web')fail('PUBLIC_RELEASE_PLAN_SCOPE_CHANGED');
 for(const role of roles)if(state.profiles[role].role!==role||state.profiles[role].mode!==state.mode||canonical(state.profiles[role].replacementComposeFiles)!==canonical([state.composeFiles[role].path])||path.dirname(state.composeFiles[role].path)!==dir)fail('PUBLIC_RELEASE_PLAN_PROFILE_CHANGED');
 return state;
}
export async function preparePublicReleasePlan({reviewDirectory,driverManifest,directory,mode,transport='daemon-network',lookAheadSeconds=900,run=releaseProbeDocker}){
 if(Number(process.versions.node.split('.')[0])!==22||!['unified','guarded-compat'].includes(mode)||!['daemon-network','loopback-published'].includes(transport)||!Number.isSafeInteger(lookAheadSeconds)||lookAheadSeconds<60||lookAheadSeconds>3600)fail('PUBLIC_RELEASE_PLAN_ARGUMENTS_REQUIRED');
 const out=privateDirectory(directory),reviewFile=regular(path.join(path.resolve(reviewDirectory),'state.private.json')),review=JSON.parse(fs.readFileSync(reviewFile));
 const inventory=()=>inspectPublicReleaseInventory(run),containers=inventory();assertPublicReleaseInventory(review,containers);
 const driver=loadPublicReleaseDriver(driverManifest),receipts=new Map(),add=r=>{verifyFileReceipt(r);receipts.set(r.path,r);};
 for(const r of [fileReceipt(reviewFile),fileReceipt(process.execPath),...review.inputFiles,...review.oldLocks,...driver.receipts,...tools.map(p=>fileReceipt(path.join(root,'scripts',p)))])add(r);
 for(const relative of Object.keys(publicReleaseSourceInventory(root)))add(fileReceipt(path.join(root,...relative.split('/'))));
 const find=role=>containers.find(c=>c.Id===review.roles.find(r=>r.role===role)?.original.id),context=reviewComposeEnvironment(find('web'),find('api'));
 const qqCommand=find('qq').Config.Cmd??[],originalQQConfig=qqCommand[0]==='node'&&qqCommand[1]==='apps/qq-channel/src/cli.mjs'?publicReleaseQQConfigReference(find('qq')):null;if(originalQQConfig)add(originalQQConfig.file);
 const probe=createPublicReleaseProbes({run}),sourceProof=probe.applicationSources(review.roles.find(r=>r.role==='api').targetImage,root),planned={},profiles={},files={};
 let connections;
 try{
  connections=await openPublicReleaseConnections({review,containers,driver,transport});
  const preflight=await inspectPublicReleasePreflight({api:connections.api,qq:connections.qq,Query:driver.Query,root,lookAheadSeconds});
  if(!preflight.clear)fail('PUBLIC_RELEASE_PLAN_ACTIVE_OR_UNCERTAIN_WORK');
  for(const role of roles){
   const entry=review.roles.find(r=>r.role===role),source=find(role),compose=entry.compose;
   const model=JSON.parse(run([...compose.args,'config','--format','json'],{cwd:compose.directory,env:context})),effective=decodeComposeConfig(model),service=effective.services?.[compose.service];
   if(!service)fail('PUBLIC_RELEASE_PLAN_SOURCE_SERVICE_MISSING');
   const sourceImage=JSON.parse(run(['image','inspect',source.Image]))[0],targetImage=JSON.parse(run(['image','inspect',entry.targetImage]))[0];
   if(sourceImage?.Id!==source.Image||targetImage?.Id!==entry.targetImage||canonical(publicReplacementEnvironment({role,source,sourceImage,targetImage,serviceEnvironment:service.environment??{}}))!==canonical(entry.plannedTargetEnvironment))fail('PUBLIC_RELEASE_PLAN_TARGET_ENVIRONMENT_CHANGED');
   const user=source.Config.User??'',groupAdd=source.HostConfig.GroupAdd??[],identity={sourceImage:source.Image,targetImage:targetImage.Id,user,groupAdd,source:probe.identity(source.Image,user,groupAdd),target:probe.identity(targetImage.Id,user,groupAdd)},file=path.join(out,role+'.compose.private.json');
   profiles[role]=createPublicReplacementProfile({role,mode,source,sourceImage,targetImage,serviceEnvironment:service.environment??{},serviceLabels:service.labels??{},identity,replacementComposeFiles:[file]});
   planned[role]={model:materializeReplacementCompose({model,profiles:{[compose.service]:profiles[role]}}),file,identity};
  }
  assertPublicReleaseInventory(review,inventory());for(const r of receipts.values())verifyFileReceipt(r);
  fs.mkdirSync(out,{mode:0o700});
  for(const role of roles)files[role]=writePrivate(planned[role].file,planned[role].model);
  const createdAt=new Date().toISOString(),state={schemaVersion:'agent-public-release-plan-v1',directory:out,createdAt,expiresAt:new Date(Date.parse(createdAt)+900000).toISOString(),mode,transport,executionLocked:true,executionAuthorized:false,
   review,reviewSha256:fileReceipt(reviewFile).sha256,preflight,sourceProof,profiles,composeFiles:files,originalQQConfig,coldIdentity:Object.fromEntries(roles.map(r=>[r,planned[r].identity])),inputFiles:[...receipts.values()],
   sequence:['revalidate-plan-and-inventory','acquire-host-lease','acquire-both-database-fences','revalidate-work-window','stop-four-roles-and-pause-retained-writers','prove-database-quiescence','recapture-pinned-data-and-schema','create-fresh-versioned-two-database-backups','recreate-four-never-started-targets','apply-exact-schema-plan-once','verify-schema-and-retained-data','start-and-verify-consumer','acknowledge-admission-release','start-and-verify-api-web-qq','verify-preservation-and-resume-retained-writers','complete-host-journal'],
   sourceWrites:false,permissionsModified:false,servicesRestarted:false,oldTasksRetried:false,automaticRetry:false,automaticRollback:false,productionExecutionAdapterComplete:false};
  assertPublicReleaseInventory(review,inventory());for(const r of receipts.values())verifyFileReceipt(r);
  const receipt=writePrivate(path.join(out,'plan.private.json'),state);
  // A digest is an exact review reference, never implicit approval to execute.
  return {result:'PUBLIC_RELEASE_PRIVATE_PLAN_PREPARED',directory:out,approvalSha256:receipt.sha256,expiresAt:state.expiresAt,mode,roles,privateFilesMustNotBeShared:true,executionLocked:true,executionAuthorized:false,coldIdentityMatched:true,imageSourcesMatched:true,databaseWindowClear:true,servicesRestarted:false,oldTasksRetried:false,productionExecutionAdapterComplete:false};
 }finally{await connections?.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
 try{const [command,reviewDirectory,driverManifest,directory,mode,transport='daemon-network']=process.argv.slice(2);if(command!=='prepare'||process.argv.length<7||process.argv.length>8)fail('PUBLIC_RELEASE_PLAN_ARGUMENTS_REQUIRED');console.log(JSON.stringify(await preparePublicReleasePlan({reviewDirectory,driverManifest,directory,mode,transport})));}
 catch(e){console.error(JSON.stringify({result:'PUBLIC_RELEASE_PLAN_STOPPED',code:/^[A-Z0-9_]+$/.test(e.code??'')?e.code:'PUBLIC_RELEASE_PLAN_FAILED',servicesRestarted:false,oldTasksRetried:false,automaticRetry:false}));process.exitCode=1;}
}
