const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{createRequire}=require('node:module');
module.exports=async({t,fixture,db,repo,runtime,load})=>{
 const{createUnifiedAgentArchitecture}=await load('agent-unified-architecture.mjs');
 const{UNIFIED_INTERACTION_TOOLS}=await load('agent-unified-tool-invocation.mjs');
 const{PostgresAgentToolGatewayRepository}=await load('agent-tool-gateway-repository.mjs'),{createAgentRuntimePolicyService}=await load('agent-runtime-policy-service.mjs');
 const{createGovernedAgentContextService}=await load('agent-memory-governed-context.mjs'),{createAgentContextService}=await load('agent-context-service.mjs');
 const{createAgentMemoryWebAccess}=await load('agent-memory-web-access.mjs');
 const configure=async(f,providerGateway={},memoryControls=false,options={})=>{
  const platformTools={descriptions:UNIFIED_INTERACTION_TOOLS.filter(x=>['search_capabilities','get_capability','open_capability','get_my_learning_data'].includes(x.name)).map(x=>({name:x.name})),execute:async(actor,name,args)=>({name,result:{actor:actor.userId,...args},...(name==='open_capability'?{action:{kind:'navigate',capabilityId:'test',route:'/tools/test',title:'Test'},result:{status:'navigation_requested'}}:{})})};
  const ports={runtimeRepository:runtime,toolRepository:new PostgresAgentToolGatewayRepository(db),policyService:createAgentRuntimePolicyService({pool:db}),providerGateway,conversationAttempts:true};
  const assembly=createUnifiedAgentArchitecture({pool:db,repository:repo,service:f.interaction,ports,platformTools,practiceService:{},memoryControls,...options});
  await assembly.registerCatalog(f.owner);
  return{assembly,ports};
 };
 const grant=async f=>{for(const tool of UNIFIED_INTERACTION_TOOLS)await db.query("INSERT INTO agent_capability_grants(id,agent_user_id,capability_key,contract_version,scope_json,risk_ceiling,status,granted_by_user_id,reason)VALUES($1,$2,$3,1,'{}','L2','active',$4,'Disposable acceptance fixture only')",[randomUUID(),f.agentId,tool.capabilityKey,f.owner]);};
 await t.test('workspace and HTTP routes use real actor-bound scopes, explicit confirmation and source traces',async()=>{
  const f=await fixture(),m=await f.message(),{assembly}=await configure(f),access=createAgentMemoryWebAccess({pool:db,agentId:f.agentId});
  const actor={userId:f.user,profile:{role:'user'}},query={scope:'conversation',interactionId:m.id};
  assert.deepEqual(await access({actor,query}),m.access);
  await assert.rejects(access({actor:{...actor,userId:f.other},query}),{code:'AGENT_MEMORY_NOT_FOUND'});
  await assert.rejects(access({actor,query:{...query,origin:m.access.origin}}),{code:'AGENT_MEMORY_ACCESS_INVALID'});
  const requireApi=createRequire('/app/apps/api/package.json'),app=requireApi('fastify')();t.after(()=>app.close());
  assembly.registerCompatibilityRoutes(app,{requireAuth:async req=>{req.actor=actor;},channelSecret:'ba'.repeat(32)});
  const url='/v1/me/agent/memory/workspace?'+new URLSearchParams(query);
  const view=await app.inject({url});assert.equal(view.statusCode,200);assert.equal(view.headers['cache-control'],'no-store');assert.equal(view.json().data.declaration.text,'我喜欢简短回答');
  const proposal=await app.inject({method:'POST',url:'/v1/me/agent/memory/commands?'+new URLSearchParams(query),payload:f.proposal(m)});assert.equal(proposal.statusCode,200);const item=proposal.json().data;
  const confirmation=await app.inject({method:'POST',url:'/v1/me/agent/memory/commands?'+new URLSearchParams(query),payload:f.command('confirm',item.memoryId,1)});assert.equal(confirmation.statusCode,200);
  const explanation=await app.inject({url:'/v1/me/agent/memory/'+item.memoryId+'?'+new URLSearchParams(query)});assert.equal(explanation.json().data.events.length,2);assert.equal(explanation.json().data.source.interactionId,m.id);
  const denied=await app.inject({url:'/v1/me/agent/memory/workspace?scope=operator'});assert.equal(denied.statusCode,403);
  const op=await assembly.memory.workspace(f.operator);assert.equal(op.scope,'operator');assert.equal(op.declaration,null);assert.equal(op.items.length,0);
  const posted=await app.inject({method:'POST',url:'/v1/me/assistant/messages',payload:{requestId:randomUUID(),conversationId:randomUUID(),message:'本地新消息'}});assert.equal(posted.statusCode,200);assert.equal(posted.json().data.interaction.state,'queued');
  const toolDenied=await app.inject({method:'POST',url:'/v1/me/agent/tools',payload:{name:'search_capabilities',arguments:{q:'test'}}});assert.equal(toolDenied.statusCode,200,toolDenied.body);
 });
 await t.test('confirmed preference auto-injection is scoped, bounded and revoked/expired snapshots fail revalidation',async()=>{
  const f=await fixture(),m=await f.message(),p=await f.service.execute(m.access,f.proposal(m,{expiresAt:new Date(Date.now()+5000).toISOString()}));
  const context=createGovernedAgentContextService({managementService:f.service,contextService:createAgentContextService({pool:db,repository:repo,interactionService:f.interaction,memoryService:f.service.governedMemoryService})});
  assert.equal((await context.assemble(m.access)).preferenceData.items.length,0);
  await f.service.execute(m.access,f.command('confirm',p.memoryId,1));const active=await context.assemble(m.access);assert.equal(active.preferenceData.items[0].value,'我喜欢简短回答');assert.equal(active.preferenceData.items[0].source.interactionId,m.id);
  assert.equal((await context.revalidate(m.access,active)).preferenceData.items.length,1);
  f.advance(10000);await assert.rejects(context.revalidate(m.access,active),{code:'AGENT_CONTEXT_SOURCE_CHANGED'});
  const changed=await context.assemble(m.access);assert.equal(changed.preferenceData.items.length,0);
  const other=await f.message('其他用户',f.origin(f.other));assert.equal((await context.assemble(other.access)).preferenceData.items.length,0);
  const p2=await f.service.execute(m.access,f.proposal(m));await f.service.execute(m.access,f.command('confirm',p2.memoryId,1));const inflight=await context.assemble(m.access);await f.service.execute(m.access,f.command('revoke',p2.memoryId,2));await assert.rejects(context.revalidate(m.access,inflight),{code:'AGENT_CONTEXT_SOURCE_CHANGED'});
 });
 await t.test('all eight compatibility entries execute through real tool stages; receipts and task ids replay once',async()=>{
  const f=await fixture(),m=await f.message(),{assembly}=await configure(f);
  const before=(await db.query('SELECT count(*)::int n FROM agent_capability_grants WHERE agent_user_id=$1',[f.agentId])).rows[0].n;
  await assembly.registerCatalog(f.owner);assert.equal((await db.query('SELECT count(*)::int n FROM agent_capability_grants WHERE agent_user_id=$1',[f.agentId])).rows[0].n,before);
  await assert.rejects(runtime.createRun({agentUserId:f.agentId,workflowKey:'interaction.get-agent-work',workflowVersion:1,triggerKind:'manual',idempotencyKey:randomUUID()}),{code:'AGENT_RUNTIME_CAPABILITY_MISSING'});
  await grant(f);await f.interaction.configureParticipant(f.operator.actor,{channel:'web',actorRef:f.user,canInvoke:true,expectedRevision:0});
  const inputs={search_capabilities:{q:'test'},get_capability:{capabilityId:'test'},open_capability:{capabilityId:'test'},get_my_learning_data:{view:'summary'},get_agent_work:{view:'tasks'},github_answer_question:{question:'实现如何工作？',repositoryUrl:'https://github.com/owner/project'},github_search_projects:{topic:'寻找 DOM selector 工具'},github_write_article:{topic:'介绍工具',repositoryUrl:'https://github.com/owner/project'}};
  for(const tool of UNIFIED_INTERACTION_TOOLS){const request={binding:{kind:'interaction',interactionId:m.id},requestId:randomUUID(),name:tool.name,args:inputs[tool.name]},first=await assembly.tools.invoke(request),second=await assembly.tools.invoke(request);assert.deepEqual(second,first);assert.equal(first.name,tool.name);if(tool.name==='open_capability')assert.equal(first.result.status,'navigation_requested');if(tool.name.startsWith('github_'))assert(first.task?.id);}
  const calls=(await db.query(`SELECT s.kind,s.stage_key,a.capability_key,t.tool_key,t.usage_json FROM agent_tool_calls t JOIN agent_run_actions a ON a.id=t.action_id JOIN agent_run_stages s ON s.id=a.stage_id JOIN agent_runs r ON r.id=s.run_id WHERE r.agent_user_id=$1`,[f.agentId])).rows;
  assert.equal(calls.length,8);assert(calls.every(x=>x.kind==='tool'&&x.stage_key==='execute'&&x.capability_key===x.tool_key&&x.usage_json.toolCalls===1));assert.equal((await repo.children(m.id)).length,3);
  const denied={binding:{kind:'interaction',interactionId:m.id},requestId:randomUUID(),name:'get_agent_work',args:{view:'tasks'}};await assembly.tools.invoke(denied);
  await db.query("UPDATE agent_capability_grants SET status='revoked',revoked_at=now() WHERE agent_user_id=$1 AND capability_key='interaction.get-agent-work'",[f.agentId]);await assert.rejects(assembly.tools.invoke(denied),{code:'AGENT_RUNTIME_CAPABILITY_MISSING'});
  await db.query("INSERT INTO agent_capability_grants(id,agent_user_id,capability_key,contract_version,scope_json,risk_ceiling,status,granted_by_user_id,reason)VALUES($1,$2,'interaction.get-agent-work',1,'{}','L2','active',$3,'Replacement fixture grant')",[randomUUID(),f.agentId,f.owner]);await assert.rejects(assembly.tools.invoke(denied),{code:'AGENT_POLICY_DENIED'});
 });
 await t.test('controlled entries reject forged leases, unoffered tools, excess ordinals, exhausted budgets and revoked QQ authority',async()=>{
  const f=await fixture(),m=await f.message('QQ',f.qq()),{assembly}=await configure(f);await grant(f);
  const request={binding:{kind:'interaction',interactionId:m.id},requestId:m.id,name:'get_agent_work',args:{view:'tasks'}};
  await assert.rejects(assembly.tools.invoke({...request,parent:{runId:randomUUID(),stageId:randomUUID(),workerId:'forged',leaseToken:randomUUID()}}),{code:'AGENT_UNIFIED_TOOL_PARENT_INVALID'});
  for(const invalid of[{name:'paper.study'},{ordinal:5},{ordinal:2},{binding:{kind:'interaction',interactionId:randomUUID()}}])await assert.rejects(assembly.tools.invoke({...request,...invalid}));
  await assert.rejects(assembly.tools.invoke({...request,name:'search_capabilities'}),{code:'AGENT_UNIFIED_TOOL_SCOPE_DENIED'});
  await assembly.tools.invoke(request);f.disable();await assert.rejects(assembly.tools.invoke(request),{code:'AGENT_INTERACTION_CHANNEL_DENIED'});
  const f2=await fixture(),m2=await f2.message(),configured=await configure(f2);
  const constrained=createUnifiedAgentArchitecture({pool:db,repository:repo,service:f2.interaction,ports:{...configured.ports,toolRepository:new PostgresAgentToolGatewayRepository(db,{agentMonthlyLimit:1})},practiceService:{}});
  const invoke=()=>constrained.tools.invoke({binding:{kind:'interaction',interactionId:m2.id},requestId:randomUUID(),name:'get_agent_work',args:{view:'tasks'}});
  await invoke();await assert.rejects(invoke(),{code:'AGENT_MONTHLY_TOOL_BUDGET_EXCEEDED'});
 });
 await t.test('V4 conversation automatically injects confirmed preference, separates provider/tool leases and checkpoints only fresh context',async()=>{
  const f=await fixture(),m=await f.message(),p=await f.service.execute(m.access,f.proposal(m));await f.service.execute(m.access,f.command('confirm',p.memoryId,1));
  const row=await repo.claim(f.agentId,'message');assert.equal(row.id,m.id);let calls=0,withdraw=false;const requests=[];
  const{PostgresAgentProviderGatewayRepository}=await load('agent-provider-gateway-repository.mjs'),{createAgentProviderGateway}=await load('agent-provider-gateway.mjs'),{createAgentSecretVault}=await load('agent-secret-vault.mjs'),{validateConversationAttempt}=await load('agent-interaction-conversation.mjs');
  const governance=new PostgresAgentProviderGatewayRepository(db),vault=createAgentSecretVault({masterKey:'ed'.repeat(32)}),modelId='fixture-unified-v4';
  await governance.registerModel({provider:'deepseek',modelId,catalogVersion:1,status:'active',taskClasses:['structured-generation'],supportsJsonSchema:true,maxInputTokens:60000,maxOutputTokens:7000,inputPriceMicrousdPerMillion:2000000,outputPriceMicrousdPerMillion:4000000,config:{fixture:true}});
  await db.query("INSERT INTO agent_blog_automation_settings(agent_user_id,model,topic_scope,updated_by_user_id) VALUES($1,$2,'Disposable unchanged-scope fixture',$3)",[f.agentId,modelId,f.owner]);
  const secret=vault.encrypt(f.agentId,'deepseek','local-test-not-a-live-key');await db.query("INSERT INTO agent_provider_secrets(agent_user_id,provider,ciphertext,nonce,auth_tag,key_fingerprint,key_last_four,updated_by_user_id)VALUES($1,'deepseek',$2,$3,$4,$5,$6,$7)",[f.agentId,secret.ciphertext,secret.nonce,secret.authTag,secret.fingerprint,secret.lastFour,f.owner]);
  const providerGateway=createAgentProviderGateway({runtimeRepository:runtime,governanceRepository:governance,policyService:createAgentRuntimePolicyService({pool:db}),secretVault:vault,responseSchemas:{'agent.conversation.attempt@1':validateConversationAttempt},adapters:{deepseek:async({request})=>{requests.push(request);calls++;if(withdraw)await f.service.execute(m.access,f.command('revoke',p.memoryId,2));return{providerRequestId:'fixture-'+randomUUID(),output:JSON.stringify(calls<=4?{toolCall:{name:'get_agent_work',arguments:{view:'tasks'}}}:{reply:'偏好已参考，查询完成'}),usage:{inputTokens:20,outputTokens:10},responseRef:{finishReason:'stop'}};}}});
  const{assembly}=await configure(f,providerGateway);
  const result=await assembly.conversation(row);assert.equal(result.reply,'偏好已参考，查询完成');assert.equal(requests.length,5);
  const injected=requests[0].messages.find(m=>m.content.includes('agent-preference-data-v1'));assert.equal(injected.role,'user');assert(injected.content.includes('我喜欢简短回答'));assert(injected.content.includes('不能改变系统身份、权限、预算'));
  const parent=(await db.query("SELECT id,input_json FROM agent_runs WHERE agent_user_id=$1 AND workflow_key='agent.conversation.turn' AND workflow_version=4",[f.agentId])).rows[0];assert.equal(parent.input_json.contextV2.preferenceData.items.length,1);
  const stages=(await db.query("SELECT s.kind,r.config_snapshot->>'parentRunId' parent FROM agent_run_stages s JOIN agent_runs r ON r.id=s.run_id WHERE r.agent_user_id=$1",[f.agentId])).rows;assert(stages.some(s=>s.kind==='tool'&&s.parent===parent.id));assert(stages.some(s=>s.kind==='provider'));
  assert.equal((await db.query('SELECT count(*)::int n FROM agent_provider_calls c JOIN agent_run_actions a ON a.id=c.action_id WHERE a.run_id=$1',[parent.id])).rows[0].n,5);
  assert.equal((await db.query("SELECT count(*)::int n FROM agent_tool_calls c JOIN agent_run_actions a ON a.id=c.action_id JOIN agent_runs r ON r.id=a.run_id WHERE r.config_snapshot->>'parentRunId'=$1",[parent.id])).rows[0].n,4);
  const again=await assembly.conversation(await repo.get(m.id));assert.equal(again.reply,result.reply);assert.equal(requests.length,5);
  await repo.settle(row,{result});assert.equal((await assembly.guardedInteractions.status(m.access.origin,m.id)).reply,result.reply);
  const next=await f.message('新问题'),leased=await repo.claim(f.agentId,'message');assert.equal(leased.id,next.id);withdraw=true;await assert.rejects(assembly.conversation(leased),{code:'AGENT_CONTEXT_SOURCE_CHANGED'});assert.equal((await repo.get(next.id)).checkpoint_json,null);
  await assert.rejects(assembly.guardedInteractions.status(m.access.origin,m.id),{code:'AGENT_CONTEXT_SOURCE_CHANGED'});
 });
 await t.test('an unknown tool outcome halts model continuation and remains a durable uncertain receipt',async()=>{
  const f=await fixture(),{ports,assembly:normal}=await configure(f);let executions=0,completions=0;const m=await f.message(),row=await repo.get(m.id);
  await assert.rejects(normal.tools.invoke({binding:{kind:'interaction',interactionId:m.id},requestId:randomUUID(),name:'github_write_article',args:{topic:'未授权的隔离夹具写作'}}),{code:'AGENT_INTERACTION_INVOKE_DENIED',uncertain:false});assert.equal((await repo.children(m.id)).length,0);
  await f.interaction.configureParticipant(f.operator.actor,{channel:'web',actorRef:f.user,canInvoke:true,expectedRevision:0});
  const faultRepo=Object.create(repo);faultRepo.attachTask=async(...args)=>{await repo.attachTask(...args);executions++;throw Object.assign(Error('Fixture lost acknowledgement after durable task acceptance'),{code:'FIXTURE_UNKNOWN_OUTCOME'});};
  const{createAgentInteractionService}=await load('agent-interaction-service.mjs'),faultService=createAgentInteractionService({repository:faultRepo,agentId:f.agentId});
  const assembly=createUnifiedAgentArchitecture({pool:db,repository:faultRepo,service:faultService,ports,practiceService:{}}),{createPlatformAssistantService}=await load('platform-assistant.mjs');
  const raw=await faultService.tools(row),requestId=randomUUID(),tools={descriptions:raw.descriptions,execute:(_actor,name,args)=>assembly.tools.invoke({binding:{kind:'interaction',interactionId:m.id},requestId,name,args})};
  const assistant=createPlatformAssistantService({practiceService:{},tools,provider:async()=>{completions++;return{toolCall:{name:'github_search_projects',arguments:{topic:'隔离夹具搜索任务'}}};}});
  const input={requestId:randomUUID(),message:'查找测试工具',context:null};
  for(let i=0;i<2;i++)await assert.rejects(assistant.send({userId:f.user},input),{code:'AGENT_UNIFIED_TOOL_OUTCOME_UNCERTAIN',uncertain:true});
  assert.equal(executions,1);assert.equal(completions,1);assert.equal((await db.query("SELECT count(*)::int n FROM agent_runs WHERE agent_user_id=$1 AND status='uncertain'",[f.agentId])).rows[0].n,1);
  assert.equal((await repo.children(m.id)).length,1);
 });
 await t.test('formal QQ memory controls require a new explicit confirmation, preserve scopes and verify durable receipts without a model',async()=>{
  const f=await fixture(),{assembly}=await configure(f,{},true),o=f.qq();
  async function send(text,origin={...o,eventRef:String(Number(o.eventRef)+Math.floor(Math.random()*9000000))}){
   const accepted=await assembly.channelService.qqReceive(origin,{schemaVersion:'agent-channel-message-v2',requestId:randomUUID(),message:text,replyTo:null,referenceResolution:null,source:{schemaVersion:'qq-message-source-v2',botId:origin.botId,groupId:origin.groupId,userId:origin.actorRef,messageId:origin.eventRef,mentions:[origin.botId],replyMessageId:null}});
   const row=await repo.claim(f.agentId,'message');assert.equal(row.id,accepted.id);const result=await assembly.conversation(row);await repo.settle(row,{result});return{row:await repo.get(row.id),result,origin};
  }
  const p=await send('记忆 设置：我希望回答简短'),r=p.result.memoryControl.receipt,key=r.memoryId.slice(0,8);
  assert.equal((await assembly.memory.preferences({origin:p.origin,interactionId:p.row.id})).items.length,0);
  assert.match(p.result.reply,/另发/);assert.equal((await assembly.channelService.deliveryCheck(p.origin,p.row.id)).reply,p.result.reply);
  const again=await assembly.conversation(p.row);assert.equal(again.memoryControl.receipt.memoryId,r.memoryId);
  assert.equal((await db.query('SELECT count(*)::int n FROM agent_memory_control_events WHERE agent_user_id=$1',[f.agentId])).rows[0].n,1);
  const c=await send('记忆 确认 '+key+'/1');assert.equal(c.result.memoryControl.receipt.appliedState,'active');assert.equal((await assembly.memory.preferences({origin:c.origin,interactionId:c.row.id})).items.length,1);
  await assert.rejects(assembly.channelService.deliveryCheck(p.origin,p.row.id),{code:'AGENT_MEMORY_SOURCE_CHANGED'});
  await assert.rejects(assembly.memoryControl.validate(c.row,{...c.result,reply:'伪造确认'}),{code:'AGENT_MEMORY_RECEIPT_INVALID'});
  const correction=await send('记忆 更正 '+key+'/2：我希望回答详细');assert.equal(correction.result.memoryControl.receipt.appliedState,'proposed');
  const corrected=await send('记忆 确认 '+key+'/3');assert.equal(corrected.result.memoryControl.receipt.appliedRevision,4);
  const revoked=await send('记忆 撤回 '+key+'/4');assert.equal(revoked.result.memoryControl.receipt.appliedState,'revoked');assert.equal((await assembly.memory.preferences({origin:revoked.origin,interactionId:revoked.row.id})).items.length,0);
  const listed=await send('记忆 列表');assert.match(listed.result.reply,/revoked/);assert(!listed.result.reply.includes('回答详细'));
  assert.equal((await db.query('SELECT count(*)::int n FROM agent_provider_calls p JOIN agent_run_actions a ON a.id=p.action_id JOIN agent_runs r ON r.id=a.run_id WHERE r.agent_user_id=$1',[f.agentId])).rows[0].n,0);
  const foreign={...c.row,origin_json:{...c.row.origin_json,actorRef:'52399347',conversationRef:'3922489710:905757031:52399347'}};
  await assert.rejects(assembly.memoryControl.validate(foreign,c.result));
  assert.equal((await db.query('SELECT count(*)::int n FROM agent_memory_preference_versions WHERE agent_user_id=$1',[f.agentId])).rows[0].n,2);
 });
 await t.test('formal application and executor factories share real authenticated memory and v4 wiring without automatic grants',async()=>{
  const f=await fixture(),{createRuntime}=await load('runtime.mjs'),{createAgentInteractionRuntime}=await load('agent-interaction-runtime.mjs');
  const {randomBytes,createHash}=require('node:crypto'),token=randomBytes(32).toString('hex'),device=randomUUID();
  await db.query("INSERT INTO device_grants(id,user_id,device_label,client_kind,scopes,authenticated_at,expires_at)VALUES($1,$2,'Formal isolated acceptance','browser',ARRAY['profile:read'],now(),now()+interval '1 hour')",[device,f.user]);
  await db.query("INSERT INTO access_tokens(id,token_hash,grant_id,expires_at)VALUES($1,$2,$3,now()+interval '1 hour')",[randomUUID(),createHash('sha256').update(token).digest(),device]);
  const env={NODE_ENV:'test',DATABASE_URL:process.env.QA_LEDGER_TEST_URL,OTP_HMAC_KEY:'fixture-only'.repeat(4),PRACTICE_ENABLED:'false',GUESS_BAIKE_AUTOMATION_ENABLED:'false',AGENT_INTERACTIONS_ENABLED:'true',AGENT_INTERACTIONS_AGENT_USER_ID:f.agentId,AGENT_UNIFIED_ARCHITECTURE_MODE:'unified',AGENT_SECRET_ENCRYPTION_KEY:'ce'.repeat(32),AGENT_PLUGINS_DISABLED:'mooyu.github'};
  const application=createRuntime({env,loadTrustedRules:false});let execution,calls=0;const prompts=[];
  const oldOutbox=(await db.query('SELECT id,to_jsonb(o) value FROM agent_runtime_outbox o ORDER BY id')).rows;
  try{
   const before=(await db.query('SELECT count(*)::int n FROM agent_capability_grants WHERE agent_user_id=$1',[f.agentId])).rows[0].n;
   await (await load('agent-interaction-bootstrap.mjs')).bootstrapAgentInteractions({repository:repo,runtimeRepository:runtime,agentId:f.agentId,pluginHost:application.agentInteractionBaseService.pluginHost,unified:true});
   assert.equal((await db.query('SELECT count(*)::int n FROM agent_capability_grants WHERE agent_user_id=$1',[f.agentId])).rows[0].n,before);
   const modelId='fixture-formal-entry',governance=new (await load('agent-provider-gateway-repository.mjs')).PostgresAgentProviderGatewayRepository(db),vault=(await load('agent-secret-vault.mjs')).createAgentSecretVault({masterKey:env.AGENT_SECRET_ENCRYPTION_KEY});
   await governance.registerModel({provider:'deepseek',modelId,catalogVersion:1,status:'active',taskClasses:['structured-generation'],supportsJsonSchema:true,maxInputTokens:60000,maxOutputTokens:7000,inputPriceMicrousdPerMillion:2000000,outputPriceMicrousdPerMillion:4000000,config:{fixture:true}});
   await db.query("INSERT INTO agent_blog_automation_settings(agent_user_id,enabled,model,topic_scope,updated_by_user_id)VALUES($1,false,$2,'Formal isolated acceptance',$3)",[f.agentId,modelId,f.owner]);
   const secret=vault.encrypt(f.agentId,'deepseek','disposable-not-a-real-key');await db.query("INSERT INTO agent_provider_secrets(agent_user_id,provider,ciphertext,nonce,auth_tag,key_fingerprint,key_last_four,updated_by_user_id)VALUES($1,'deepseek',$2,$3,$4,$5,$6,$7)",[f.agentId,secret.ciphertext,secret.nonce,secret.authTag,secret.fingerprint,secret.lastFour,f.owner]);
   execution=createAgentInteractionRuntime({env,pool:application.database.pool,service:application.agentInteractionBaseService,practiceService:application.practiceService,platformTools:application.agentPlatformBaseTools,adapter:async({request})=>{calls++;prompts.push(request.messages);return{providerRequestId:'formal-'+randomUUID(),output:JSON.stringify({reply:'正式入口回答'}),usage:{inputTokens:20,outputTokens:10},responseRef:{finishReason:'stop'}};}});
   const headers={authorization:'Bearer '+token},conversationId=randomUUID();
   const send=async message=>{const r=await application.app.inject({method:'POST',url:'/v1/me/assistant/messages',headers,payload:{requestId:randomUUID(),conversationId,message}});assert.equal(r.statusCode,200,r.body);return r.json().data.interaction.id;};
   const id=await send('记忆 设置：我希望回答简短');assert((await execution.worker.tick('message')).completed);assert.equal(calls,0);
   const scope=new URLSearchParams({scope:'conversation',interactionId:id}),workspace=await application.app.inject({url:'/v1/me/agent/memory/workspace?'+scope,headers});assert.equal(workspace.statusCode,200,workspace.body);const item=workspace.json().data.items[0];assert.equal(item.state,'proposed');
   const confirm=await application.app.inject({method:'POST',url:'/v1/me/agent/memory/commands?'+scope,headers,payload:f.command('confirm',item.memoryId,1)});assert.equal(confirm.statusCode,200,confirm.body);
   const question=await send('正式入口普通问题');assert((await execution.worker.tick('message')).completed);assert.equal(calls,1);assert(prompts[0].some(m=>m.content.includes('我希望回答简短')&&m.content.includes('agent-preference-data-v1')));
   const receipt=await application.app.inject({url:'/v1/me/agent/interactions/'+question,headers});assert.equal(receipt.statusCode,200,receipt.body);assert.equal(receipt.json().data.reply,'正式入口回答');
   assert.equal((await db.query('SELECT workflow_version FROM agent_runs WHERE id=(SELECT run_id FROM agent_interactions WHERE id=$1)',[question])).rows[0].workflow_version,4);
   assert.equal((await repo.get(question)).input_json.messageV2.requiredConversationVersion,4);
   assert.equal((await application.agentInteractionService.capabilities()).available,true);
   assert.equal((await application.app.inject('/v1/me/agent/memory/workspace?'+scope)).statusCode,401);
   assert.equal((await application.app.inject({url:'/v1/me/agent/memory/workspace?scope=operator',headers})).statusCode,403);
   assert.equal((await db.query('SELECT count(*)::int n FROM agent_schedules WHERE agent_user_id=$1',[f.agentId])).rows[0].n,0);
   const compatEnv={...env,AGENT_UNIFIED_ARCHITECTURE_MODE:'guarded-compat'},compat=createRuntime({env:compatEnv,loadTrustedRules:false});let compatExecution;
   try{
    await (await load('agent-interaction-bootstrap.mjs')).bootstrapAgentInteractions({repository:repo,runtimeRepository:runtime,agentId:f.agentId,pluginHost:compat.agentInteractionBaseService.pluginHost,unified:true,compatibility:true});
    compatExecution=createAgentInteractionRuntime({env:compatEnv,pool:compat.database.pool,service:compat.agentInteractionBaseService,practiceService:compat.practiceService,platformTools:compat.agentPlatformBaseTools,adapter:async({request})=>{calls++;prompts.push(request.messages);return{providerRequestId:'compat-'+randomUUID(),output:JSON.stringify({reply:'兼容入口回答'}),usage:{inputTokens:20,outputTokens:10},responseRef:{finishReason:'stop'}};}});
    const sendCompat=async message=>{const r=await compat.app.inject({method:'POST',url:'/v1/me/assistant/messages',headers,payload:{requestId:randomUUID(),conversationId,message}});assert.equal(r.statusCode,200,r.body);return r.json().data.interaction.id;};
    const first=await sendCompat('兼容模式保持已确认偏好');assert((await compatExecution.worker.tick('message')).completed);
    assert.equal((await repo.get(first)).input_json.messageV2.requiredConversationVersion,3);
    assert.equal((await db.query('SELECT workflow_version FROM agent_runs WHERE id=(SELECT run_id FROM agent_interactions WHERE id=$1)',[first])).rows[0].workflow_version,3);
    assert(prompts.at(-1).some(m=>m.content.includes('我希望回答简短')&&m.content.includes('agent-preference-data-v1')));
    assert.equal(compat.platformAgentTools,compat.agentPlatformBaseTools);
    assert.equal((await compat.agentInteractionService.capabilities()).available,true);
    const revoked=await compat.app.inject({method:'POST',url:'/v1/me/agent/memory/commands?'+scope,headers,payload:f.command('revoke',item.memoryId,2)});assert.equal(revoked.statusCode,200,revoked.body);
    const second=await sendCompat('兼容模式撤回后的新问题');assert((await compatExecution.worker.tick('message')).completed);
    assert(!prompts.at(-1).some(m=>m.content.includes('agent-preference-data-v1')&&m.content.includes('我希望回答简短')));
    assert.equal((await db.query('SELECT count(*)::int n FROM agent_capability_grants WHERE agent_user_id=$1',[f.agentId])).rows[0].n,before);
    const unsafe=createRuntime({env:{...env,AGENT_UNIFIED_ARCHITECTURE_MODE:'legacy'},loadTrustedRules:false});
    try{await assert.rejects(unsafe.assertAgentEntryMode(),{code:'AGENT_UNIFIED_GUARDED_FALLBACK_REQUIRED'});}finally{await unsafe.app.close();}
   }finally{await compatExecution?.close();await compat.app.close();}
   const mismatchedId=await send('不允许旧执行器静默接管的新问题');
   const old=createAgentInteractionRuntime({env:{...env,AGENT_UNIFIED_ARCHITECTURE_MODE:'legacy'},pool:application.database.pool,service:application.agentInteractionBaseService,practiceService:application.practiceService,platformTools:application.agentPlatformBaseTools,adapter:async()=>assert.fail('legacy executor must not invoke provider for a governed message')});
   try{assert.equal((await old.worker.tick('message')).code,'AGENT_CHANNEL_CONTEXT_EXECUTOR_REQUIRED');assert.equal((await repo.get(mismatchedId)).state,'failed');assert.equal(calls,3);}finally{await old.close();}
   if(oldOutbox.length)assert.deepEqual((await db.query('SELECT id,to_jsonb(o) value FROM agent_runtime_outbox o WHERE id=ANY($1::uuid[]) ORDER BY id',[oldOutbox.map(x=>x.id)])).rows,oldOutbox);
   const {ENTRY_OUTBOX_SQL,assessEntryOutbox}=await import('/app/scripts/agent-production-entry-window.mjs');
   const outbox=assessEntryOutbox((await db.query(ENTRY_OUTBOX_SQL+" AND r.agent_user_id='"+f.agentId+"'")).rows[0].json_build_object);
   assert.equal(outbox.total,3);assert.equal(outbox.retained,3);assert.equal(outbox.blocking,0);
  }finally{await execution?.close();await application.app.close();}
 });
 await require('./agent-shared-conversation-cases.cjs')({t,fixture,db,repo,runtime,load,configure});
 await require('./agent-production-permission-cases.cjs')({t,fixture,db,repo,runtime,load,configure});
 await require('./agent-banter-cases.cjs')({t,fixture,db,repo,runtime,load,configure});
 console.log(JSON.stringify({result:'AGENT_UNIFIED_ARCHITECTURE_DB_ACCEPTED',toolNames:8,automaticGrants:false,liveServicesTouched:false,paperEnabled:false}));
};
