import fs from'node:fs';import path from'node:path';import crypto from'node:crypto';import{createRequire}from'node:module';
import{applyMigrations}from'../apps/api/src/migrations.mjs';
import{createAgentAccountService}from'../apps/api/src/agent-account-service.mjs';import{PostgresAgentAccountRepository}from'../apps/api/src/agent-account-repository.mjs';
import{PostgresAgentInteractionRepository}from'../apps/api/src/agent-interaction-repository.mjs';import{bootstrapAgentInteractions}from'../apps/api/src/agent-interaction-bootstrap.mjs';import{createAgentInteractionService}from'../apps/api/src/agent-interaction-service.mjs';
import{createAgentRuntimeServices}from'../apps/api/src/agent-runtime-services.mjs';import{createAgentInteractionWorker}from'../apps/api/src/agent-interaction-worker.mjs';
import{createUnifiedAgentArchitecture}from'../apps/api/src/agent-unified-architecture.mjs';import{validateConversationOutput,validateConversationAttempt}from'../apps/api/src/agent-interaction-conversation.mjs';
import{PostgresAgentProviderGatewayRepository}from'../apps/api/src/agent-provider-gateway-repository.mjs';import{createAgentSecretVault}from'../apps/api/src/agent-secret-vault.mjs';import{qqSignature}from'../apps/api/src/qq-admin-protocol.mjs';import{interactionId}from'../apps/api/src/agent-interaction-contracts.mjs';
const requireApi=createRequire(new URL('../apps/api/package.json',import.meta.url)),{Pool}=requireApi('pg'),Fastify=requireApi('fastify'),s=JSON.parse(fs.readFileSync('/config/api.private.json','utf8'));
if(s.schemaVersion!=='qq-unified-live-api-v1'||!/^qq_unified_live_[a-f0-9]{32}$/.test(s.labId)||new URL(s.databaseUrl).hostname!=='postgres'||s.callLimit>16)throw Error('ISOLATED_UNIFIED_LAB_REQUIRED');
// Optional, separately approved local test allowance. Never changes the original
// provider budget, key, ledger or fixture config; a total cap still applies.
let callExtension=null;
try{callExtension=JSON.parse(fs.readFileSync('/config/call-extension.private.json','utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
if(callExtension&&(callExtension.schemaVersion!=='local-unified-call-extension-v1'||callExtension.labId!==s.labId||callExtension.baselineCalls!==16||s.callLimit!==16||callExtension.additionalCalls!==4||!Number.isFinite(Date.parse(callExtension.expiresAt))))throw Error('LOCAL_CALL_EXTENSION_INVALID');
const currentCallLimit=()=>s.callLimit+(callExtension&&Date.now()<Date.parse(callExtension.expiresAt)?callExtension.additionalCalls:0);
const pool=new Pool({connectionString:s.databaseUrl,max:12,statement_timeout:10000}),root=path.resolve(import.meta.dirname,'..');let worker,app,stopping=false;
const code=e=>/^[A-Z0-9_]{1,100}$/.test(e.code??'')?e.code:'LOCAL_UNIFIED_FAILED',log=v=>console.log(JSON.stringify({at:new Date().toISOString(),...v}));
async function main(){
 await applyMigrations(pool,path.join(root,'apps/api/migrations'));
 const repository=new PostgresAgentInteractionRepository(pool),runtime=createAgentRuntimeServices({pool,env:{AGENT_SECRET_ENCRYPTION_KEY:s.masterKey},responseSchemas:{'agent.conversation.completion@1':validateConversationOutput,'agent.conversation.attempt@1':validateConversationAttempt}});
 let state=(await pool.query('SELECT user_id id,operator_user_id owner FROM agent_accounts WHERE provision_key=$1',[s.labId])).rows[0];
 if(!state){const owner=crypto.randomUUID();await pool.query("INSERT INTO users(id,display_name,role) VALUES($1,'Unified local acceptance operator','admin')",[owner]);const a=await createAgentAccountService({repository:new PostgresAgentAccountRepository(pool),authorizeOperator:async()=>true}).provision({userId:owner},{provisionKey:s.labId,displayName:'小墨鱼',handle:'unified-qq-'+s.labId.slice(-12),badgeLabel:'AI 助手',operatorLabel:'Local acceptance',capabilities:['blog:auto-publish'],metadata:{localAcceptance:true}});state={id:a.agentUserId,owner};await pool.query('INSERT INTO agent_blog_automation_settings(agent_user_id,enabled,model,topic_scope,updated_by_user_id)VALUES($1,false,$2,$3,$4)',[state.id,s.modelId,'本地统一架构验收；不创建计划',owner]);}
 await bootstrapAgentInteractions({repository,runtimeRepository:runtime.runtimeRepository,agentId:state.id});
 const governance=new PostgresAgentProviderGatewayRepository(pool),vault=createAgentSecretVault({masterKey:s.masterKey});
 if(!(await pool.query("SELECT 1 FROM agent_provider_secrets WHERE agent_user_id=$1 AND provider='deepseek'",[state.id])).rowCount){const e=vault.encrypt(state.id,'deepseek',s.modelKey);await pool.query("INSERT INTO agent_provider_secrets(agent_user_id,provider,ciphertext,nonce,auth_tag,key_fingerprint,key_last_four,updated_by_user_id)VALUES($1,'deepseek',$2,$3,$4,$5,$6,$7)",[state.id,e.ciphertext,e.nonce,e.authTag,e.fingerprint,e.lastFour,state.owner]);}
 await governance.registerModel({provider:'deepseek',modelId:s.modelId,catalogVersion:1,status:'active',taskClasses:['structured-generation'],supportsJsonSchema:true,maxInputTokens:60000,maxOutputTokens:7000,inputPriceMicrousdPerMillion:300000,outputPriceMicrousdPerMillion:1200000,config:{source:'existing-local-live-acceptance',checkedOn:'2026-11-30'}});
 const control=async operation=>{const body=JSON.stringify({operation,actorId:state.owner,agentUserId:state.id,args:{}}),time=String(Date.now()),id=crypto.randomUUID();const r=await fetch('http://worker:6780/control',{method:'POST',headers:{'content-type':'application/json','x-qq-time':time,'x-qq-request':id,'x-qq-signature':qqSignature(s.secret,time,id,body)},body,signal:AbortSignal.timeout(12000)}),v=await r.json();if(!r.ok)throw Object.assign(Error(),{code:v.error?.code??'QQ_CONTROL_UNAVAILABLE'});return v.data;};
 const baseService=createAgentInteractionService({repository,agentId:state.id,readQQPolicy:async()=>{const v=await control('policy');return{agentId:state.id,botId:v.binding.botId,...v.settings};}});
 // The live lab permits only a harmless own-task query, never real research,
 // publication, schedules or paper work. Production tool descriptors are intact.
 const service={...baseService,async tools(...args){const raw=await baseService.tools(...args);return{...raw,descriptions:raw.descriptions.filter(x=>x.name==='get_agent_work')};}};
 const counts=async()=>({providerCalls:(await pool.query('SELECT count(*)::int n FROM agent_provider_calls p JOIN agent_run_actions a ON a.id=p.action_id JOIN agent_runs r ON r.id=a.run_id WHERE r.agent_user_id=$1',[state.id])).rows[0].n,toolCalls:(await pool.query('SELECT count(*)::int n FROM agent_tool_calls p JOIN agent_run_actions a ON a.id=p.action_id JOIN agent_runs r ON r.id=a.run_id WHERE r.agent_user_id=$1',[state.id])).rows[0].n});
 const gateway={invoke:async args=>{if((await counts()).providerCalls>=currentCallLimit())throw Object.assign(Error(),{code:'LOCAL_LIVE_CALL_LIMIT'});return runtime.providerGateway.invoke(args);}};
 const assembly=createUnifiedAgentArchitecture({pool,repository,service,ports:{...runtime,providerGateway:gateway,conversationAttempts:true},practiceService:{}});await assembly.registerCatalog(state.owner);
 if(!(await pool.query("SELECT 1 FROM agent_capability_grants WHERE agent_user_id=$1 AND capability_key='interaction.get-agent-work' AND status='active'",[state.id])).rowCount)await pool.query("INSERT INTO agent_capability_grants(id,agent_user_id,capability_key,contract_version,scope_json,risk_ceiling,status,granted_by_user_id,reason)VALUES($1,$2,'interaction.get-agent-work',1,'{}','L1','active',$3,'New isolated live acceptance fixture only')",[crypto.randomUUID(),state.id,state.owner]);
 const localControl=async row=>{
  const text=row.input_json.message,access={origin:row.origin_json,interactionId:row.id},prefix=s.marker+' ';let operation;
  for(const name of['设置偏好','更正偏好','撤回偏好','设置到期偏好'])if(text.startsWith(prefix+'【'+name+'】'))operation=name;
  if(!operation)return;
  const items=(await assembly.memory.list(access)).items.filter(x=>x.kind==='preference'&&['active','proposed'].includes(x.state)),current=items.at(-1),value=operation==='更正偏好'?'我希望每次回复末尾加上“尾标8356”。':'我希望每次回复末尾加上“尾标4729”。';
  const command=(op,fields)=>assembly.memory.execute(access,{schemaVersion:'agent-memory-command-v1',requestId:interactionId([row.id,'local-explicit-control',op]),operation:op,...fields});
  // Only a current, marker-scoped, real QQ statement can supply authority. The
  // model and native quote are never used to confirm a candidate.
  if(operation==='撤回偏好'){if(!current)throw Object.assign(Error(),{code:'LOCAL_PREFERENCE_REQUIRED'});await command('revoke',{memoryId:current.memoryId,expectedRevision:current.revision});}
  else{
   if(!text.includes(value)||!text.includes('请记住并确认使用'))throw Object.assign(Error(),{code:'LOCAL_EXPLICIT_CONFIRMATION_REQUIRED'});
   const proposal=await command(current?'correct':'propose',{...(current?{memoryId:current.memoryId}:{}),expectedRevision:current?.revision??0,sourceInteractionId:row.id,value,...(operation==='设置到期偏好'?{expiresAt:new Date(Date.now()+60000).toISOString()}:{})});
   await command('confirm',{memoryId:proposal.memoryId,expectedRevision:proposal.appliedRevision});
  }
  log({event:'local-explicit-memory-control',interactionId:row.id,operation});
 };
 const checked=async(row,options)=>{if(row.channel!=='qq'||!row.input_json.message.startsWith(s.marker+' '))throw Object.assign(Error(),{code:'LOCAL_NEW_MESSAGE_ONLY'});await localControl(row);return assembly.conversation(row,options);};
 worker=createAgentInteractionWorker({repository,service,conversation:checked,agentId:state.id,log});
 app=Fastify({logger:false});const auth=async req=>{if(req.headers.authorization!=='Bearer '+s.browserToken)throw Object.assign(Error(),{statusCode:401});req.actor={userId:state.owner,profile:{role:'admin'}};};
 assembly.registerCompatibilityRoutes(app,{requireAuth:auth,channelSecret:s.secret});
 app.get('/lab/state',{preHandler:auth},async()=>({labId:s.labId,agentId:state.id,ownerId:state.owner,marker:s.marker,paperEnabled:false,provider:{calls:(await counts()).providerCalls,limit:currentCallLimit()},toolCalls:(await counts()).toolCalls,interactions:(await pool.query("SELECT id,channel,kind,state,error_code,created_at,run_id FROM agent_interactions WHERE agent_user_id=$1 ORDER BY created_at",[state.id])).rows}));
 await app.listen({host:'0.0.0.0',port:3090});log({event:'local-unified-api-ready',agentId:state.id,paperEnabled:false});
 while(!stopping){await worker.tick('message');await new Promise(r=>setTimeout(r,500));}
}
const stop=()=>{stopping=true;worker?.stop();};process.once('SIGINT',stop);process.once('SIGTERM',stop);
main().catch(e=>{log({event:'local-unified-api-failed',code:code(e)});process.exitCode=1;}).finally(async()=>{await app?.close();await pool.end();});
