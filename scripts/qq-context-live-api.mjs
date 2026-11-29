import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import{createRequire}from'node:module';
const requireApi=createRequire(new URL('../apps/api/package.json',import.meta.url)),pg=requireApi('pg'),Fastify=requireApi('fastify');
import {applyMigrations}from'../apps/api/src/migrations.mjs';
import {createAgentAccountService}from'../apps/api/src/agent-account-service.mjs';import{PostgresAgentAccountRepository}from'../apps/api/src/agent-account-repository.mjs';
import {PostgresAgentRuntimeRepository}from'../apps/api/src/agent-runtime-repository.mjs';import{PostgresAgentInteractionRepository}from'../apps/api/src/agent-interaction-repository.mjs';
import {bootstrapAgentInteractions}from'../apps/api/src/agent-interaction-bootstrap.mjs';import{createAgentInteractionService}from'../apps/api/src/agent-interaction-service.mjs';
import {createAgentMemoryReadOnlyService}from'../apps/api/src/agent-memory-readonly.mjs';import{createAgentContextService}from'../apps/api/src/agent-context-service.mjs';
import {createAgentChannelMessageService}from'../apps/api/src/agent-channel-message-service.mjs';import{registerAgentChannelMessageRoutes}from'../apps/api/src/agent-channel-message-routes.mjs';
import {registerAgentInteractionRoutes}from'../apps/api/src/agent-interaction-routes.mjs';
import {AGENT_CONTEXT_CONVERSATION_WORKFLOW}from'../apps/api/src/agent-context-conversation.mjs';import{createAgentConversationExecutor,validateConversationOutput,validateConversationAttempt}from'../apps/api/src/agent-interaction-conversation.mjs';
import {createAgentInteractionWorker}from'../apps/api/src/agent-interaction-worker.mjs';import{createAgentRuntimeServices}from'../apps/api/src/agent-runtime-services.mjs';
import {PostgresAgentProviderGatewayRepository}from'../apps/api/src/agent-provider-gateway-repository.mjs';import{createAgentSecretVault}from'../apps/api/src/agent-secret-vault.mjs';
import {qqSignature}from'../apps/api/src/qq-admin-protocol.mjs';
const s=JSON.parse(fs.readFileSync('/config/api.private.json','utf8'));
if(s.schemaVersion!=='qq-context-live-api-v1'||!/^qq_context_live_[a-f0-9]{32}$/.test(s.labId)||new URL(s.databaseUrl).hostname!=='postgres'||!new URL(s.databaseUrl).pathname.startsWith('/qa_ledger_test_')||s.callLimit>8)throw Error('LOCAL_LIVE_SCOPE_REQUIRED');
const pool=new pg.Pool({connectionString:s.databaseUrl,max:10,connectionTimeoutMillis:5000,statement_timeout:10000}),root=path.resolve(import.meta.dirname,'..');
const log=value=>console.log(JSON.stringify({at:new Date().toISOString(),...value}));
let app,worker,stopping=false;
async function main(){
 await applyMigrations(pool,path.join(root,'apps/api/migrations'));const repository=new PostgresAgentInteractionRepository(pool),runtimeRepository=new PostgresAgentRuntimeRepository(pool);
 let state=(await pool.query('SELECT user_id AS id,operator_user_id AS owner FROM agent_accounts WHERE provision_key=$1',[s.labId])).rows[0];
 if(!state){
  const owner=crypto.randomUUID();await pool.query("INSERT INTO users(id,display_name,role)VALUES($1,'Local real QQ acceptance operator','admin')",[owner]);
  const account=await createAgentAccountService({repository:new PostgresAgentAccountRepository(pool),authorizeOperator:async()=>true}).provision({userId:owner},{provisionKey:s.labId,displayName:'小墨鱼',handle:'real-qq-'+s.labId.slice(-12),badgeLabel:'AI 助手',operatorLabel:'Local acceptance',capabilities:['blog:auto-publish'],metadata:{localAcceptance:true}});
  state={id:account.agentUserId,owner};await pool.query('INSERT INTO agent_blog_automation_settings(agent_user_id,enabled,model,topic_scope,updated_by_user_id)VALUES($1,false,$2,$3,$4)',[state.id,s.modelId,'本地真实引用验收；不创建计划',owner]);
 }
 await bootstrapAgentInteractions({repository,runtimeRepository,agentId:state.id});const definition=await runtimeRepository.registerWorkflow({actorUserId:state.owner,manifest:AGENT_CONTEXT_CONVERSATION_WORKFLOW});if(definition.status==='draft')await runtimeRepository.activateWorkflow(AGENT_CONTEXT_CONVERSATION_WORKFLOW.workflowKey,3);
 const governance=new PostgresAgentProviderGatewayRepository(pool),vault=createAgentSecretVault({masterKey:s.masterKey});
 if(!(await pool.query("SELECT 1 FROM agent_provider_secrets WHERE agent_user_id=$1 AND provider='deepseek'",[state.id])).rowCount){const e=vault.encrypt(state.id,'deepseek',s.modelKey);await pool.query("INSERT INTO agent_provider_secrets(agent_user_id,provider,ciphertext,nonce,auth_tag,key_fingerprint,key_last_four,updated_by_user_id)VALUES($1,'deepseek',$2,$3,$4,$5,$6,$7)",[state.id,e.ciphertext,e.nonce,e.authTag,e.fingerprint,e.lastFour,state.owner]);}
 await governance.registerModel({provider:'deepseek',modelId:s.modelId,catalogVersion:1,status:'active',taskClasses:['structured-generation'],supportsJsonSchema:true,maxInputTokens:60000,maxOutputTokens:7000,inputPriceMicrousdPerMillion:300000,outputPriceMicrousdPerMillion:1200000,config:{valuation:'official-peak-no-cache-upper-bound',checkedOn:'2026-11-29'}});
 const control=async operation=>{
  const body=JSON.stringify({operation,actorId:state.owner,agentUserId:state.id,args:{}}),time=String(Date.now()),id=crypto.randomUUID();
  const r=await fetch('http://worker:6780/control',{method:'POST',headers:{'content-type':'application/json','x-qq-time':time,'x-qq-request':id,'x-qq-signature':qqSignature(s.secret,time,id,body)},body,signal:AbortSignal.timeout(12000)}),v=await r.json();
  if(!r.ok)throw Object.assign(Error(),{code:v.error?.code??'QQ_CONTROL_UNAVAILABLE',statusCode:r.status});return v.data;
 };
 const service=createAgentInteractionService({repository,agentId:state.id,readQQPolicy:async()=>{const v=await control('policy');if(v.binding?.executionMode!=='agent')throw Error('LOCAL_AGENT_BINDING_REQUIRED');return{agentId:state.id,botId:v.binding.botId,...v.settings};}});
 const memory=createAgentMemoryReadOnlyService({pool,interactionService:service}),context=createAgentContextService({pool,interactionService:service,memoryService:memory,repository});
 const runtime=createAgentRuntimeServices({pool,env:{AGENT_SECRET_ENCRYPTION_KEY:s.masterKey},responseSchemas:{'agent.conversation.completion@1':validateConversationOutput,'agent.conversation.attempt@1':validateConversationAttempt}});
 const counts=async()=>(await pool.query('SELECT count(*)::int AS calls FROM agent_provider_calls c JOIN agent_run_actions a ON a.id=c.action_id JOIN agent_runs r ON r.id=a.run_id WHERE r.agent_user_id=$1',[state.id])).rows[0];
 const gateway={invoke:async args=>{if((await counts()).calls>=s.callLimit)throw Object.assign(Error('LOCAL_LIVE_CALL_LIMIT'),{code:'LOCAL_LIVE_CALL_LIMIT'});return runtime.providerGateway.invoke(args);}};
 const conversation=createAgentConversationExecutor({repository,service,ports:{...runtime,providerGateway:gateway,conversationAttempts:true},practiceService:{},platformTools:null,contextMode:'unified',contextService:context});
 const checked=async(row,options)=>{if(!row.input_json.message.includes(s.marker)||row.channel!=='qq')throw Object.assign(Error('LOCAL_LIVE_NEW_MESSAGE_ONLY'),{code:'LOCAL_LIVE_NEW_MESSAGE_ONLY'});return conversation(row,options);};
 worker=createAgentInteractionWorker({repository,service,conversation:checked,agentId:state.id,log});
 app=Fastify({logger:false});const auth=async req=>{if(req.headers.authorization!=='Bearer '+s.browserToken)throw Object.assign(Error('AUTH_REQUIRED'),{statusCode:401});req.actor={userId:state.owner,profile:{role:'admin'}};};
 registerAgentInteractionRoutes(app,{service,requireAuth:auth,channelSecret:s.secret});registerAgentChannelMessageRoutes(app,{service:createAgentChannelMessageService({repository,interactionService:service,contextService:context}),requireAuth:auth,channelSecret:s.secret});
 app.get('/lab/state',{preHandler:auth},async()=>({labId:s.labId,agentId:state.id,ownerId:state.owner,marker:s.marker,paperEnabled:false,provider:{...await counts(),limit:s.callLimit},interactions:(await pool.query("SELECT id,channel,state,error_code,created_at,run_id FROM agent_interactions WHERE agent_user_id=$1 ORDER BY created_at",[state.id])).rows}));
 await app.listen({port:3090,host:'0.0.0.0'});log({event:'local-live-api-ready',agentId:state.id,model:s.modelId,paperEnabled:false});
 while(!stopping){await worker.tick('message');await new Promise(r=>setTimeout(r,500));}
}
const stop=()=>{stopping=true;worker?.stop();};process.once('SIGTERM',stop);process.once('SIGINT',stop);
main().catch(e=>{log({event:'local-live-api-failed',code:/^[A-Z0-9_]{1,100}$/.test(e.code??'')?e.code:'LOCAL_LIVE_API_FAILED'});process.exitCode=1;}).finally(async()=>{await app?.close();await pool.end();});
