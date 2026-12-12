// Local package verification only. No production connection or native QQ calls.
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import assert from 'node:assert/strict';import{spawnSync}from'node:child_process';
const root=path.resolve(import.meta.dirname,'..'),dir=path.resolve(process.argv[2]??''),labDir=path.resolve(process.argv[3]??''),fullAppDirectory=process.argv[4]?path.resolve(process.argv[4]):null,base='E:/CodexData/build/Right/agent-server-preflight/20261201/';
if(![dir,labDir].every(p=>/^e:\/codexdata\/build\/right\/agent-server-preflight\/2026120[12]\//.test(p.replaceAll('\\','/').toLowerCase())))throw Error('LOCAL_SHARED_PACKAGE_REQUIRED');
const read=f=>JSON.parse(fs.readFileSync(f,'utf8').replace(/^\uFEFF/,'')),sha=b=>crypto.createHash('sha256').update(b).digest('hex'),manifest=read(path.join(dir,'release-manifest.json')),lab=read(path.join(labDir,'lab.json')),s=read(path.join(labDir,'private/production-entry.private.json'));
assert.equal(lab.id,s.id);assert.equal(lab.image,manifest.images.api.id);assert.equal(lab.sharedConversations,true);
const docker=(args,input)=>{const r=spawnSync('docker',args,{encoding:'utf8',input,windowsHide:true,timeout:90000,maxBuffer:6000000});if(r.status!==0)throw Error('LOCAL_SHARED_PACKAGE_DOCKER_FAILED');return r.stdout.trim();};
const inspected=JSON.parse(docker(['inspect',lab.containers.api]))[0];assert.equal(inspected.Config.Labels['right.agent.formal-entry'],lab.id);
assert(!inspected.Mounts.some(m=>m.Destination.startsWith('/app/apps/')||m.Destination.startsWith('/app/packages/')));
const sourceScript="import fs from'node:fs';import{createHash}from'node:crypto';let s='';for await(const c of process.stdin)s+=c;console.log(JSON.stringify(JSON.parse(s).map(f=>({path:f.path,sha256:createHash('sha256').update(fs.readFileSync('/app/'+f.path)).digest('hex')}))));";
for(const role of['api','qq']){
 const expected=manifest.files.filter(f=>role==='api'||!f.path.startsWith('apps/api/migrations/'));
 const hashes=JSON.parse(docker(['run','--rm','-i','--network','none','--read-only','--entrypoint','node',manifest.images[role].id,'--input-type=module','-e',sourceScript],JSON.stringify(expected)));
 assert.deepEqual(hashes,expected);
}
for(const f of manifest.files)assert.equal(sha(fs.readFileSync(path.join(root,f.path))),f.sha256,f.path);
const staticHashes=image=>new Map(docker(['run','--rm','--network','none','--read-only','--entrypoint','sh',image,'-c','find /srv/gamehub -type f -exec sha256sum {} +']).split('\n').map(line=>[line.slice(66),line.slice(0,64)]));
const before=staticHashes(manifest.images.web.baseImageId),after=staticHashes(manifest.images.web.id);let preserved=0;
for(const[file,digest]of before){if(file==='/srv/gamehub/index.html')continue;assert.equal(after.get(file),digest,file);preserved++;}
assert.notEqual(before.get('/srv/gamehub/index.html'),after.get('/srv/gamehub/index.html'));assert([...after.keys()].some(p=>p.startsWith('/srv/gamehub/'+manifest.assets+'/')));
let uiSources=0;
if(manifest.migrations.length===169){
 assert(fullAppDirectory);const ui=read(path.join(fullAppDirectory,'acceptance.json'));assert.equal(ui.result,'FULL_APP_REAL_API_MANAGEMENT_ACCEPTED');assert.equal(ui.apiImage,manifest.images.api.id);assert.equal(ui.apiResponsesMocked,false);assert.equal(ui.webIndexSha256,after.get('/srv/gamehub/index.html'));
 for(const[file,digest]of Object.entries(manifest.webInputs)){assert.equal(sha(fs.readFileSync(path.join(root,file))),digest,file);uiSources++;}
}else{const ui=read(base+'shared-session-interactive-final-r1/build-acceptance.json');for(const[file,digest]of Object.entries(ui.sourceSha256)){assert.equal(sha(fs.readFileSync(path.join(root,file))),digest);if(!file.startsWith('tests/')){assert.equal(manifest.webInputs[file],digest,file);uiSources++;}}}
const request=async(token,url,body)=>{const r=await fetch(lab.apiUrl+url,{method:body?'POST':'GET',headers:{authorization:'Bearer '+token,'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(15000)});const value=await r.json();return{status:r.status,value};};
const audit=()=>readJSONDocker();function readJSONDocker(){return JSON.parse(docker(['exec',lab.containers.api,'node','/app/scripts/agent-production-entry-lab-audit.mjs']));}
const original=audit();assert.equal(original.providerCalls,0);assert.equal(original.toolCalls,0);
const message=await request(s.otherToken,'/v1/me/assistant/messages',{requestId:crypto.randomUUID(),conversationId:crypto.randomUUID(),message:'记忆 帮助'});assert.equal(message.status,200);const anchorB=message.value.data.interaction.id;
const command=async(token,anchor,body)=>{const r=await request(token,'/v1/me/agent/sessions/commands?interactionId='+anchor,{schemaVersion:'agent-session-command-v1',requestId:crypto.randomUUID(),...body});assert.equal(r.status,200);return r.value.data;};
const createBody={schemaVersion:'agent-session-command-v1',requestId:crypto.randomUUID(),operation:'create',expectedRevision:0,title:'Packaged shared controls',invitees:[s.otherId]};
const created=await request(s.userToken,'/v1/me/agent/sessions/commands?interactionId='+lab.anchorId,createBody);assert.equal(created.status,200);const sessionId=created.value.data.sessionId;
const replay=await request(s.userToken,'/v1/me/agent/sessions/commands?interactionId='+lab.anchorId,createBody);assert.equal(replay.status,200);assert.equal(replay.value.data.replayed,true);assert.equal(replay.value.data.revision,1);
assert.equal((await request(s.otherToken,'/v1/me/agent/sessions?interactionId='+lab.anchorId)).status,404);
const join=await command(s.otherToken,anchorB,{operation:'join',sessionId,expectedRevision:1});assert.equal(join.revision,2);
const rename=await command(s.userToken,lab.anchorId,{operation:'rename',sessionId,expectedRevision:2,title:'Reviewed packaged topic'});assert.equal(rename.revision,3);
const leave=await command(s.otherToken,anchorB,{operation:'leave',sessionId,expectedRevision:3});assert.equal(leave.revision,4);
const close=await command(s.userToken,lab.anchorId,{operation:'close',sessionId,expectedRevision:4});assert.equal(close.state,'closed');assert.equal(close.revision,5);
const final=audit();assert.equal(final.providerCalls,0);assert.equal(final.toolCalls,0);assert.equal(final.events,original.events);assert.equal(final.versions,original.versions);
const compat="import{createRuntime}from'/app/apps/api/src/runtime.mjs';const a=createRuntime({env:{NODE_ENV:'test',DATABASE_URL:'postgresql://unused/test',OTP_HMAC_KEY:'fixture-only'.repeat(4),PRACTICE_ENABLED:'false',GUESS_BAIKE_AUTOMATION_ENABLED:'false',AGENT_INTERACTIONS_ENABLED:'true',AGENT_INTERACTIONS_AGENT_USER_ID:'11111111-1111-4111-8111-111111111111',AGENT_UNIFIED_ARCHITECTURE_MODE:'guarded-compat',AGENT_SHARED_SESSIONS_ENABLED:'false',AGENT_CONVERSATION_SUMMARY_ENABLED:'false',AGENT_SECRET_ENCRYPTION_KEY:'cd'.repeat(32)},loadTrustedRules:false});try{if((await a.app.inject('/v1/me/agent/memory/workspace?scope=operator')).statusCode!==401)throw Error('COMPAT_ROUTE_MISSING');console.log('SHARED_COMPAT_IMAGE_ACCEPTED')}finally{await a.app.close()}";
assert(docker(['run','--rm','--network','none','--read-only','--tmpfs','/tmp:rw','--entrypoint','node',manifest.images.api.id,'--input-type=module','-e',compat]).includes('SHARED_COMPAT_IMAGE_ACCEPTED'));
const proof={result:'SHARED_PACKAGE_IMAGE_AND_API_ACCEPTED',at:new Date().toISOString(),apiImage:manifest.images.api.id,qqImage:manifest.images.qq.id,webImage:manifest.images.web.id,sourceFilesVerified:manifest.files.length,existingWebResourcesPreserved:preserved,managementUiSourceInputsMatched:uiSources,uiEvidenceReused:!fullAppDirectory,fullApplicationBrowserRetested:!!fullAppDirectory,productionBrowserRetested:false,packagedSharedApiControls:true,createReplaySameRevision:true,crossActorAnchorHttp:404,finalSessionState:'closed',compatibilityImageColdStart:true,realProviderCalls:0,nativeQQTouched:false,onlineUpdated:false};
fs.writeFileSync(path.join(labDir,'shared-package-acceptance.json'),JSON.stringify(proof,null,2)+'\n');console.log(JSON.stringify(proof));
