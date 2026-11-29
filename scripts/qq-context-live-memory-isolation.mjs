import fs from'node:fs';import{createRequire}from'node:module';import{randomUUID}from'node:crypto';
import{qqSignature}from'../apps/api/src/qq-admin-protocol.mjs';
import{PostgresAgentInteractionRepository}from'../apps/api/src/agent-interaction-repository.mjs';
import{createAgentInteractionService}from'../apps/api/src/agent-interaction-service.mjs';
import{createAgentMemoryReadOnlyService}from'../apps/api/src/agent-memory-readonly.mjs';
import{createAgentContextService}from'../apps/api/src/agent-context-service.mjs';
const s=JSON.parse(fs.readFileSync('/config/api.private.json','utf8'));
if(s.schemaVersion!=='qq-context-live-api-v1'||new URL(s.databaseUrl).hostname!=='postgres'||!/^qq_context_live_[a-f0-9]{32}$/.test(s.labId))throw Error('ISOLATED_LOCAL_LAB_REQUIRED');
const{Pool}=createRequire(new URL('../apps/api/package.json',import.meta.url))('pg');
const pool=new Pool({connectionString:s.databaseUrl,max:4,statement_timeout:10000,options:'-c default_transaction_read_only=on'});
try{
 const agent=(await pool.query('SELECT user_id,operator_user_id FROM agent_accounts WHERE provision_key=$1',[s.labId])).rows[0];
 const row=(await pool.query("SELECT * FROM agent_interactions WHERE agent_user_id=$1 AND channel='qq' AND state='completed' ORDER BY created_at LIMIT 1",[agent.user_id])).rows[0];
 if(!row?.input_json.message.includes(s.marker))throw Error('NEW_TEST_BASELINE_REQUIRED');
 const readQQPolicy=async()=>{
  const body=JSON.stringify({operation:'policy',actorId:agent.operator_user_id,agentUserId:agent.user_id,args:{}}),time=String(Date.now()),id=randomUUID();
  const r=await fetch('http://worker:6780/control',{method:'POST',headers:{'content-type':'application/json','x-qq-time':time,'x-qq-request':id,'x-qq-signature':qqSignature(s.secret,time,id,body)},body,signal:AbortSignal.timeout(10000)}),v=await r.json();
  if(!r.ok)throw Object.assign(Error(),{code:v.error?.code??'QQ_CONTROL_UNAVAILABLE'});
  return{agentId:agent.user_id,botId:v.data.binding.botId,...v.data.settings};
 };
 const repository=new PostgresAgentInteractionRepository(pool),interactionService=createAgentInteractionService({repository,agentId:agent.user_id,readQQPolicy});
 const memoryService=createAgentMemoryReadOnlyService({pool,interactionService}),context=createAgentContextService({pool,repository,interactionService,memoryService});
 const origin=row.origin_json,policy=await readQQPolicy(),other=policy.allowedUsers.find(x=>x!==origin.actorRef);
 const tests=[['other-member',{...origin,actorRef:other,conversationRef:[origin.botId,origin.groupId,other].join(':')},'AGENT_MEMORY_NOT_FOUND'],
  ['other-group',{...origin,groupId:'100000008',conversationRef:[origin.botId,'100000008',origin.actorRef].join(':')},'AGENT_INTERACTION_CHANNEL_DENIED'],
  ['unlisted-member',{...origin,actorRef:'100000009',conversationRef:[origin.botId,origin.groupId,'100000009'].join(':')},'AGENT_INTERACTION_CHANNEL_DENIED']];
 const probes=[];
 for(const[name,foreign,expected]of tests){for(const kind of['conversation']){
  let code=null,returned=false;try{await memoryService.read({origin:foreign,interactionId:row.id},{kind});returned=true;}catch(e){code=e.code;}
  probes.push({name,kind,code,returned,passed:!returned&&code===expected});
 }
 let code=null,returned=false;try{await context.assemble({origin:foreign,interactionId:row.id});returned=true;}catch(e){code=e.code;}
 probes.push({name,kind:'unified-context',code,returned,passed:!returned&&code===expected});
 }
 for(const kind of['research','editorial'])for(const[name,access,expected]of[
  ['qq-cannot-use-operator-memory',{origin,interactionId:row.id},'AGENT_MEMORY_ACCESS_INVALID'],
  ['non-operator-cannot-use-operator-memory',{actor:{userId:randomUUID(),profile:{role:'admin'}}},'AGENT_INTERACTION_OPERATOR_REQUIRED']]){
  let code=null,returned=false;try{await memoryService.read(access,{kind});returned=true;}catch(e){code=e.code;}
  probes.push({name,kind,code,returned,passed:!returned&&code===expected});
 }
 console.log(JSON.stringify({result:'LOCAL_LIVE_MEMORY_ISOLATION',at:new Date().toISOString(),probes,passed:probes.every(x=>x.passed),providerCalled:false,messageSent:false,readOnly:true,productionTouched:false}));
}finally{await pool.end();}
