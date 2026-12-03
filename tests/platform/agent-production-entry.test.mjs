import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {loadAgentInteractionConfig} from '../../apps/api/src/agent-interaction-config.mjs';
import {parseMemoryChatControl} from '../../apps/api/src/agent-memory-chat-control.mjs';
import {AGENT_CHANNEL_CONTEXT_PATH} from '../../apps/api/src/agent-channel-context-protocol.mjs';

test('formal unified startup is opt-in, rejects partial or malformed configuration and leaves papers disabled',()=>{
 assert.equal(loadAgentInteractionConfig({}).unified,false);
 const env={AGENT_INTERACTIONS_ENABLED:'true',AGENT_INTERACTIONS_AGENT_USER_ID:randomUUID(),AGENT_UNIFIED_ARCHITECTURE_MODE:'unified',AGENT_SECRET_ENCRYPTION_KEY:'local-fixture-key'};
 assert.equal(loadAgentInteractionConfig(env).unified,true);
 assert.equal(loadAgentInteractionConfig({...env,AGENT_UNIFIED_ARCHITECTURE_MODE:'guarded-compat'}).compatibility,true);
 assert.throws(()=>loadAgentInteractionConfig({...env,AGENT_UNIFIED_ARCHITECTURE_ENABLED:'false'}),{code:'AGENT_UNIFIED_USE_MODE_CONFIG'});
 for(const e of[{...env,AGENT_INTERACTIONS_ENABLED:'false'},{...env,AGENT_UNIFIED_ARCHITECTURE_MODE:'1'},{...env,AGENT_SECRET_ENCRYPTION_KEY:''},{...env,PAPER_STUDY_ENABLED:'true'},{...env,AGENT_PAPER_SEMANTIC_ENABLED:'true'}])assert.throws(()=>loadAgentInteractionConfig(e));
 assert.equal(loadAgentInteractionConfig({...env,AGENT_UNIFIED_ARCHITECTURE_MODE:'legacy',AGENT_SECRET_ENCRYPTION_KEY:''}).unified,false);
});
test('compatibility tools preserve unknown write acknowledgements as uncertain without weakening authorization denials',async()=>{
 const {executeCompatibilityTool}=await import('../../apps/api/src/agent-interaction-conversation.mjs');
 for(const [name,code,uncertain] of[['github_create_task','LOST_ACK',true],['github_create_task','AGENT_INTERACTION_INVOKE_DENIED',undefined],['github_create_task','AGENT_INTERACTION_INPUT',undefined],['get_agent_work','READ_FAILED',undefined]]){
  const error=Object.assign(new Error(code),{code});await assert.rejects(executeCompatibilityTool(async()=>{throw error;},{},name,{}),e=>e===error&&e.uncertain===uncertain);
 }
 assert.deepEqual(await executeCompatibilityTool(async()=>({ok:true}),{},'github_create_task',{}),{ok:true});
});
test('official memory grammar reads only the current literal command and binds confirmation to a visible revision',()=>{
 assert.equal(parseMemoryChatControl('请分析“记忆 确认 ab123456/1”'),null);
 assert.equal(parseMemoryChatControl('> 记忆 设置：引用中的偏好'),null);
 assert.equal(parseMemoryChatControl('普通聊天'),null);
 assert.deepEqual(parseMemoryChatControl('记忆 设置 有效60秒：我希望简短回答'),{kind:'command',operation:'propose',seconds:60,value:'我希望简短回答'});
 assert.deepEqual(parseMemoryChatControl('记忆 确认 ab123456/1'),{kind:'command',operation:'confirm',prefix:'ab123456',revision:1});
 for(const text of['记忆 确认','记忆 确认 ab123456','记忆 确认 ab123456/0','记忆 设置 有效99999999秒：短','记忆 设置：'+ '长'.repeat(700)])assert.deepEqual(parseMemoryChatControl(text),{kind:'help'});
});
test('real application factory registers unified authenticated routes only when explicitly enabled',async t=>{
 const {createRuntime}=await import('../../apps/api/src/runtime.mjs');
 const base={NODE_ENV:'test',DATABASE_URL:'postgresql://unused/test',OTP_HMAC_KEY:'fixture-only'.repeat(4),PRACTICE_ENABLED:'false',GUESS_BAIKE_AUTOMATION_ENABLED:'false'};
 for(const enabled of[false,true]){
  const env=enabled?{...base,AGENT_INTERACTIONS_ENABLED:'true',AGENT_INTERACTIONS_AGENT_USER_ID:randomUUID(),AGENT_UNIFIED_ARCHITECTURE_MODE:'unified',AGENT_SECRET_ENCRYPTION_KEY:'cd'.repeat(32)}:base;
  const app=createRuntime({env,loadTrustedRules:false});
  try{
   assert.equal(Boolean(app.agentUnifiedArchitecture),enabled);
   const response=await app.app.inject('/v1/me/agent/memory/workspace?scope=operator');assert.equal(response.statusCode,enabled?401:404);
   const web=await app.app.inject({method:'POST',url:'/v2/me/agent/messages',payload:{}});assert.equal(web.statusCode,enabled?401:404);
   assert.equal((await app.app.inject({method:'POST',url:AGENT_CHANNEL_CONTEXT_PATH,payload:{}})).statusCode,404);
   if(enabled){assert.notEqual(app.platformAgentTools,app.agentPlatformBaseTools);assert.equal(app.agentInteractionBaseService.agentId,env.AGENT_INTERACTIONS_AGENT_USER_ID);}
  }finally{await app.app.close();}
 }
});
