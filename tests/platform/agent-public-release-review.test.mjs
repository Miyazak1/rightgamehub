import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomBytes,createHash} from 'node:crypto';
import {preparePublicReleaseReview,assertNoCodeMaskingMounts} from '../../scripts/agent-public-release-review.mjs';
import {assertMetadataDockerArgs} from '../../scripts/agent-public-release-common.mjs';
const id=name=>createHash('sha256').update(name).digest('hex');
function fixture(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'public-release-review-'));
 const secret=path.join(dir,'channel-reference'),compose=path.join(dir,'compose.yml');
 fs.writeFileSync(secret,randomBytes(32));fs.writeFileSync(compose,'# disposable review fixture\n');
 const downloads=['agent-downloads','desktop-downloads'].map(name=>{const p=path.join(dir,name);fs.mkdirSync(p);return p;});
 const agent='00000000-0000-4000-8000-000000000001',key=randomBytes(32).toString('hex'),roles={api:'fixture-api',executor:'fixture-executor',qq:'fixture-qq',web:'fixture-web'},containers=[],images=new Map(),models=new Map();
 function container(name,command,values={},mounts=[]){
  const image='sha256:'+id('image:'+name),c={Id:id('container:'+name),Name:'/'+name,Image:image,RestartCount:0,
   Config:{Env:Object.entries({PATH:'/usr/bin',...values}).map(([k,v])=>k+'='+v),Cmd:command,Entrypoint:null,User:'node',WorkingDir:'/app',Labels:{
    'com.docker.compose.project':'isolated-release','com.docker.compose.service':name,
    'com.docker.compose.project.working_dir':dir,'com.docker.compose.project.config_files':compose}},
   HostConfig:{RestartPolicy:{Name:'unless-stopped'},ReadonlyRootfs:true},Mounts:mounts,
   NetworkSettings:{Networks:{'fixture-network':{Aliases:[name],NetworkID:'network-fixture'}}},
   State:{Running:true,Paused:false,StartedAt:'2026-12-04T00:00:00Z',Health:{Status:'healthy'}}};
  const imageObject={Id:image,Config:{Env:['PATH=/usr/bin'],Cmd:command,Entrypoint:null,User:'node'}};images.set(image,imageObject);images.set(name+'-image',imageObject);containers.push(c);
  models.set(name,{services:{[name]:{image:name+'-image',environment:Object.fromEntries(c.Config.Env.map(x=>{const n=x.indexOf('=');return[x.slice(0,n),x.slice(n+1)];})),command,volumes:mounts.map(m=>({type:m.Type,source:m.Type==='volume'?m.Name:m.Source,target:m.Destination,read_only:!m.RW})),networks:{'fixture-network':{}}}},networks:{'fixture-network':{name:'fixture-network'}},volumes:Object.fromEntries(mounts.filter(m=>m.Type==='volume').map(m=>[m.Name,{name:m.Name}]))});
  return c;
 }
 const common={PAPER_STUDY_ENABLED:'false'},api={...common,DATABASE_URL:'postgresql://fixture@fixture-pg-api/app',AGENT_INTERACTIONS_ENABLED:'true',AGENT_INTERACTIONS_AGENT_USER_ID:agent,AGENT_SECRET_ENCRYPTION_KEY:key,QQ_ADMIN_SECRET_FILE:'/run/qq-reference'};
 const secretMount={Type:'bind',Source:secret,Destination:'/run/qq-reference',RW:false};
 container(roles.api,['node','apps/api/src/server.mjs'],api,[secretMount]);
 container(roles.executor,['node','apps/api/src/agent-interaction-worker-cli.mjs'],api);
 container(roles.qq,['node','apps/qq-channel/src/cli.mjs'],{...common,QQ_DATABASE_URL:'postgresql://fixture@fixture-pg-qq/qq',QQ_ADMIN_AGENT_USER_ID:agent,QQ_ADMIN_SECRET_FILE:'/run/qq-reference'},[secretMount]);
 container(roles.web,['caddy','run'],{},downloads.map((p,i)=>({Type:'bind',Source:p,Destination:i?'/srv/desktop-downloads':'/srv/agent-downloads',RW:false})));
 container('fixture-gateway',['gateway'],{},[{Type:'volume',Name:'original-login',Source:'/volumes/original-login',Destination:'/data',RW:true}]);
 container('fixture-pg-api',['postgres']);container('fixture-pg-qq',['postgres']);
 container('fixture-scheduler',['node','apps/api/src/agent-blog-public-schedule-worker-cli.mjs'],common);
 for(const name of ['fixture-closed-one','fixture-closed-two'])container(name,['node','-e','process.exit(0)'],common).State.Running=false;
 const locks=Array.from({length:3},(_,i)=>{const p=path.join(dir,'old-lock-'+i+'.json');fs.writeFileSync(p,JSON.stringify({executionLocked:true,original:i}));return p;});
 const spec={schemaVersion:'agent-public-production-spec-v1',roles,writers:[roles.api,roles.executor,roles.qq,'fixture-scheduler'],databases:{api:'fixture-pg-api',qq:'fixture-pg-qq'},gateway:'fixture-gateway',loginVolume:'original-login',oldLocks:locks,closedServices:['fixture-closed-one','fixture-closed-two']};
 const manifest={schemaVersion:'agent-public-production-release-v1',stream:'agent-common-v1',privateDomainImplementationIncluded:false,images:Object.fromEntries(['api','qq','web'].map(role=>[role,{id:containers.find(c=>c.Name==='/'+roles[role]).Image}]))};
 const calls=[];
 const run=(args,options)=>{
  assertMetadataDockerArgs(args);calls.push(args);if(args[0]==='ps')return containers.map(c=>c.Id).join('\n');
  if(args[0]==='inspect')return JSON.stringify(args.slice(1).map(x=>{const c=containers.find(c=>c.Id===x||c.Name==='/'+x);assert(c);return c;}));
  if(args[0]==='image'){const image=images.get(args[2]);assert(image);return JSON.stringify([image]);}
  if(args[0]==='compose'){assert.equal(options.env.MOOYU_CUTOVER_API_AGENT_SECRET_ENCRYPTION_KEY,key);assert.equal(options.env.AGENT_DOWNLOADS_DIR,downloads[0]);const name=args.find((_,i)=>args[i-1]==='-p');assert.equal(name,'isolated-release');
   // All roles share one original Compose file, exactly as a real project does.
   return JSON.stringify({services:Object.assign({},...[...models.values()].map(m=>m.services)),networks:{'fixture-network':{name:'fixture-network'}},volumes:{}});
  }
  assert.fail('unexpected metadata command');
 };
 return {dir,record:path.join(dir,'new-review'),spec,manifest,containers,images,models,calls,run,key};
}
test('metadata preparation keeps original authority, login, old locks and all protected services; produces no execution commands',()=>{
 const f=fixture(),before=f.spec.oldLocks.map(p=>fs.readFileSync(p)),receipt=preparePublicReleaseReview(f);
 assert.equal(receipt.executionLocked,true);assert.equal(receipt.commandsGenerated,false);assert.equal(receipt.databaseReadsPending,true);assert.equal(receipt.writerBarrierPending,true);
 assert.equal(receipt.protectedContainers,6);assert.equal(receipt.oldLocksRetained,3);assert.equal(receipt.writerCount,4);assert.equal(receipt.retainedWriterCount,1);assert(!JSON.stringify(receipt).includes(f.key));
 const state=JSON.parse(fs.readFileSync(path.join(f.record,'state.private.json')));assert.equal(state.roles.find(r=>r.role==='api').environment.AGENT_SECRET_ENCRYPTION_KEY,f.key);assert.equal(state.authorityModified,false);
 assert.deepEqual(fs.readdirSync(f.record),['state.private.json']);for(const [i,p]of f.spec.oldLocks.entries())assert.deepEqual(fs.readFileSync(p),before[i]);
 assert(f.calls.every(args=>['ps','inspect','image','compose'].includes(args[0])));
 assert.throws(()=>preparePublicReleaseReview(f),/NEW_PRIVATE_RECORD/);
});
test('omitted scheduler and overlapping login/database roles stop review before any private record is created',()=>{
 for(const mutate of [f=>f.spec.writers.pop(),f=>f.spec.databases.api=f.spec.roles.api,f=>f.spec.gateway=f.spec.roles.qq,f=>f.spec.closedServices=[]]){
  const f=fixture();mutate(f);assert.throws(()=>preparePublicReleaseReview(f),/PUBLIC_RELEASE_/);assert.equal(fs.existsSync(f.record),false);
 }
});
test('credential drift, target defaults, source Compose mismatch and active closed services fail closed',()=>{
 for(const mutate of [f=>f.containers.find(c=>c.Name==='/fixture-executor').Config.Env.push('EXTRA_UNKNOWN_KEY=x'),
  f=>f.images.get(f.manifest.images.api.id).Config.Env.push('UNREVIEWED_DEFAULT=true'),
  f=>f.models.get('fixture-api').services['fixture-api'].environment.AGENT_INTERACTIONS_ENABLED='false',
  f=>f.containers.find(c=>c.Name==='/fixture-closed-one').State.Running=true]){
  const f=fixture();mutate(f);assert.throws(()=>preparePublicReleaseReview(f),/PUBLIC_RELEASE_/);assert.equal(fs.existsSync(f.record),false);
 }
});
test('code overlays and parent-directory masking are refused while login and data mounts remain allowed',()=>{
 for(const destination of ['/app','/app/apps/api/src','/app/packages','/app/shared','/srv','/srv/gamehub/assets'])assert.throws(()=>assertNoCodeMaskingMounts({Mounts:[{Destination:destination}]}),/CODE_MASKING/);
 assertNoCodeMaskingMounts({Mounts:[{Destination:'/config'},{Destination:'/data'},{Destination:'/app/rules'}]});
});
test('database identity and three independent locked records must match the declared sources',()=>{
 for(const mutate of [f=>{[f.spec.databases.api,f.spec.databases.qq]=[f.spec.databases.qq,f.spec.databases.api];},
  f=>{fs.writeFileSync(f.spec.oldLocks[0],JSON.stringify({executionLocked:false}));},
  f=>{f.spec.oldLocks[1]=path.join(path.dirname(f.spec.oldLocks[0]),'.',path.basename(f.spec.oldLocks[0]));},
  f=>{const database=f.containers.find(c=>c.Name==='/fixture-pg-api');database.NetworkSettings.Networks['ambiguous-network']={Aliases:['fixture-pg-api']};f.containers.find(c=>c.Name==='/fixture-api').NetworkSettings.Networks['ambiguous-network']={Aliases:['fixture-api']};}]){
  const f=fixture();mutate(f);assert.throws(()=>preparePublicReleaseReview(f),/PUBLIC_RELEASE_/);assert.equal(fs.existsSync(f.record),false);
 }
});

test('metadata review shares replacement environment rules and pins application values across image updates',()=>{
 for(const explicitlyOverridden of [false,true]){
  const f=fixture(),targetId='sha256:'+id('updated-runtime-metadata'),oldNode='22.20.0',newNode='22.23.0';
  for(const role of ['api','executor']){
   const c=f.containers.find(c=>c.Name==='/'+f.spec.roles[role]);c.Config.Env.push('NODE_VERSION='+oldNode,'YARN_VERSION=1.22.22','EXISTING_BUDGET=7');
   f.images.get(c.Image).Config.Env.push('NODE_VERSION='+oldNode,'YARN_VERSION=1.22.22','EXISTING_BUDGET=7');
   if(explicitlyOverridden)f.models.get(f.spec.roles[role]).services[f.spec.roles[role]].environment.NODE_VERSION=oldNode;
  }
  f.images.set(targetId,{Id:targetId,Config:{Env:['PATH=/new-image-path','NODE_VERSION='+newNode,'YARN_VERSION=1.22.23','EXISTING_BUDGET=99']}});f.manifest.images.api.id=targetId;
  preparePublicReleaseReview(f);const state=JSON.parse(fs.readFileSync(path.join(f.record,'state.private.json')));
  for(const role of ['api','executor']){
   const value=state.roles.find(r=>r.role===role).plannedTargetEnvironment;
   assert.equal(value.NODE_VERSION,explicitlyOverridden?oldNode:newNode);assert.equal(value.YARN_VERSION,'1.22.23');assert.equal(value.PATH,'/usr/bin');assert.equal(value.EXISTING_BUDGET,'7');assert.equal(value.PAPER_STUDY_ENABLED,'false');
  }
  assert(state.hostInputs.some(r=>r.path.endsWith('agent-public-replacement-profile.mjs')));assert.equal(state.executionLocked,true);assert.equal(state.commandsGenerated,false);
 }
});
