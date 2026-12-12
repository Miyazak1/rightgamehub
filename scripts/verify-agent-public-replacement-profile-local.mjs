// Actual recreation of fresh labelled Compose fixtures only. App processes are
// no-work fixtures; this does not execute an application/production cutover.
import fs from 'node:fs';import path from 'node:path';import {spawnSync} from 'node:child_process';import {randomBytes} from 'node:crypto';
import {canonical,containerReceipt,digest,fileReceipt,decodeComposeConfig} from './agent-public-release-common.mjs';
import {createPublicReplacementProfile,assertPublicReplacementProfile,materializeReplacementCompose} from './agent-public-replacement-profile.mjs';
const [sourceDirectory,targetDirectory,out]=process.argv.slice(2).map(p=>path.resolve(p));
if(process.argv.length!==5||!/^E:\\CodexData\\build\\Right\\/.test(out)||fs.existsSync(out))throw Error('FRESH_REPLACEMENT_PROFILE_FIXTURE_REQUIRED');
const sourceBuild=JSON.parse(fs.readFileSync(path.join(sourceDirectory,'images.json'))),targetBuild=JSON.parse(fs.readFileSync(path.join(targetDirectory,'images.json')));
if([sourceBuild,targetBuild].some(b=>b.result!=='DEFAULT_PUBLIC_DOCKER_IMAGES_BUILT_PENDING_ACCEPTANCE'))throw Error('PINNED_ORDINARY_IMAGES_REQUIRED');
const owner='public-profile-'+randomBytes(7).toString('hex'),label='codex.public-profile.acceptance',createdVolumes=[],records=[];
const run=(args,input)=>{const r=spawnSync('docker',args,{input,encoding:'utf8',windowsHide:true,timeout:60000,maxBuffer:8*1024**2});if(r.status!==0)throw Object.assign(Error('PUBLIC_PROFILE_FIXTURE_CONTROL_FAILED'),{code:'PUBLIC_PROFILE_FIXTURE_CONTROL_FAILED'});return r.stdout.trim();};
const inventory=()=>{const ids=run(['ps','-aq']).split(/\s+/).filter(Boolean);return ids.length?JSON.parse(run(['inspect',...ids])).map(c=>({id:c.Id,running:c.State.Running,paused:c.State.Paused,startedAt:c.State.StartedAt,restarts:c.RestartCount})).sort((a,b)=>a.id.localeCompare(b.id)):[];};
const before=inventory(),inspect=name=>JSON.parse(run(['inspect',name]))[0];fs.mkdirSync(out,{recursive:true});let failure,networkCreated=false;
fs.writeFileSync(path.join(out,'inventory-before.json'),JSON.stringify(before,null,2)+'\n',{mode:0o600,flag:'wx'});
const roles=['api','executor','qq','web'],names=Object.fromEntries([...roles,'peer'].map(role=>[role,owner+'-'+role])),originalFile=path.join(out,'original.private.json');
const caddyFile=path.join(out,'fixture.Caddyfile'),secretFile=path.join(out,'fixture.reference'),secret=randomBytes(24).toString('hex');
// Public fixture configuration contains no secret and must be readable by the
// cap-drop-all Caddy process across the Windows bind mount's mapped owner.
fs.writeFileSync(caddyFile,'{\n admin off\n auto_https off\n}\n:8080 {\n respond "retained profile fixture"\n}\n',{mode:0o644});fs.writeFileSync(secretFile,secret,{mode:0o600});
const encoded=value=>typeof value==='string'?value.replaceAll('$',()=> '$$'):Array.isArray(value)?value.map(encoded):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([k,v])=>[k,encoded(v)])):value;
const command=['node','-e',"process.on('SIGTERM',()=>process.exit(0));/* literal $EXISTING_LITERAL */setInterval(()=>{},1000)"];
const daemonBindings=new Map(),bind=(source,target)=>({type:'bind',source:daemonBindings.get(source)??source,target,read_only:true}),base=role=>({image:sourceBuild.images[role==='executor'?'api':role].id,container_name:names[role],command,environment:{NODE_ENV:'test',EXISTING_LITERAL:'fixture$VALUE${NOT_AN_INPUT}',EXISTING_BUDGET:'7',EXISTING_REFERENCE:secret},
 labels:{[label]:owner,'retained.user-label':'literal$VALUE'},depends_on:{peer:{condition:'service_started'}},networks:{fixture:{aliases:['retained-'+role]}},restart:'no',read_only:true,mem_limit:role==='web'?'128m':'96m',cpus:0.5,pids_limit:64,security_opt:['no-new-privileges:true'],cap_drop:['ALL'],
 logging:{driver:'json-file',options:{'max-size':'1m','max-file':'2'}},ulimits:{nofile:{soft:2048,hard:2048}},volumes:[{type:'volume',source:'data_'+role,target:'/data'},bind(secretFile,'/run/fixture-reference')],tmpfs:['/tmp:rw,size=16m']});
const composeBase=['compose','--project-directory',out,'-p',owner],identityCache=new Map();
const identity=(image,user,groupAdd=[])=>{const key=image+'\0'+user+'\0'+JSON.stringify(groupAdd);if(!identityCache.has(key)){const lines=run(['run','--rm','--pull','never','--label',label+'='+owner,'--network','none','--read-only','--user='+String(user||'0'),...groupAdd.map(value=>'--group-add='+String(value)),'--entrypoint','/bin/sh',image,'-c','id -u; id -g; id -G']).split(/\r?\n/),values=lines.slice(0,2).map(Number),groups=[...new Set((lines[2]??'').trim().split(/\s+/).map(Number))].sort((a,b)=>a-b);if(lines.length!==3||values.length!==2||[...values,...groups].some(n=>!Number.isSafeInteger(n)||n<0))throw Error('ACTUAL_UID_GID_REQUIRED');identityCache.set(key,{uid:values[0],gid:values[1],groups});}return identityCache.get(key);};
try{
 // Exercise Linux daemon-side bind identity, as used by the deployment host.
 // Desktop drive aliases are intentionally outside this proof: no inferred
 // Windows/Linux equivalence is accepted by the production validator.
 const bindingVolume=owner+'-binding-files';run(['volume','create','--label',label+'='+owner,bindingVolume]);createdVolumes.push(bindingVolume);
 const bindingMount=JSON.parse(run(['volume','inspect',bindingVolume]))[0].Mountpoint;
 if(!path.posix.isAbsolute(bindingMount))throw Error('DAEMON_FIXTURE_BIND_IDENTITY_REQUIRED');
 run(['run','--rm','-i','--pull','never','--label',label+'='+owner,'--network','none','--read-only','--memory','64m','--user','0',
  '--mount','type=volume,source='+bindingVolume+',target=/fixtures','--entrypoint','node',sourceBuild.nodeBase,'-e',
  "const fs=require('fs'),v=JSON.parse(fs.readFileSync(0,'utf8'));fs.writeFileSync('/fixtures/reference',v.reference,{mode:0o600});fs.writeFileSync('/fixtures/Caddyfile',v.config,{mode:0o644});"],
  JSON.stringify({reference:secret,config:fs.readFileSync(caddyFile,'utf8')}));
 daemonBindings.set(secretFile,path.posix.join(bindingMount,'reference'));daemonBindings.set(caddyFile,path.posix.join(bindingMount,'Caddyfile'));
 const ids=run(['network','ls','-q']).split(/\s+/).filter(Boolean),used=JSON.parse(run(['network','inspect',...ids])).flatMap(n=>n.IPAM?.Config??[]).map(c=>c.Subnet),subnet=Array.from({length:10},(_,i)=>'10.253.'+(243+i)+'.0/28').find(x=>!used.includes(x));if(!subnet)throw Error('NEW_PROFILE_NETWORK_REQUIRED');
 run(['network','create','--subnet',subnet,'--opt','com.docker.network.bridge.enable_ip_masquerade=false','--label',label+'='+owner,owner+'-network']);networkCreated=true;
 const volumes={};
 for(const role of roles){const name=owner+'-data-'+role;run(['volume','create','--label',label+'='+owner,name]);createdVolumes.push(name);volumes['data_'+role]={name,external:true};
  const uid=role==='web'?0:1000;run(['run','--rm','--pull','never','--label',label+'='+owner,'--network','none','--user','0','--mount','type=volume,source='+name+',target=/data','--entrypoint','node',sourceBuild.nodeBase,'-e',"const fs=require('fs');fs.writeFileSync('/data/retained-profile.txt','retained-local-fixture');fs.chownSync('/data',"+uid+','+uid+");fs.chownSync('/data/retained-profile.txt',"+uid+','+uid+");"]);
 }
 const services=Object.fromEntries(roles.map(role=>[role,base(role)]));services.api.ports=[{target:3090,published:'0',host_ip:'127.0.0.1',protocol:'tcp',name:'retained-api-port'}];
 // The pinned Caddy binary has this file capability; removing it from the
 // bounding set prevents exec even on port 8080. This is part of the fresh
 // source fixture and must remain exactly the same after replacement.
 services.web.cap_add=['NET_BIND_SERVICE'];
 services.web.command=['caddy','run','--config','/fixture/Caddyfile','--adapter','caddyfile'];services.web.volumes.push(bind(caddyFile,'/fixture/Caddyfile'));services.web.tmpfs.push('/config:rw,size=8m');services.web.ports=[{target:8080,published:'0',host_ip:'127.0.0.1',protocol:'tcp',name:'retained-http-port'}];
 services.peer={image:sourceBuild.nodeBase,container_name:names.peer,command,labels:{[label]:owner},network_mode:'none',read_only:true,restart:'no',mem_limit:'64m'};
 const initial={name:owner,services,networks:{fixture:{external:true,name:owner+'-network'}},volumes};fs.writeFileSync(originalFile,JSON.stringify(encoded(initial),null,2)+'\n',{mode:0o600,flag:'wx'});
 run([...composeBase,'-f',originalFile,'up','-d','--no-build','--pull','never']);await new Promise(resolve=>setTimeout(resolve,500));const originalHash=fileReceipt(originalFile).sha256,protectedPeer=containerReceipt(inspect(names.peer));let currentFile=originalFile;
 for(const mode of ['unified','guarded-compat']){
  const sourceModel=JSON.parse(run([...composeBase,'-f',currentFile,'config','--format','json'])),effective=decodeComposeConfig(sourceModel),file=path.join(out,mode+'.private.json'),profiles={};
  for(const role of roles){const c=inspect(names[role]),sourceImage=JSON.parse(run(['image','inspect',c.Image]))[0],targetImage=JSON.parse(run(['image','inspect',targetBuild.images[role==='executor'?'api':role].id]))[0],user=c.Config.User??'';
   profiles[role]=createPublicReplacementProfile({role,mode,source:c,sourceImage,targetImage,serviceEnvironment:effective.services[role].environment??{},serviceLabels:effective.services[role].labels??{},replacementComposeFiles:[file],identity:{sourceImage:c.Image,targetImage:targetImage.Id,user,groupAdd:c.HostConfig.GroupAdd??[],source:identity(c.Image,user,c.HostConfig.GroupAdd??[]),target:identity(targetImage.Id,user,c.HostConfig.GroupAdd??[])}});
   fs.writeFileSync(path.join(out,mode+'-'+role+'-expected.private.json'),JSON.stringify(profiles[role],null,2)+'\n',{mode:0o600,flag:'wx'});
  }
  fs.writeFileSync(file,JSON.stringify(materializeReplacementCompose({model:sourceModel,profiles}),null,2)+'\n',{mode:0o600,flag:'wx'});
  for(const role of ['qq','web','api','executor']){const c=inspect(names[role]);if(c.Config.Labels?.[label]!==owner)throw Error('OWNED_PROFILE_SOURCE_REQUIRED');run(['stop','--time','10',c.Id]);if(inspect(c.Id).State.ExitCode!==0)throw Error('OWNED_PROFILE_SOURCE_UNCLEAN');}
  for(const role of ['executor','api','web','qq']){
   // `create` has no --no-deps in the installed Compose. `up --no-start`
   // supports it and keeps the new process stopped for settings validation.
   run([...composeBase,'-f',file,'up','--no-start','--force-recreate','--no-build','--pull','never','--no-deps',role]);const created=inspect(names[role]);
   try{assertPublicReplacementProfile({profile:profiles[role],container:created,running:false});}
   catch(error){fs.writeFileSync(path.join(out,mode+'-'+role+'-actual.private.json'),JSON.stringify(created,null,2)+'\n',{mode:0o600});throw error;}
   run(['start',created.Id]);const running=inspect(created.Id);let receipt;
   try{receipt=assertPublicReplacementProfile({profile:profiles[role],container:running,running:true});}
   catch(error){fs.writeFileSync(path.join(out,mode+'-'+role+'-actual.private.json'),JSON.stringify(running,null,2)+'\n',{mode:0o600});throw error;}
   if(run(['exec',created.Id,'/bin/cat','/data/retained-profile.txt'])!=='retained-local-fixture')throw Error('OWNED_PROFILE_DATA_LOST');
   if(!running.Config.Env.includes('EXISTING_LITERAL=fixture$VALUE${NOT_AN_INPUT}')||!running.Config.Env.includes('EXISTING_REFERENCE='+secret))throw Error('LITERAL_ENVIRONMENT_CHANGED');
   records.push({...receipt,persistentFixtureDataRetained:true,literalEnvironmentRetained:true,uid:profiles[role].identity.uid,gid:profiles[role].identity.gid});
  }
  if(canonical(containerReceipt(inspect(names.peer)))!==canonical(protectedPeer)||fileReceipt(originalFile).sha256!==originalHash)throw Error('PROTECTED_PEER_OR_ORIGINAL_COMPOSE_CHANGED');currentFile=file;
 }
}catch(error){
 failure={code:/^[A-Z0-9_]+$/.test(error.code??error.message??'')?error.code??error.message:'PUBLIC_PROFILE_FIXTURE_FAILED',changedCategories:error.changedCategories??null};
 for(const [role,name]of Object.entries(names))try{const c=inspect(name);if(c.Config.Labels?.[label]===owner){fs.writeFileSync(path.join(out,role+'-failure-state.private.json'),JSON.stringify(c,null,2)+'\n',{mode:0o600});const logs=spawnSync('docker',['logs',c.Id],{encoding:'utf8',windowsHide:true,timeout:10000,maxBuffer:262144});fs.writeFileSync(path.join(out,role+'-failure-log.private.txt'),(logs.stdout??'')+(logs.stderr??''),{mode:0o600});}}catch{}
}
finally{
 const ids=run(['ps','-aq','--filter','label='+label+'='+owner]).split(/\s+/).filter(Boolean);for(const id of ids){const c=inspect(id);if(c.Config.Labels?.[label]!==owner||!Object.values(names).includes(c.Name.replace(/^\//,'')))throw Error('OWNED_PROFILE_CONTAINER_REQUIRED');run(['rm','-f',c.Id]);}
 for(const name of createdVolumes){const v=JSON.parse(run(['volume','inspect',name]))[0];if(v.Labels?.[label]!==owner)throw Error('OWNED_PROFILE_VOLUME_REQUIRED');run(['volume','rm',name]);}
 if(networkCreated){const n=JSON.parse(run(['network','inspect',owner+'-network']))[0];if(n.Labels?.[label]!==owner)throw Error('OWNED_PROFILE_NETWORK_REQUIRED');run(['network','rm',owner+'-network']);}
}
const after=inventory(),existingServicesChanged=JSON.stringify(before)!==JSON.stringify(after);
fs.writeFileSync(path.join(out,'inventory-after.json'),JSON.stringify(after,null,2)+'\n',{mode:0o600,flag:'wx'});
if(existingServicesChanged)failure={code:'EXISTING_SERVICE_CHANGED',previousFailure:failure??null};
const passed=!failure&&records.length===8,result={result:passed?'PUBLIC_REPLACEMENT_COMPLETE_SETTINGS_LOCAL_ACCEPTED':'PUBLIC_REPLACEMENT_PROFILE_LOCAL_REVIEW_REQUIRED',failure,records,ordinaryImages:{source:sourceBuild.images,target:targetBuild.images},realDockerAndCompose:true,daemonFixtureBindPathsObserved:daemonBindings.size===2,simulatedBusinessProcesses:true,realQQUsed:false,modelsInvoked:false,actualPromotionOrRollbackTested:false,originalComposeRetained:true,existingServicesChanged,onlineTouched:false,oldTasksRetried:false,readyToMerge:false,readyToDeploy:false};fs.writeFileSync(path.join(out,'acceptance.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify({result:result.result,failure,verifiedRoles:records.length}));if(!passed)process.exitCode=1;
