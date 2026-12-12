import test from 'node:test';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
import {parseBanterControl,naturalBanterDecision,normalizeModeBinding,BANTER_PLUGIN,BANTER_LIMITS,isOrdinaryRequest} from '../../apps/api/src/agent-plugins/banter/contracts.mjs';
import {parseInboundWithContext} from '../../apps/qq-channel/src/message-context.mjs';
import {normalizeQQMessageSource} from '../../apps/api/src/agent-channel-message-contracts.mjs';
import {loadAgentInteractionConfig} from '../../apps/api/src/agent-interaction-config.mjs';
test('banter controls are deterministic own-text intents, never commands inside quoted or ordinary discussion',()=>{
 for(const text of ['开启斗嘴','开始对喷模式！','进入斗嘴模式'])assert.equal(parseBanterControl(text).operation,'start');
 for(const text of ['停嘴','不玩了','退出斗嘴','收手！'])assert.equal(parseBanterControl(text).operation,'stop');
 for(const text of ['他说“开启斗嘴”','> 停嘴','请解释为什么有人说收手','研究这个项目','<quote>开启对喷</quote>'])assert.equal(parseBanterControl(text),null);
 assert.equal(parseBanterControl('我也来').operation,'join');assert(isOrdinaryRequest('记忆 撤回 abc'));assert(isOrdinaryRequest('请帮我搜索开源项目'));
});
test('natural admission is bounded to current participants without widening the whitelist or taking over other requests',()=>{
 const eligible={text:'这就认输了？',active:true,participant:true,ageSeconds:2,turns:1,mentions:[],botId:'100000001'};
 assert(naturalBanterDecision(eligible));
 for(const extra of [{active:false},{participant:false},{ageSeconds:91},{ageSeconds:-1},{turns:24},{turns:NaN},{text:'字'.repeat(500)},{text:'会话 列表'},{text:'查询任务'},{mentions:['100000002']}])assert.equal(naturalBanterDecision({...eligible,...extra}),false);
 assert.equal(BANTER_LIMITS.providerCalls,1);assert.equal(BANTER_LIMITS.lifetimeSeconds,600);
});
test('a mode binding pins the registered plugin version and existing common session without accepting actor or tool authority',()=>{
 const b={schemaVersion:'agent-mode-binding-v1',plugin:BANTER_PLUGIN,sessionId:randomUUID(),revision:1};assert.deepEqual(normalizeModeBinding(b),b);
 for(const extra of [{plugin:{...BANTER_PLUGIN,version:'latest'}},{revision:0},{actorRef:'someone'},{grant:true},{sessionId:'other-room'}])assert.throws(()=>normalizeModeBinding({...b,...extra}));
});
test('native unmentioned messages retain empty mention evidence and require an explicit versioned server mode binding',()=>{
 const config={enabled:true,botId:'100000001',groupId:'100000002',allowedUsers:['100000003'],maxInputBytes:2000},event={post_type:'message',message_type:'group',self_id:100000001,group_id:100000002,user_id:100000003,message_id:42,message:[{type:'text',data:{text:'继续接招'}}]},b={schemaVersion:'agent-mode-binding-v1',plugin:BANTER_PLUGIN,sessionId:randomUUID(),revision:1};
 assert.equal(parseInboundWithContext(config,event),null);const accepted=parseInboundWithContext(config,event,{modeBinding:b});assert.deepEqual(accepted.channelSource.mentions,[]);assert.equal(accepted.channelSource.schemaVersion,'qq-message-source-v3');
 const origin={channel:'qq',actorRef:'100000003',botId:config.botId,groupId:config.groupId,conversationRef:'100000001:100000002:100000003',eventRef:'42'};
 assert.deepEqual(normalizeQQMessageSource(origin,accepted.channelSource),accepted.channelSource);
 assert.throws(()=>normalizeQQMessageSource(origin,{...accepted.channelSource,schemaVersion:'qq-message-source-v2'}));
 assert.equal(parseInboundWithContext(config,{...event,user_id:100000004},{modeBinding:b}),null);
 assert.equal(parseInboundWithContext(config,{...event,message:[...event.message,{type:'at',data:{qq:'100000004'}}]},{modeBinding:b}),null);
});
test('D5 is opt-in and requires governed shared sessions and summaries without activating papers',()=>{
 assert.equal(loadAgentInteractionConfig({}).banter,false);const env={AGENT_INTERACTIONS_ENABLED:'true',AGENT_INTERACTIONS_AGENT_USER_ID:randomUUID(),AGENT_UNIFIED_ARCHITECTURE_MODE:'unified',AGENT_SECRET_ENCRYPTION_KEY:'local-fixture',AGENT_SHARED_SESSIONS_ENABLED:'true',AGENT_CONVERSATION_SUMMARY_ENABLED:'true',AGENT_BANTER_ENABLED:'true'};
 assert.equal(loadAgentInteractionConfig(env).banter,true);
 for(const extra of [{AGENT_BANTER_ENABLED:'yes'},{AGENT_SHARED_SESSIONS_ENABLED:'false'},{AGENT_CONVERSATION_SUMMARY_ENABLED:'false'},{PAPER_STUDY_ENABLED:'true'}])assert.throws(()=>loadAgentInteractionConfig({...env,...extra}));
});
