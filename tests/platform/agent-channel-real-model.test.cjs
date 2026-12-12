const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {randomUUID,randomBytes,createHash}=require('node:crypto'),h=require('./support/researcher-qa-db.cjs');
const live=h.enabled&&process.env.AGENT_CONTEXT_LIVE_MODEL==='1'&&!!process.env.AGENT_CONTEXT_MODEL_FILE;

test('explicit real-model local acceptance: current and quoted nonces remain distinct through V2', {skip:!live,timeout:180000},async t=>{
 const settings=JSON.parse(fs.readFileSync(process.env.AGENT_CONTEXT_MODEL_FILE,'utf8'));
 assert.equal(settings.schemaVersion,'agent-context-live-model-v1');assert.equal(settings.modelId,'deepseek-flash');assert(settings.modelKey.length>=16);
 const {admin:db}=await h.setup();t.after(()=>db.end());const load=h.load;
 const {createAgentAccountService}=await load('agent-account-service.mjs'),{PostgresAgentAccountRepository}=await load('agent-account-repository.mjs');
 const {PostgresAgentRuntimeRepository}=await load('agent-runtime-repository.mjs'),{PostgresAgentInteractionRepository}=await load('agent-interaction-repository.mjs');
 const {createAgentInteractionService}=await load('agent-interaction-service.mjs'),{bootstrapAgentInteractions}=await load('agent-interaction-bootstrap.mjs');
 const {createAgentMemoryReadOnlyService}=await load('agent-memory-readonly.mjs'),{createAgentContextService}=await load('agent-context-service.mjs');
 const {createAgentChannelMessageService}=await load('agent-channel-message-service.mjs'),{AGENT_CONTEXT_CONVERSATION_WORKFLOW}=await load('agent-context-conversation.mjs');
 const {createAgentConversationExecutor,validateConversationOutput,validateConversationAttempt}=await load('agent-interaction-conversation.mjs');
 const {PostgresAgentProviderGatewayRepository}=await load('agent-provider-gateway-repository.mjs'),{createAgentProviderGateway}=await load('agent-provider-gateway.mjs');
 const {createAgentSecretVault}=await load('agent-secret-vault.mjs'),{createAgentRuntimePolicyService}=await load('agent-runtime-policy-service.mjs');
 const {createAgentDeepSeekProviderAdapter}=await load('agent-deepseek-provider-adapter.mjs');
 const owner=randomUUID(),caller=randomUUID();await db.query("INSERT INTO users(id,display_name,role)VALUES($1,'Live model local operator','admin'),($2,'Live model local caller','user')",[owner,caller]);
 const account=await createAgentAccountService({repository:new PostgresAgentAccountRepository(db),authorizeOperator:async()=>true}).provision({userId:owner},{provisionKey:'live-model-'+randomUUID(),displayName:'小墨鱼',handle:'live-'+randomBytes(6).toString('hex'),badgeLabel:'AI 助手',operatorLabel:'Local live model acceptance',capabilities:['blog:auto-publish'],metadata:{}});
 const agentId=account.agentUserId,runtime=new PostgresAgentRuntimeRepository(db),repository=new PostgresAgentInteractionRepository(db);
 await bootstrapAgentInteractions({repository,runtimeRepository:runtime,agentId});const registered=await runtime.registerWorkflow({actorUserId:owner,manifest:AGENT_CONTEXT_CONVERSATION_WORKFLOW});if(registered.status==='draft')await runtime.activateWorkflow(AGENT_CONTEXT_CONVERSATION_WORKFLOW.workflowKey,3);
 await db.query('INSERT INTO agent_blog_automation_settings(agent_user_id,model,topic_scope,updated_by_user_id) VALUES($1,$2,$3,$4)',[agentId,settings.modelId,'Isolated live model only; no scheduler',owner]);
 const interaction=createAgentInteractionService({repository,agentId,readQQPolicy:async()=>{throw Error('QQ_NOT_CONNECTED');}});
 const memory=createAgentMemoryReadOnlyService({pool:db,interactionService:interaction}),context=createAgentContextService({pool:db,interactionService:interaction,memoryService:memory,repository});
 const channels=createAgentChannelMessageService({repository,interactionService:interaction,contextService:context});
 const governance=new PostgresAgentProviderGatewayRepository(db),vault=createAgentSecretVault({masterKey:settings.masterKey});
 // Official peak/no-cache prices are a conservative budget valuation, not an
 // assertion that the provider invoice uses peak rates or ignores cache hits.
 await governance.registerModel({provider:'deepseek',modelId:settings.modelId,catalogVersion:1,status:'active',taskClasses:['structured-generation'],supportsJsonSchema:true,maxInputTokens:60000,maxOutputTokens:7000,
  inputPriceMicrousdPerMillion:300000,outputPriceMicrousdPerMillion:1200000,config:{source:'https://api-docs.deepseek.com/quick_start/pricing/',checkedOn:'2026-11-29',valuation:'peak-no-cache-upper-bound'}});
 const encrypted=vault.encrypt(agentId,'deepseek',settings.modelKey);
 await db.query("INSERT INTO agent_provider_secrets(agent_user_id,provider,ciphertext,nonce,auth_tag,key_fingerprint,key_last_four,updated_by_user_id)VALUES($1,'deepseek',$2,$3,$4,$5,$6,$7)",[agentId,encrypted.ciphertext,encrypted.nonce,encrypted.authTag,encrypted.fingerprint,encrypted.lastFour,owner]);
 const observations=[];
 const adapter=createAgentDeepSeekProviderAdapter({fetchImpl:async(url,options)=>{
  assert.equal(url,'https://api.deepseek.com/chat/completions');assert(observations.length<settings.callLimit);
  const response=await fetch(url,{...options,redirect:'error'}),body=await response.clone().json().catch(()=>null);
  observations.push({httpStatus:response.status,model:body?.model??null,finishReason:body?.choices?.[0]?.finish_reason??null,usage:body?.usage??null});
  return response;
 }});
 const gateway=createAgentProviderGateway({runtimeRepository:runtime,governanceRepository:governance,policyService:createAgentRuntimePolicyService({pool:db}),secretVault:vault,
  responseSchemas:{'agent.conversation.completion@1':validateConversationOutput,'agent.conversation.attempt@1':validateConversationAttempt},adapters:{deepseek:adapter}});
 const providerGateway={invoke:async args=>{if(observations.length>=settings.callLimit)throw Object.assign(Error('LOCAL_LIVE_CALL_LIMIT'),{code:'LOCAL_LIVE_CALL_LIMIT'});return gateway.invoke(args);}};
 const execute=createAgentConversationExecutor({repository,service:interaction,ports:{runtimeRepository:runtime,providerGateway,conversationAttempts:true},practiceService:{},platformTools:null,contextMode:'unified',contextService:context});
 const thread=randomUUID();
 async function ask(message,replyTo){
  const input={schemaVersion:'agent-web-message-v2',requestId:randomUUID(),conversationId:thread,message,...(replyTo?{replyTo}:{})};
  const receipt=await channels.webReceive({userId:caller,profile:{role:'user'}},input);
  const row=await repository.claim(agentId,'message');assert.equal(row.id,receipt.id);
  const value=await execute(row);await repository.settle(row,{result:value});return {row:await repository.get(row.id),value,input};
 }
 const firstNonce=randomBytes(6).toString('hex').toUpperCase(),secondNonce=randomBytes(6).toString('hex').toUpperCase();
 const first=await ask('这是普通文字验收，不要调用任何工具。项目甲的暗号是 '+firstNonce+'。请只回复：甲暗号='+firstNonce);
 assert(first.value.reply.includes(firstNonce));
 const second=await ask('这是普通文字验收，不要调用任何工具。项目乙的暗号是 '+secondNonce+'。请只回复：乙暗号='+secondNonce);
 assert(second.value.reply.includes(secondNonce));
 const quoted=await ask('不要调用工具。请只返回被引用消息中项目甲的暗号，不要返回最近一条项目乙的暗号，不要解释。',{kind:'conversation',interactionId:first.row.id,part:'reply'});
 assert(quoted.value.reply.includes(firstNonce));assert(!quoted.value.reply.includes(secondNonce));
 const projection=await context.assemble({origin:quoted.row.origin_json,interactionId:quoted.row.id});assert.equal(projection.quote.state,'resolved');
 const before=observations.length,duplicate=await channels.webReceive({userId:caller,profile:{role:'user'}},quoted.input);assert.equal(duplicate.id,quoted.row.id);assert.equal(duplicate.state,'completed');assert.equal(await repository.claim(agentId,'message'),null);assert.equal(observations.length,before);
 const usage=(await db.query('SELECT sum(charged_provider_calls)::int AS calls,sum(charged_input_tokens)::bigint AS input_tokens,sum(charged_output_tokens)::bigint AS output_tokens,sum(charged_cost_microusd)::bigint AS budget_cost_microusd FROM agent_budget_reservations WHERE agent_user_id=$1',[agentId])).rows[0];
 assert.equal(usage.calls,observations.length);assert(observations.every(x=>x.httpStatus===200&&x.finishReason==='stop'&&x.usage));
 assert.equal((await db.query('SELECT count(*)::int AS n FROM agent_tool_calls c JOIN agent_run_actions a ON a.id=c.action_id WHERE a.run_id IN(SELECT id FROM agent_runs WHERE agent_user_id=$1)',[agentId])).rows[0].n,0);
 console.log(JSON.stringify({result:'AGENT_CONTEXT_REAL_MODEL_ACCEPTED',requestedModel:settings.modelId,realProviderCalls:observations.length,callLimit:settings.callLimit,observations,usage,
  citedSourceMatched:true,recentDistractorRejected:true,duplicateProviderCalls:0,realQQTested:false,oldTasksRetried:false,productionTouched:false}));
});
