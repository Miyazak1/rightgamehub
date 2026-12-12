const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID,randomBytes}=require('node:crypto'),h=require('./support/researcher-qa-db.cjs');
test('real application factory registers unified authenticated routes only when explicitly enabled',{skip:!h.enabled,timeout:120000},async t=>{
 const {admin:db}=await h.setup();t.after(()=>db.end());const {createRuntime}=await h.load('runtime.mjs'),{AGENT_CHANNEL_CONTEXT_PATH}=await h.load('agent-channel-context-protocol.mjs');
 const owner=randomUUID();await db.query("INSERT INTO users(id,display_name,role)VALUES($1,'Isolated factory owner','admin')",[owner]);
 const {createAgentAccountService}=await h.load('agent-account-service.mjs'),{PostgresAgentAccountRepository}=await h.load('agent-account-repository.mjs');
 const account=await createAgentAccountService({repository:new PostgresAgentAccountRepository(db),authorizeOperator:async()=>true}).provision({userId:owner},{provisionKey:'factory-'+randomUUID(),displayName:'Public factory fixture',handle:'factory-'+randomBytes(6).toString('hex'),badgeLabel:'AI 助手',operatorLabel:'Isolated fixture',capabilities:['blog:auto-publish'],metadata:{}});
 const base={NODE_ENV:'test',DATABASE_URL:process.env.QA_LEDGER_TEST_URL,OTP_HMAC_KEY:randomBytes(32).toString('hex'),PRACTICE_ENABLED:'false',GUESS_BAIKE_AUTOMATION_ENABLED:'false'};
 for(const enabled of [false,true]){
  const env=enabled?{...base,AGENT_INTERACTIONS_ENABLED:'true',AGENT_INTERACTIONS_AGENT_USER_ID:account.agentUserId,AGENT_UNIFIED_ARCHITECTURE_MODE:'unified',AGENT_BLOG_PUBLIC_RUNTIME_ENABLED:'true',AGENT_BLOG_PUBLIC_RUNTIME_AGENT_USER_ID:account.agentUserId,AGENT_SECRET_ENCRYPTION_KEY:randomBytes(32).toString('hex')}:base;
  const application=createRuntime({env,loadTrustedRules:false});
  try{
   assert.equal(Boolean(application.agentUnifiedArchitecture),enabled);
   assert.equal((await application.app.inject('/v1/me/agent/memory/workspace?scope=operator')).statusCode,enabled?401:404);
   assert.equal((await application.app.inject({method:'POST',url:'/v2/me/agent/messages',payload:{}})).statusCode,enabled?401:404);
   assert.equal((await application.app.inject({method:'POST',url:AGENT_CHANNEL_CONTEXT_PATH,payload:{}})).statusCode,404);
   if(enabled){assert.notEqual(application.platformAgentTools,application.agentPlatformBaseTools);assert.equal(application.agentInteractionBaseService.agentId,account.agentUserId);}
  }finally{await application.app.close();}
 }
});
