import test from'node:test';import assert from'node:assert/strict';import{randomUUID}from'node:crypto';
import{UNIFIED_INTERACTION_TOOLS,interactionToolWorkflow}from'../../apps/api/src/agent-unified-tool-invocation.mjs';
import{normalizeWorkflowManifest}from'../../apps/api/src/agent-runtime-contracts.mjs';
import{agentMemoryApi}from'../../packages/platform-api-client/src/agent-memory.mjs';
import{createGovernedAgentContextService}from'../../apps/api/src/agent-memory-governed-context.mjs';
import{createAgentChannelMessageService}from'../../apps/api/src/agent-channel-message-service.mjs';
import{createPlatformAssistantService}from'../../apps/api/src/platform-assistant.mjs';

test('revoked or expired preferences remain an explicit empty boundary while history and native quotes stay available',async()=>{
 const old='我希望每次回复末尾加上“旧尾标”。',quotedData={state:'resolved',content:'旧尾标'},history=[{role:'user',content:old},{role:'assistant',content:'历史回答\n旧尾标'}];
 for(const items of[[],[{value:'当前偏好只作为数据'}]]){
  let messages;const preferenceData={schemaVersion:'agent-preference-data-v1',authority:'user-stated-data-only',items,truncated:false};
  const service=createPlatformAssistantService({practiceService:{},agentIdentity:{displayName:'小墨鱼',profile:{}},preferenceData,quotedData,provider:async request=>{messages=request.messages;return'当前回答';}});
  await service.send({userId:randomUUID()},{requestId:randomUUID(),message:'只分析被引用的旧尾标',history});
  assert.match(messages[0].content,/空 items 表示当前没有有效偏好/);assert.match(messages[0].content,/不能从中恢复已撤回、已到期/);
  assert(!messages[0].content.includes(old));assert(!messages[0].content.includes('当前偏好只作为数据'));
  const index=messages.findIndex(m=>m.content.includes('agent-preference-data-v1'));
  assert(index>messages.findIndex(m=>m.role==='assistant'));assert.equal(messages[index].role,'user');
  assert.deepEqual(JSON.parse(messages[index].content.split('\n').slice(1).join('\n')),preferenceData);
  assert(messages.some(m=>m.content.includes(old)));assert(messages.some(m=>m.content.includes(JSON.stringify(quotedData))));
  assert.equal(messages.at(-1).content,'只分析被引用的旧尾标');
 }
 let legacy;await createPlatformAssistantService({practiceService:{},provider:async r=>{legacy=r.messages;return'兼容回答';}}).send({userId:randomUUID()},{requestId:randomUUID(),message:'普通问题',history:[]});
 assert(!legacy.some(m=>m.content.includes('受控偏好')));
});
test('all remaining tools declare matching capability/tool-stage contracts and one existing tool charge',()=>{
 assert.equal(UNIFIED_INTERACTION_TOOLS.length,8);assert.equal(new Set(UNIFIED_INTERACTION_TOOLS.map(x=>x.name)).size,8);
 for(const tool of UNIFIED_INTERACTION_TOOLS){const w=normalizeWorkflowManifest(interactionToolWorkflow(tool));assert.equal(w.stages[0].kind,'tool');assert.equal(w.stages[0].capability.key,tool.capabilityKey);assert.equal(w.defaultBudget.toolCalls,1);assert.equal(w.defaultBudget.providerCalls,0);assert(!JSON.stringify(tool).includes('paper'));}
});
test('memory API uses authenticated scoped URLs and never accepts actor/role declarations',async()=>{
 const calls=[],api=agentMemoryApi(async(...args)=>{calls.push(args);return{data:{}};}),scope={scope:'conversation',interactionId:randomUUID()};
 await api.getAgentMemoryWorkspace(scope);await api.executeAgentMemoryCommand(scope,{operation:'confirm'});await api.explainAgentMemory({scope:'operator',agentId:randomUUID()},randomUUID());
 assert(calls.every(x=>x[1].auth===true));assert.equal(calls[1][1].method,'POST');assert.equal(calls[1][1].body.operation,'confirm');
 assert.throws(()=>api.getAgentMemoryWorkspace({...scope,actor:'other'}));assert.throws(()=>api.getAgentMemoryWorkspace({scope:'operator',interactionId:scope.interactionId}));
});
test('preference injection uses whole entries under a byte bound and detects tampering without new writes',async()=>{
 const agentId=randomUUID();let items=Array.from({length:20},(_,i)=>({memoryId:randomUUID(),revision:1,value:'短'.repeat(660),source:{interactionId:randomUUID()},sourceSha256:'x',expiresAt:null}));
 const managementService={agentId,contextRevision:async()=>'fixed',preferences:async()=>({items})},contextService={agentId,assemble:async()=>({agentId}),revalidate:async(_a,p)=>p};
 const context=createGovernedAgentContextService({contextService,managementService}),p=await context.assemble({});assert(p.preferenceData.truncated);assert(p.preferenceData.items.length>0);assert(Buffer.byteLength(JSON.stringify(p.preferenceData))<8200);
 await assert.rejects(context.revalidate({}, {...p,preferenceData:{...p.preferenceData,items:[]}}),{code:'AGENT_CONTEXT_SOURCE_CHANGED'});
 items=[];await assert.rejects(context.revalidate({},p),{code:'AGENT_CONTEXT_SOURCE_CHANGED'});
 const constrained=createGovernedAgentContextService({managementService,contextService:{...contextService,assemble:async()=>({agentId,limits:{maxContextBytes:1}})}});await assert.rejects(constrained.assemble({}),{code:'AGENT_CONTEXT_BUDGET_EXCEEDED'});
});
test('channel delivery accepts V4 and always revalidates its governed projection',async()=>{
 const agentId=randomUUID(),id=randomUUID(),origin={channel:'qq',actorRef:'495469022',botId:'3922489710',groupId:'905757031',conversationRef:'3922489710:905757031:495469022',eventRef:'1234'};let validated=0,changed=false;
 const repository={pool:{connect:async()=>({query:async sql=>sql.startsWith('SELECT workflow_version')?{rows:[{workflow_version:4,input_json:{contextV2:{marker:true}}}]}:sql.includes('transaction_read_only')?{rows:[{read_only:'on'}]}:{rows:[]},release(){}})},get:async()=>({kind:'message',run_id:randomUUID(),input_json:{messageV2:{channelSource:{marker:true}}}})};
 const interactionService={agentId,status:async()=>({state:'completed',reply:'ready'}),authorize:async()=>({agent:{id:agentId}})};
 const contextService={agentId,revalidate:async(_access,p)=>{validated++;assert(p.marker);if(changed)throw Object.assign(Error(),{code:'AGENT_CONTEXT_SOURCE_CHANGED'});}};
 const channel=createAgentChannelMessageService({repository,interactionService,contextService});assert.equal((await channel.deliveryCheck(origin,id)).reply,'ready');assert.equal(validated,1);changed=true;await assert.rejects(channel.deliveryCheck(origin,id),{code:'AGENT_CONTEXT_SOURCE_CHANGED'});
});
