import test from 'node:test';import assert from 'node:assert/strict';import{randomUUID}from'node:crypto';
import{startQQControlServer}from'../../apps/qq-channel/src/control-server.mjs';
import{qqSignature,validateQQCommand}from'../../apps/api/src/qq-admin-protocol.mjs';
import{createAgentQQAdminService}from'../../apps/api/src/agent-qq-admin-service.mjs';
import fs from'node:fs/promises';import os from'node:os';import path from'node:path';
async function fixture(t){
 const secret='ab'.repeat(32),agent=randomUUID(),actor=randomUUID();let revision=1,reads=0,views=0,native=0;
 const store={policy:async()=>{reads++;return{revision,settings:{enabled:revision===1,allowedUsers:revision===1?['100000001']:[]},binding:{botId:'100000002',interactionProtocolVersion:1,executionMode:'agent'},paperEnabled:false};},view:async()=>{views++;return{};},repository:{check:async()=>({botId:'100000002'})}};
 const server=await startQQControlServer({secret,agentUserId:agent,store,napcat:{snapshot:()=>{native++;return{};}},gateway:{connected:()=>true},host:'127.0.0.1',port:0});t.after(()=>server.close());
 async function call(operation,{actorId=actor,agentUserId=agent,args={},signed=true}={}){
  const body=JSON.stringify({operation,actorId,agentUserId,args}),id=randomUUID(),time=String(Date.now()),headers={'content-type':'application/json'};
  if(signed)Object.assign(headers,{'x-qq-time':time,'x-qq-request':id,'x-qq-signature':qqSignature(secret,time,id,body)});
  const r=await fetch('http://127.0.0.1:'+server.address.port+'/control',{method:'POST',headers,body});return{status:r.status,value:await r.json()};
 }
 return{call,setRevision:v=>revision=v,counts:()=>({reads,views,native})};
}
test('internal policy reads do not exhaust the unchanged 60/min management budget and remain independently bounded',async t=>{
 const f=await fixture(t);
 for(let i=0;i<60;i++)assert.equal((await f.call('status')).status,200);
 assert.equal((await f.call('status')).status,429);
 for(let i=0;i<600;i++)assert.equal((await f.call('policy')).status,200);
 assert.equal((await f.call('policy')).status,429);
 assert.equal((await f.call('policy',{actorId:randomUUID()})).status,429,'changing actor cannot bypass the per-Agent policy cap');
 assert.deepEqual(f.counts(),{reads:600,views:60,native:60});
});
test('policy authorization reads reflect revocation immediately and contain no login/runtime/audit data',async t=>{
 const f=await fixture(t),first=await f.call('policy');assert.equal(first.value.data.settings.enabled,true);
 f.setRevision(2);const second=await f.call('policy');assert.equal(second.value.data.settings.enabled,false);assert.deepEqual(second.value.data.settings.allowedUsers,[]);
 assert.equal(second.value.data.revision,2);assert.equal(f.counts().native,0);assert.equal(f.counts().views,0);
 assert.deepEqual(Object.keys(second.value.data).sort(),['revision','settings','binding','paperEnabled'].sort());
});
test('internal policy reads retain signatures, Agent binding and strict empty arguments',async t=>{
 const f=await fixture(t);
 assert.equal((await f.call('policy',{signed:false})).status,401);
 assert.equal((await f.call('policy',{agentUserId:randomUUID()})).status,400);
 assert.equal((await f.call('policy',{args:{operation:'refresh'}})).status,400);
 assert.equal((await f.call('policy',{args:{settings:{enabled:false}}})).status,400);
 assert.deepEqual(f.counts(),{reads:0,views:0,native:0});
});
test('public management input contracts retain required revisions and password validation',()=>{
 const actorId=randomUUID(),agentUserId=randomUUID(),id=randomUUID();
 for(const operation of['refresh','password','configure'])assert.throws(()=>validateQQCommand({operation,actorId,agentUserId,args:{}},id,agentUserId),{code:'QQ_CONTROL_INPUT'});
});
test('platform authorization client uses the dedicated current-policy operation on every read',async t=>{
 const file=path.join(os.tmpdir(),'qq-policy-test-'+randomUUID()),secret='ab'.repeat(32),agent=randomUUID(),actor=randomUUID();
 await fs.writeFile(file,secret,{mode:0o600});t.after(()=>fs.unlink(file));let reads=0;
 const service=createAgentQQAdminService({pool:{query:async()=>({rows:[{operator_user_id:actor}]})},env:{QQ_ADMIN_ENABLED:'true',QQ_ADMIN_AGENT_USER_ID:agent,QQ_ADMIN_ORIGIN:'http://qq-control:6780',QQ_ADMIN_SECRET_FILE:file},
  fetchImpl:async(url,options)=>{assert.equal(url,'http://qq-control:6780/control');const command=JSON.parse(options.body);assert.equal(command.operation,'policy');assert.equal(command.actorId,actor);assert.equal(command.agentUserId,agent);assert.deepEqual(command.args,{});reads++;return Response.json({data:{revision:reads,settings:{enabled:reads===1}}});}});
 assert.equal((await service.readBoundChannelPolicy()).settings.enabled,true);
 assert.equal((await service.readBoundChannelPolicy()).settings.enabled,false);assert.equal(reads,2);
});
