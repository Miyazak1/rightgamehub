const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
module.exports=async({t,fixture,db,repo,runtime,load,configure})=>{
 const {UNIFIED_INTERACTION_TOOLS,interactionToolWorkflow}=await load('agent-unified-tool-invocation.mjs');
 const {stableHash}=await load('researcher-qa-protocol/stable-json.mjs');
 const {createAgentRuntimePolicyService}=await load('agent-runtime-policy-service.mjs');
 const nine=[['blog.article.draft',1,'L2'],['blog.article.publish',1,'L3'],['provider.text.generate',1,'L2'],['research.github.discover',1,'L1'],['research.github.read',1,'L1'],['research.paper.analyze',1,'L2'],['research.paper.follow-up',1,'L1'],['research.paper.read',2,'L1'],['research.paper.read',1,'L1']];
 async function production(){
  const f=await fixture();
  for(const [key,version,risk]of nine)await db.query(`INSERT INTO agent_capability_grants(id,agent_user_id,capability_key,contract_version,scope_json,risk_ceiling,status,granted_by_user_id,reason)
   SELECT $1,$2,$3,$4,'{}',$5,'active',$6,'Isolated production-shaped fixture only' WHERE NOT EXISTS(SELECT 1 FROM agent_capability_grants WHERE agent_user_id=$2 AND capability_key=$3 AND contract_version=$4 AND status='active')`,[randomUUID(),f.agentId,key,version,risk,f.owner]);
  const rows=(await db.query('SELECT capability_key,contract_version FROM agent_capability_grants WHERE agent_user_id=$1 ORDER BY capability_key,contract_version',[f.agentId])).rows;
  assert.deepEqual(rows,nine.map(([capability_key,contract_version])=>({capability_key,contract_version})).sort((a,b)=>a.capability_key.localeCompare(b.capability_key)||a.contract_version-b.contract_version));
  return f;
 }
 const snapshot=async f=>(await db.query('SELECT to_jsonb(g) value FROM agent_capability_grants g WHERE agent_user_id=$1 ORDER BY id',[f.agentId])).rows;
 const request=(m,name='get_agent_work',args={view:'tasks'})=>({binding:{kind:'interaction',interactionId:m.id},requestId:randomUUID(),name,args});
 async function setPolicy(f,patch){
  const old=(await db.query('SELECT p.* FROM agent_policy_profiles p JOIN agent_policy_profile_assignments a ON a.active_policy_profile_id=p.id WHERE a.agent_user_id=$1',[f.agentId])).rows[0],policy={...old.policy_json,...patch},id=randomUUID();
  await db.query("INSERT INTO agent_policy_profiles(id,agent_user_id,version,schema_version,policy_json,policy_sha256,created_by_user_id)VALUES($1,$2,$3,'agent-policy-v1',$4,$5,$6)",[id,f.agentId,old.version+1,policy,stableHash(policy),f.owner]);
  await db.query('UPDATE agent_policy_profile_assignments SET active_policy_profile_id=$2,updated_at=now() WHERE agent_user_id=$1',[f.agentId,id]);
 }
 await t.test('production nine grants serve all eight v4 entries without a new grant; receipts trace the domain authority and replay once',async()=>{
  const f=await production(),m=await f.message(),before=await snapshot(f),{assembly}=await configure(f);
  await f.interaction.configureParticipant(f.operator.actor,{channel:'web',actorRef:f.user,canInvoke:true,expectedRevision:0});
  const inputs={search_capabilities:{q:'test'},get_capability:{capabilityId:'test'},open_capability:{capabilityId:'test'},get_my_learning_data:{view:'summary'},get_agent_work:{view:'tasks'},github_answer_question:{question:'如何使用？',repositoryUrl:'https://github.com/owner/project'},github_search_projects:{topic:'查找工具'},github_write_article:{topic:'介绍工具',repositoryUrl:'https://github.com/owner/project'}};
  for(const tool of UNIFIED_INTERACTION_TOOLS){const r=request(m,tool.name,inputs[tool.name]),first=await assembly.tools.invoke(r);assert.deepEqual(await assembly.tools.invoke(r),first);assert.equal(first.name,tool.name);}
  assert.deepEqual(await snapshot(f),before);assert.equal((await repo.children(m.id)).length,3);
  const rows=(await db.query(`SELECT r.capability_snapshot,a.policy_decision_json,c.usage_json,r.input_json FROM agent_runs r JOIN agent_run_actions a ON a.run_id=r.id JOIN agent_tool_calls c ON c.action_id=a.id WHERE r.agent_user_id=$1`,[f.agentId])).rows;
  assert.equal(rows.length,8);for(const r of rows){assert.deepEqual(r.capability_snapshot.grants,[]);assert.equal(r.capability_snapshot.entryAuthority.type,'existing-domain-entry-v1');assert.deepEqual(r.policy_decision_json.entryAuthority,r.capability_snapshot.entryAuthority);assert.deepEqual(r.policy_decision_json.matchedGrantIds,[]);assert.equal(r.capability_snapshot.entryAuthority.bindingSha256,stableHash(r.input_json.binding));assert.equal(r.usage_json.toolCalls,1);}
  const web={binding:{kind:'web',userId:f.user},requestId:randomUUID(),name:'get_my_learning_data',args:{view:'summary'}};
  assert.equal((await assembly.tools.invoke(web)).result.actor,f.user);
  await db.query("UPDATE users SET status='suspended' WHERE id=$1",[f.user]);await assert.rejects(assembly.tools.invoke(web),{code:'AGENT_UNIFIED_TOOL_SCOPE_DENIED'});
 });
 await t.test('delegation does not authorize another workflow, a serialized proof, forged parent lease or another channel',async()=>{
  const f=await production(),m=await f.message(),{assembly}=await configure(f),tool=UNIFIED_INTERACTION_TOOLS.find(t=>t.name==='get_agent_work'),w=interactionToolWorkflow(tool);
  const run={id:randomUUID(),agentUserId:f.agentId,workflowKey:w.workflowKey,workflowVersion:1,triggerKind:'manual',idempotencyKey:randomUUID(),input:{schemaVersion:'interaction-tool-input-v1',binding:{kind:'interaction',interactionId:m.id},name:tool.name,args:{view:'tasks'}},config:{},budget:w.defaultBudget};
  await assert.rejects(runtime.createRun(run),{code:'AGENT_RUNTIME_CAPABILITY_MISSING'});
  await assert.rejects(runtime.createRun({...run,entryAuthority:{type:'existing-domain-entry-v1'}}),{code:'AGENT_INTERACTION_ENTRY_AUTHORITY_DENIED'});
  await assert.rejects(assembly.tools.invoke({...request(m),parent:{runId:randomUUID(),stageId:randomUUID(),workerId:'forged',leaseToken:randomUUID()}}),{code:'AGENT_UNIFIED_TOOL_PARENT_INVALID'});
  const qq=await f.message('QQ',f.qq());await assert.rejects(assembly.tools.invoke(request(qq,'get_my_learning_data',{view:'summary'})),{code:'AGENT_UNIFIED_TOOL_SCOPE_DENIED'});
  const ok=request(qq);await assembly.tools.invoke(ok);f.disable();await assert.rejects(assembly.tools.invoke(ok),{code:'AGENT_INTERACTION_CHANNEL_DENIED'});
 });
 await t.test('original task permission is checked again on receipt replay and cannot be borrowed from nine Agent grants',async()=>{
  const f=await production(),m=await f.message(),{assembly}=await configure(f),r=request(m,'github_write_article',{topic:'隔离夹具文章'});
  await assert.rejects(assembly.tools.invoke(r),{code:'AGENT_INTERACTION_INVOKE_DENIED'});assert.equal((await repo.children(m.id)).length,0);
  await f.interaction.configureParticipant(f.operator.actor,{channel:'web',actorRef:f.user,canInvoke:true,expectedRevision:0});await assembly.tools.invoke(r);
  await f.interaction.configureParticipant(f.operator.actor,{channel:'web',actorRef:f.user,canInvoke:false,expectedRevision:1});
  await assert.rejects(assembly.tools.invoke(r),{code:'AGENT_INTERACTION_INVOKE_DENIED'});assert.equal((await repo.children(m.id)).length,1);
 });
 await t.test('explicit expired/revoked, scope-limited and low-risk wrapper grants never fall back to delegated admission',async()=>{
  for(const variant of ['revoked','expired','scope','risk']){
   const f=await production(),m=await f.message(),{assembly}=await configure(f),id=randomUUID();
   await db.query(`INSERT INTO agent_capability_grants(id,agent_user_id,capability_key,contract_version,scope_json,risk_ceiling,status,granted_by_user_id,reason,valid_from,valid_until)
    VALUES($1,$2,'interaction.get-agent-work',1,$3,$4,'active',$5,'Isolated restrictive fixture',now()-interval '2 hours',${variant==='expired'?"now()-interval '1 hour'":'NULL'})`,[id,f.agentId,variant==='scope'?{owners:[f.other]}:{},variant==='risk'?'L0':'L1',f.owner]);
   if(variant==='revoked')await db.query("UPDATE agent_capability_grants SET status='revoked',revoked_at=now() WHERE id=$1",[id]);
   await assert.rejects(assembly.tools.invoke(request(m)),{code:['revoked','expired'].includes(variant)?'AGENT_RUNTIME_CAPABILITY_MISSING':'AGENT_POLICY_DENIED'});
   assert.equal((await db.query('SELECT count(*)::int n FROM agent_tool_calls c JOIN agent_run_actions a ON a.id=c.action_id JOIN agent_runs r ON r.id=a.run_id WHERE r.agent_user_id=$1',[f.agentId])).rows[0].n,0);
  }
 });
 await t.test('policy denial and confirmation remain effective for delegated entries',async()=>{
  for(const mode of ['deny','confirmation','risk']){
   const f=await production(),m=await f.message(),{assembly}=await configure(f);
   await setPolicy(f,mode==='deny'?{deniedCapabilities:['interaction.get-agent-work']}:mode==='confirmation'?{confirmationCapabilities:['interaction.get-agent-work']}:{autonomousRiskCeiling:'L0'});
   await assert.rejects(assembly.tools.invoke(request(m)),{code:mode==='deny'?'AGENT_POLICY_DENIED':'AGENT_UNIFIED_TOOL_CONFIRMATION_REQUIRED'});
   assert.equal((await db.query('SELECT count(*)::int n FROM agent_tool_calls c JOIN agent_run_actions a ON a.id=c.action_id JOIN agent_runs r ON r.id=a.run_id WHERE r.agent_user_id=$1',[f.agentId])).rows[0].n,0);
  }
  const f=await production(),m=await f.message(),{assembly}=await configure(f),r=request(m);
  await assembly.tools.invoke(r);await setPolicy(f,{deniedCapabilities:['interaction.get-agent-work']});
  await assert.rejects(assembly.tools.invoke(r),{code:'AGENT_POLICY_DENIED'});
 });
 await t.test('admitted GitHub tasks retain downstream grant scope, version, risk, policy and live revocation checks',async()=>{
  const f=await production(),m=await f.message(),{assembly}=await configure(f),before=await snapshot(f);
  const result=await assembly.tools.invoke(request(m,'github_search_projects',{topic:'隔离夹具搜索'}));assert(result.task.id);
  const w={schemaVersion:'agent-workflow-v1',workflowKey:'acceptance.production-domain',workflowVersion:1,inputSchema:'fixture-input-v1',outputSchema:'fixture-output-v1',requiredCapabilities:[{key:'research.github.read',version:1}],defaultBudget:{providerCalls:0,toolCalls:1,inputTokens:0,outputTokens:0,wallClockSeconds:40},stages:[{key:'read',kind:'tool',dependsOn:[],maxAttempts:1,timeoutSeconds:30,capability:{key:'research.github.read',version:1},idempotencyMode:'key'}]};
  await runtime.registerWorkflow({actorUserId:f.owner,manifest:w,status:'draft'});await runtime.activateWorkflow(w.workflowKey,1);
  const r=await runtime.createRun({agentUserId:f.agentId,workflowKey:w.workflowKey,workflowVersion:1,triggerKind:'manual',idempotencyKey:randomUUID()}),s=await runtime.claimNextStage('production-domain-fixture',60,[w.workflowKey+':read'],r.id);await runtime.startStage({stageId:s.id,workerId:s.leasedBy,leaseToken:s.leaseToken});
  const policy=createAgentRuntimePolicyService({pool:db}),q={runId:r.id,stageId:s.id,action:{actionKey:'read',actionKind:'tool',capabilityKey:'research.github.read',contractVersion:1,riskLevel:'L1'},resource:{type:'github.repository',owner:'public',id:'owner/project'}};
  assert.equal((await policy.decide(q)).decision,'allow');assert.equal((await policy.decide({...q,action:{...q.action,riskLevel:'L2'}})).decision,'deny');assert.equal((await policy.decide({...q,action:{...q.action,contractVersion:2}})).decision,'deny');
  assert.deepEqual(await snapshot(f),before);
  await db.query("UPDATE agent_capability_grants SET status='revoked',revoked_at=now() WHERE agent_user_id=$1 AND capability_key='research.github.read'",[f.agentId]);
  assert((await policy.decide(q)).reasonCodes.includes('CAPABILITY_REVOKED'));
  await assert.rejects(runtime.createRun({agentUserId:f.agentId,workflowKey:w.workflowKey,workflowVersion:1,triggerKind:'manual',idempotencyKey:randomUUID()}),{code:'AGENT_RUNTIME_CAPABILITY_MISSING'});
  // A replacement scoped grant is a fixture-only operator change, never a
  // runtime operation. The entry receipt cannot substitute for that grant.
  await db.query("INSERT INTO agent_capability_grants(id,agent_user_id,capability_key,contract_version,scope_json,risk_ceiling,status,granted_by_user_id,reason)VALUES($1,$2,'research.github.read',1,$3,'L1','active',$4,'Scoped isolated fixture')",[randomUUID(),f.agentId,{resourceTypes:['github.repository'],owners:['public'],resourceIds:['allowed/project']},f.owner]);
  const r2=await runtime.createRun({agentUserId:f.agentId,workflowKey:w.workflowKey,workflowVersion:1,triggerKind:'manual',idempotencyKey:randomUUID()}),s2=await runtime.claimNextStage('production-domain-scope',60,[w.workflowKey+':read'],r2.id);await runtime.startStage({stageId:s2.id,workerId:s2.leasedBy,leaseToken:s2.leaseToken});
  const q2={...q,runId:r2.id,stageId:s2.id};assert((await policy.decide(q2)).reasonCodes.includes('RESOURCE_OUT_OF_SCOPE'));
  assert.equal((await policy.decide({...q2,resource:{...q2.resource,id:'allowed/project'}})).decision,'allow');
  for(const stage of[s,s2])await runtime.failStage({stageId:stage.id,workerId:stage.leasedBy,leaseToken:stage.leaseToken,errorCode:'ISOLATED_POLICY_PROBE_FINISHED',errorMessage:'Policy-only fixture completed; no domain action was dispatched.'});
 });
 console.log(JSON.stringify({result:'AGENT_PRODUCTION_PERMISSION_COMPATIBILITY_ACCEPTED',existingGrantCount:9,tools:8,automaticGrants:false,syntheticOnly:true,onlineChanged:false,oldTasksRetried:false,paperEnabled:false}));
};
